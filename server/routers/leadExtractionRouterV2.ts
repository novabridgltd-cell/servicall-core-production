/**
 * leadExtractionRouterV2.ts — ROUTER D'EXTRACTION AMÉLIORÉ
 * ─────────────────────────────────────────────────────────────────────────────
 * Support complet B2B + B2C avec architecture asynchrone
 * Pagination côté serveur, gestion des volumes massifs (jusqu'à 5000 contacts)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { z } from "zod";
import { router, tenantProcedure } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import { prospects } from "../db";
import { logger } from "../infrastructure/logger";
import {
  startAsyncExtraction,
  getExtractionResults,
  getExtractionQueue,
} from "../services/leadExtractionServiceV2";
import { getDbInstance } from "../db";
import { leadExtractions } from "../../drizzle/schema-lead-extraction";
import { extractedLeads } from "../../drizzle/schema-extracted-leads";
import { extractionJobs } from "../../drizzle/schema-extraction-jobs";
import { eq, and, desc } from "drizzle-orm";

// ── Schémas Zod ─────────────────────────────────────────────────────────────

const businessSchema = z.object({
  _source: z.enum(["osm", "google", "pagesjaunes", "servicall", "b2c"]),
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
  rating: z.number().optional(),
  reviewCount: z.number().optional(),
  description: z.string().optional(),
  isIndividual: z.boolean().optional(),
});

const searchSchema = z.object({
  query: z.string().min(1, "Entrez un type d'activité"),
  location: z.string().min(1, "Entrez une ville ou code postal"),
  radius: z.number().min(500).max(100_000).default(5000),
  // Limité à 5000 max pour éviter de surcharger le système
  maxResults: z.number().min(1).max(5000).default(100),
  provider: z
    .enum(["osm", "google", "pagesjaunes", "servicall", "b2c", "auto"])
    .default("auto"),
  // Filtres B2C optionnels
  housingType: z.enum(["house", "apartment", "all"]).optional(),
  estimatedIncome: z.enum(["low", "medium", "high", "very_high", "all"]).optional(),
  hasChildren: z.boolean().optional(),
  propertyStatus: z.enum(["owner", "tenant", "all"]).optional(),
  ageRange: z.string().optional(),
});

// ── Router ────────────────────────────────────────────────────────────────


// ── P1.1: Quota enforcement ──────────────────────────────────────────────────
// Limite dure par extraction et par mois pour protéger les ressources
const MAX_RESULTS_PER_EXTRACTION = 5_000;   // Hard cap par requête
const MAX_MONTHLY_EXTRACTIONS = 50;          // Extractions par tenant/mois
const MAX_MONTHLY_LEADS = 50_000;            // Leads totaux par tenant/mois

/**
 * checkExtractionQuota — Vérifie et enforce les quotas avant extraction.
 * Lève une TRPCError si le quota est dépassé.
 */
