/**
 * b2cLeadExtractionRouter.ts — ROUTER tRPC B2C SOCIO-DÉMOGRAPHIQUE
 * ─────────────────────────────────────────────────────────────────────────────
 * Router dédié à l'extraction de particuliers (B2C) avec filtres
 * socio-démographiques avancés (INSEE/DGFiP).
 *
 * Procédures :
 *   - search          → Lance une extraction B2C asynchrone
 *   - getStatus       → Récupère le statut d'une extraction
 *   - getResults      → Récupère les résultats paginés
 *   - importProspects → Importe des leads sélectionnés dans le CRM
 *   - history         → Historique des extractions B2C
 *   - getCommunes     → Liste des communes INSEE disponibles
 *   - getCommuneStats → Statistiques socio-démo d'une commune
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { z } from "zod";
import { router, tenantProcedure } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import { prospects } from "../db";
import { logger } from "../infrastructure/logger";
import {
  startB2CAsyncExtraction,
  getB2CExtractionResults,
  getAvailableCommunes,
  getCommuneStats,
} from "../services/b2cLeadExtractionService";
import {
  isBlocktel,
  validatePhoneHLR,
  calculateQualityScore,
  formatLeadForCrmExport,
  exportLeadsToCrm,
  getIrisData,
  getDvfData,
} from "../services/b2cLeadEnrichmentService";
import { getDbInstance } from "../db";
import { leadExtractions } from "../../drizzle/schema-lead-extraction";
import { extractedLeads } from "../../drizzle/schema-extracted-leads";
import { eq, and, desc } from "drizzle-orm";

// ── Schémas Zod ───────────────────────────────────────────────────────────────

const b2cLeadSchema = z.object({
  _source: z.literal("b2c"),
  _externalId: z.string(),
  name: z.string(),
  address: z.string(),
  city: z.string(),
  postalCode: z.string().optional(),
  country: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().optional(),
  website: z.string().optional(),
  category: z.string().optional(),
  description: z.string().optional(),
  isIndividual: z.boolean().optional(),
  socioDemo: z.object({
    estimatedAge: z.string().optional(),
    estimatedIncome: z.string().optional(),
    housingType: z.string().optional(),
    propertyStatus: z.string().optional(),
    hasChildren: z.boolean().optional(),
    communeInsee: z.string().optional(),
    departement: z.string().optional(),
    revenuMedianCommune: z.number().optional(),
    tauxProprietaires: z.number().optional(),
  }).optional(),
});

const b2cSearchSchema = z.object({
  query: z.string().min(1, "Entrez un nom ou prénom à rechercher"),
  location: z.string().min(1, "Entrez une ville ou code postal"),
  maxResults: z.number().min(1).max(500).default(50),
  // Filtres socio-démographiques
  housingType: z.enum(["house", "apartment", "all"]).default("all"),
  estimatedIncome: z.enum(["low", "medium", "high", "very_high", "all"]).default("all"),
  hasChildren: z.boolean().default(false),
  propertyStatus: z.enum(["owner", "tenant", "all"]).default("all"),
  ageRange: z.string().default("all"),
  // Filtres géographiques avancés
  departement: z.string().optional(),
  codePostal: z.string().optional(),
  communeInsee: z.string().optional(),
});

// ── Router ────────────────────────────────────────────────────────────────────

export const b2cLeadExtractionRouter = router({

  /**
   * search — Lance une extraction B2C asynchrone avec filtres socio-démo
   */
  search: tenantProcedure
    .input(b2cSearchSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;

      logger.info("[B2CLeadExtraction] Search started", {
        query: input.query,
        location: input.location,
        maxResults: input.maxResults,
        filters: {
          housingType: input.housingType,
          estimatedIncome: input.estimatedIncome,
          hasChildren: input.hasChildren,
          propertyStatus: input.propertyStatus,
          ageRange: input.ageRange,
        },
        tenantId,
      });

      try {
        const extractionId = await startB2CAsyncExtraction({
          ...input,
          tenantId,
        });

        return {
          success: true,
          extractionId,
          message: `Extraction B2C lancée. ID: ${extractionId}`,
        };
      } catch (err) {
        logger.error("[B2CLeadExtraction] Search failed", { err, tenantId });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: err instanceof Error ? err.message : "Erreur lors de la recherche B2C.",
        });
      }
    }),

  /**
   * getStatus — Récupère le statut d'une extraction B2C
   */
  getStatus: tenantProcedure
    .input(z.object({ extractionId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDbInstance();
      const tenantId = ctx.tenantId;

      try {
        const extraction = await db
          .select()
          .from(leadExtractions)
          .where(
            and(
              eq(leadExtractions.id, input.extractionId),
              eq(leadExtractions.tenantId, tenantId),
              eq(leadExtractions.provider, "b2c")
            )
          )
          .limit(1);

        if (!extraction.length) {
          throw new Error("Extraction B2C introuvable");
        }

        const ext = extraction[0]!;

        // Calculer la progression estimée
        let jobProgress = 0;
        if (ext.status === "done") {
          jobProgress = 100;
        } else if (ext.status === "processing") {
          // Estimation basée sur le temps écoulé (max 60s pour une extraction B2C)
          const elapsed = Date.now() - new Date(ext.createdAt).getTime();
          jobProgress = Math.min(90, Math.round((elapsed / 60000) * 100));
        }

        return {
          success: true,
          extraction: ext,
          jobProgress,
        };
      } catch (err) {
        logger.error("[B2CLeadExtraction] Get status failed", { err, tenantId });
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Extraction B2C introuvable.",
        });
      }
    }),

  /**
   * getResults — Récupère les résultats paginés d'une extraction B2C
   */
  getResults: tenantProcedure
    .input(z.object({
      extractionId: z.number(),
      page: z.number().min(1).default(1),
      pageSize: z.number().min(1).max(100).default(50),
    }))
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;

      try {
        const result = await getB2CExtractionResults(
          input.extractionId,
          tenantId,
          input.page,
          input.pageSize
        );

        return {
          success: true,
          extraction: result.extraction,
          leads: result.leads,
          pagination: result.pagination,
        };
      } catch (err) {
        logger.error("[B2CLeadExtraction] Get results failed", { err, tenantId });
        throw new TRPCError({
          code: "NOT_FOUND",
          message: err instanceof Error ? err.message : "Extraction B2C introuvable.",
        });
      }
    }),

  /**
   * importProspects — Importer des leads B2C sélectionnés dans le CRM
   */
  importProspects: tenantProcedure
    .input(z.object({
      extractionId: z.number().optional(),
      businesses: z.array(b2cLeadSchema).min(1, "Sélectionnez au moins un lead"),
    }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;
      const db = getDbInstance();

      try {
        let imported = 0, skipped = 0, errors = 0;

        for (const lead of input.businesses) {
          try {
            // Déduplication par téléphone
            if (lead.phone) {
              const exist = await db
                .select()
                .from(prospects)
                .where(and(eq(prospects.tenantId, tenantId), eq(prospects.phone, lead.phone)))
                .limit(1);

              if (exist.length) {
                skipped++;
                continue;
              }
            }

            const parts = lead.name.split(" ");
            const notes = [
              `📍 ${lead.address}, ${lead.city}`,
              lead.socioDemo?.departement ? `🗺️ Département : ${lead.socioDemo.departement}` : "",
              lead.socioDemo?.estimatedIncome ? `💰 Revenus estimés : ${lead.socioDemo.estimatedIncome}` : "",
              lead.socioDemo?.propertyStatus ? `🏠 Statut : ${lead.socioDemo.propertyStatus === "owner" ? "Propriétaire" : "Locataire"}` : "",
              lead.socioDemo?.hasChildren ? "👶 Famille avec enfants" : "",
              lead.socioDemo?.revenuMedianCommune ? `📊 Revenu médian commune : ${lead.socioDemo.revenuMedianCommune.toLocaleString("fr-FR")} €/an` : "",
            ].filter(Boolean).join("\n");

            await db.insert(prospects).values({
              tenantId,
              firstName: parts[0] || lead.name,
              lastName: parts.slice(1).join(" ") || undefined,
              company: undefined, // Particulier : pas de société
              phone: lead.phone,
              email: lead.email,
              source: "extraction-b2c",
              notes,
              status: "new",
              metadata: {
                ...lead,
                extractionId: input.extractionId,
                isB2C: true,
                socioDemo: lead.socioDemo,
              },
            });

            imported++;
          } catch (err) {
            logger.error("[B2CLeadExtraction] Import error for lead", { lead, err });
            errors++;
          }
        }

        // Mettre à jour le compteur d'imports
        if (input.extractionId && imported > 0) {
          await db
            .update(leadExtractions)
            .set({ importedCount: imported })
            .where(eq(leadExtractions.id, input.extractionId))
            .catch(() => {});
        }

        return {
          success: true,
          imported,
          skipped,
          errors,
          message: `${imported} particulier(s) importé(s), ${skipped} doublon(s) ignoré(s)`,
        };
      } catch (err) {
        logger.error("[B2CLeadExtraction] Import failed", { err, tenantId });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erreur lors de l'importation des leads B2C.",
        });
      }
    }),

  /**
   * history — Historique des extractions B2C du tenant
   */
  history: tenantProcedure
    .input(z.object({ limit: z.number().default(10) }))
    .query(async ({ input, ctx }) => {
      const db = getDbInstance();

      try {
        return await db
          .select()
          .from(leadExtractions)
          .where(
            and(
              eq(leadExtractions.tenantId, ctx.tenantId),
              eq(leadExtractions.provider, "b2c")
            )
          )
          .orderBy(desc(leadExtractions.createdAt))
          .limit(input.limit);
      } catch (err) {
        logger.error("[B2CLeadExtraction] History query failed", { err });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erreur lors de la récupération de l'historique B2C.",
        });
      }
    }),

  /**
   * getCommunes — Liste des communes INSEE disponibles pour l'autocomplétion
   */
  getCommunes: tenantProcedure
    .input(z.object({
      search: z.string().optional(),
      departement: z.string().optional(),
      region: z.string().optional(),
    }))
    .query(({ input }) => {
      let communes = getAvailableCommunes();

      if (input.departement) {
        communes = communes.filter(c => c.departement === input.departement);
      }
      if (input.region) {
        communes = communes.filter(c =>
          c.region.toLowerCase().includes(input.region!.toLowerCase())
        );
      }
      if (input.search) {
        const s = input.search.toLowerCase();
        communes = communes.filter(c =>
          c.label.toLowerCase().includes(s) || c.value.includes(s)
        );
      }

      return communes.slice(0, 100); // Max 100 résultats
    }),

  /**
   * getCommuneStats — Statistiques socio-démographiques d'une commune
   */
  getCommuneStats: tenantProcedure
    .input(z.object({ location: z.string() }))
    .query(({ input }) => {
      const stats = getCommuneStats(input.location);
      if (!stats) return null;
      return {
        nom: stats.nom,
        codePostal: stats.codePostal,
        departement: stats.departement,
        region: stats.region,
        population: stats.population,
        revenuMedian: stats.revenuMedian,
        tauxProprietaires: stats.tauxProprietaires,
        ageMedian: stats.ageMedian,
        pctFamillesEnfants: stats.pctFamillesEnfants,
        // Catégorisation automatique
        profilRevenu: stats.revenuMedian < 20000 ? "Modeste" :
                      stats.revenuMedian < 32000 ? "Intermédiaire" :
                      stats.revenuMedian < 50000 ? "Aisé" : "Très aisé",
        profilPropriete: stats.tauxProprietaires >= 50 ? "Majorité propriétaires" : "Majorité locataires",
        profilFamille: stats.pctFamillesEnfants > 35 ? "Nombreuses familles" :
                       stats.pctFamillesEnfants > 25 ? "Familles présentes" : "Peu de familles",
      };
    }),

  /**
   * checkBlocktel — Vérifie si un numéro est inscrit sur Bloctel
   */
  checkBlocktel: tenantProcedure
    .input(z.object({ phone: z.string() }))
    .query(({ input }) => {
      const isOnBlocktel = isBlocktel(input.phone);
      return {
        phone: input.phone,
        isBlocktel: isOnBlocktel,
        status: isOnBlocktel ? "⛔ Inscrit sur Bloctel" : "✅ Non inscrit",
      };
    }),

  /**
   * validatePhone — Valide un numéro de téléphone (HLR)
   */
  validatePhone: tenantProcedure
    .input(z.object({ phone: z.string() }))
    .mutation(async ({ input }) => {
      const isValid = await validatePhoneHLR(input.phone);
      const isBlocktelFlag = isBlocktel(input.phone);
      return {
        phone: input.phone,
        isValid,
        isBlocktel: isBlocktelFlag,
        quality: isValid && !isBlocktelFlag ? "Excellent" :
                 isValid ? "Bon" :
                 "Mauvais",
      };
    }),

  /**
   * getIrisData — Récupère les données IRIS d'un quartier
   */
  getIrisData: tenantProcedure
    .input(z.object({ codeIris: z.string() }))
    .query(({ input }) => {
      return getIrisData(input.codeIris);
    }),

  /**
   * getDvfData — Récupère les données DVF d'une zone
   */
  getDvfData: tenantProcedure
    .input(z.object({ codePostal: z.string() }))
    .query(({ input }) => {
      return getDvfData(input.codePostal);
    }),

  /**
   * exportToCrm — Exporte les leads vers le CRM avec filtres de qualité
   */
  exportToCrm: tenantProcedure
    .input(z.object({
      extractionId: z.number(),
      destination: z.enum(["crm", "csv", "webhook", "hubspot", "salesforce"]),
      webhookUrl: z.string().optional(),
      excludeBlocktel: z.boolean().default(true),
      minQualityScore: z.number().min(0).max(100).default(50),
      includeIris: z.boolean().default(true),
      includeDvf: z.boolean().default(true),
      includeSocioDemo: z.boolean().default(true),
    }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;

      try {
        const result = await getB2CExtractionResults(
          input.extractionId,
          tenantId,
          1,
          1000 // Charger jusqu'à 1000 résultats pour l'export
        );

        if (!result.leads.length) {
          throw new Error("Aucun lead à exporter");
        }

        // Exporter vers le CRM
        const exportResult = await exportLeadsToCrm(
          result.leads as any,
          {
            destination: input.destination,
            webhookUrl: input.webhookUrl,
            excludeBlocktel: input.excludeBlocktel,
            minQualityScore: input.minQualityScore,
            includeIris: input.includeIris,
            includeDvf: input.includeDvf,
            includeSocioDemo: input.includeSocioDemo,
          }
        );

        return {
          success: true,
          ...exportResult,
          message: `${exportResult.success} lead(s) exporté(s) vers ${input.destination}`,
        };
      } catch (err) {
        logger.error("[B2CLeadExtraction] Export failed", { err, tenantId });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: err instanceof Error ? err.message : "Erreur lors de l'export CRM.",
        });
      }
    }),
});