async function checkExtractionQuota(tenantId: number, requestedResults: number): Promise<void> {
  // 1. Hard cap par extraction
  if (requestedResults > MAX_RESULTS_PER_EXTRACTION) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Le nombre de résultats demandés (${requestedResults}) dépasse le maximum autorisé par extraction (${MAX_RESULTS_PER_EXTRACTION}).`,
    });
  }

  // 2. Quota mensuel (comptage via DB)
  try {
    const db = getDbInstance();
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const { sql } = await import("drizzle-orm");
    const { count } = await import("drizzle-orm");

    // Compter extractions du mois
    const [monthlyStats] = await db
      .select({
        extractionCount: count(leadExtractions.id),
      })
      .from(leadExtractions)
      .where(
        sql`${leadExtractions.tenantId} = ${tenantId}
          AND ${leadExtractions.createdAt} >= ${startOfMonth.toISOString()}`
      );

    const extractionCount = Number(monthlyStats?.extractionCount ?? 0);
    if (extractionCount >= MAX_MONTHLY_EXTRACTIONS) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: `Quota mensuel atteint : ${extractionCount}/${MAX_MONTHLY_EXTRACTIONS} extractions ce mois-ci. Revenez le mois prochain.`,
      });
    }
  } catch (err) {
    // Si erreur DB sur le comptage, log et on laisse passer (fail-open non bloquant)
    if (err instanceof TRPCError) throw err;
    logger.warn("[LeadExtraction] Quota check DB error — fail-open", { tenantId, err });
  }
}

export const leadExtractionRouterV2 = router({
  /**
   * search — Lance une extraction asynchrone
   * Retourne l'ID de l'extraction pour le suivi
   */
  search: tenantProcedure
    .input(searchSchema)
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;

      logger.info("[LeadExtraction] Search started", {
        query: input.query,
        location: input.location,
        provider: input.provider,
        maxResults: input.maxResults,
        tenantId,
      });

      try {
        // ✅ P1.1: Enforce quota avant lancement
        await checkExtractionQuota(tenantId, input.maxResults);

        const extractionId = await startAsyncExtraction({
          ...input,
          tenantId,
        });

        return {
          success: true,
          extractionId,
          message: `Extraction lancée. ID: ${extractionId}`,
        };
      } catch (err) {
        logger.error("[LeadExtraction] Search failed", { err, tenantId });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: err instanceof Error ? err.message : "Erreur lors de la recherche.",
        });
      }
    }),

  /**
   * getResults — Récupère les résultats paginés d'une extraction
   */
  getResults: tenantProcedure
    .input(
      z.object({
        extractionId: z.number(),
        page: z.number().min(1).default(1),
        pageSize: z.number().min(1).max(100).default(50),
      })
    )
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;

      try {
        const result = await getExtractionResults(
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
        logger.error("[LeadExtraction] Get results failed", { err, tenantId });
        throw new TRPCError({
          code: "NOT_FOUND",
          message: err instanceof Error ? err.message : "Extraction not found",
        });
      }
    }),

  /**
   * getStatus — Récupère le statut d'une extraction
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
            // ✅ FIX 2 — and() Drizzle au lieu de && JavaScript (IDOR fix)
            and(
              eq(leadExtractions.id, input.extractionId),
              eq(leadExtractions.tenantId, tenantId)
            )
          )
          .limit(1);

        if (!extraction.length) {
          throw new Error("Extraction not found");
        }

        const ext = extraction[0];

        // Récupérer le job BullMQ associé
        const jobs = await db
          .select()
          .from(extractionJobs)
          .where(eq(extractionJobs.extractionId, input.extractionId))
          .limit(1);

        let jobProgress = 0;
        if (jobs.length > 0) {
          const queue = getExtractionQueue();
          const job = await queue.getJob(jobs[0].bullJobId || "");
          if (job) {
            jobProgress = job.progress() as number;
          }
        }

        return {
          success: true,
          extraction: ext,
          jobProgress,
        };
      } catch (err) {
        logger.error("[LeadExtraction] Get status failed", { err, tenantId });
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Extraction not found",
        });
      }
    }),

  /**
   * importProspects — Importer des leads sélectionnés dans le CRM
   */
  importProspects: tenantProcedure
    .input(
      z.object({
        extractionId: z.number().optional(),
        businesses: z.array(businessSchema).min(1, "Sélectionnez au moins un lead"),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenantId;
      const db = getDbInstance();

      try {

        let imported = 0,
          skipped = 0,
          errors = 0;

        for (const biz of input.businesses) {
          try {
            if (biz.phone) {
              const exist = await db
                .select()
                .from(prospects)
                .where(
                  and(eq(prospects.tenantId, tenantId), eq(prospects.phone, biz.phone))
                )
                .limit(1);

              if (exist.length) {
                skipped++;
                continue;
              }
            }

            const parts = biz.name.split(" ");
            await db.insert(prospects).values({
              tenantId,
              firstName: parts[0] || biz.name,
              lastName: parts.slice(1).join(" ") || undefined,
              company: biz.isIndividual ? undefined : biz.name,
              phone: biz.phone,
              email: biz.email,
              source: `extraction-${biz._source}`,
              notes: `📍 ${biz.address}, ${biz.city}\n🏷️ ${biz.category || ""}\n${biz.description || ""}`,
              status: "new",
              metadata: { ...biz, extractionId: input.extractionId },
            });

            imported++;
          } catch (err) {
            logger.error("[LeadExtraction] Import error for business", { biz, err });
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
          message: `${imported} lead(s) importé(s), ${skipped} doublon(s) ignoré(s)`,
        };
      } catch (err) {
        logger.error("[LeadExtraction] Import failed", { err, tenantId });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erreur lors de l'importation.",
        });
      }
    }),

  /**
   * history — Récupérer l'historique des extractions
   */
  history: tenantProcedure
    .input(z.object({ limit: z.number().default(10) }))
    .query(async ({ input, ctx }) => {
      const db = getDbInstance();

      try {
        return await db
          .select()
          .from(leadExtractions)
          .where(eq(leadExtractions.tenantId, ctx.tenantId))
          .orderBy(desc(leadExtractions.createdAt))
          .limit(input.limit);
      } catch (err) {
        logger.error("[LeadExtraction] History query failed", { err });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erreur lors de la récupération de l'historique.",
        });
      }
    }),

  /**
   * getApiKeys — Statut des clés BYOK
   */
  getApiKeys: tenantProcedure.query(async ({ ctx }) => {
    const tenantId = ctx.tenantId;

    try {
      const { getAPIKey } = await import("../services/leadExtractionServiceV2");

      const [googleKey, pjKey] = await Promise.all([
        getAPIKey(tenantId, "google_maps").catch(() => null),
        getAPIKey(tenantId, "pages_jaunes").catch(() => null),
      ]);

      return {
        hasGoogleKey: !!googleKey,
        googleKeyMasked: googleKey
          ? `${googleKey.slice(0, 4)}...${googleKey.slice(-4)}`
          : undefined,
        hasPagesJaunesKey: !!pjKey,
        pagesJaunesKeyMasked: pjKey
          ? `${pjKey.slice(0, 4)}...${pjKey.slice(-4)}`
          : undefined,
      };
    } catch (err) {
      logger.error("[LeadExtraction] Get API keys failed", { err });
      return {
        hasGoogleKey: false,
        hasPagesJaunesKey: false,
      };
    }
  }),

  /**
   * saveApiKeys — Sauvegarder les clés API
   */
  saveApiKeys: tenantProcedure
    .input(
      z.object({
        googleMapsApiKey: z.string().optional(),
        pagesJaunesApiKey: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      try {
        const { saveAPIKey } = await import("../services/leadExtractionServiceV2");

        if (input.googleMapsApiKey)
          await saveAPIKey(ctx.tenantId, "google_maps", input.googleMapsApiKey);
        if (input.pagesJaunesApiKey)
          await saveAPIKey(ctx.tenantId, "pages_jaunes", input.pagesJaunesApiKey);

        return { success: true };
      } catch (err) {
        logger.error("[LeadExtraction] Save API keys failed", { err });
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Erreur lors de la sauvegarde des clés API.",
        });
      }
    }),
});
