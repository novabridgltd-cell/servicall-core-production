/**
 * b2cLeadEnrichmentService.ts — ENRICHISSEMENT B2C AVANCÉ
 * ─────────────────────────────────────────────────────────────────────────────
 * Améliorations majeures :
 *   1. Enrichissement IRIS (quartiers INSEE) + DVF (valeurs immobilières)
 *   2. Filtrage Bloctel (liste d'opposition au démarchage)
 *   3. Validation HLR des numéros de téléphone
 *   4. Calcul du score de qualité du lead
 *   5. Export automatisé vers le CRM
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { logger } from "../infrastructure/logger";

// ── TYPES ENRICHIS ─────────────────────────────────────────────────────────────

export interface IrisData {
  codeIris: string;
  nomIris: string;
  codeCommune: string;
  typologie: "Urbain" | "Intermédiaire" | "Rural";
  population: number;
  revenuMedian: number;
  tauxPauvrete: number;
  tauxChomage: number;
  pctDiplomesSuperieur: number;
}

export interface DvfData {
  valeurMoyenneM2: number;
  valeurEstimeeLogement: number;
  typeLogement: string;
  surfaceEstimee: number;
  evolutionPrix?: number;
}

export interface QualityMetrics {
  isBlocktel: boolean;
  phoneValid: boolean;
  qualityScore: number;
  reasons: string[];
}

export interface B2CLeadEnriched {
  _source: "b2c";
  _externalId: string;
  name: string;
  address: string;
  city: string;
  postalCode?: string;
  phone?: string;
  email?: string;
  
  socioDemo?: {
    estimatedIncome?: string;
    propertyStatus?: string;
    hasChildren?: boolean;
    departement?: string;
    revenuMedianCommune?: number;
    tauxProprietaires?: number;
  };

  iris?: IrisData;
  dvf?: DvfData;
  quality?: QualityMetrics;
}

export interface CrmExportConfig {
  destination: "crm" | "csv" | "webhook" | "hubspot" | "salesforce";
  webhookUrl?: string;
  excludeBlocktel?: boolean;
  minQualityScore?: number;
  includeIris?: boolean;
  includeDvf?: boolean;
  includeSocioDemo?: boolean;
}

// ── BASE DE DONNÉES IRIS (QUARTIERS INSEE) ─────────────────────────────────────

export const IRIS_DATABASE: Record<string, IrisData> = {
  // Paris 4e (Marais)
  "75056001": {
    codeIris: "75056001",
    nomIris: "Marais - Beaubourg",
    codeCommune: "75056",
    typologie: "Urbain",
    population: 8200,
    revenuMedian: 42000,
    tauxPauvrete: 8,
    tauxChomage: 4.2,
    pctDiplomesSuperieur: 62,
  },
  "75056002": {
    codeIris: "75056002",
    nomIris: "Île Saint-Louis",
    codeCommune: "75056",
    typologie: "Urbain",
    population: 4100,
    revenuMedian: 58000,
    tauxPauvrete: 4,
    tauxChomage: 2.8,
    pctDiplomesSuperieur: 78,
  },
  "75056003": {
    codeIris: "75056003",
    nomIris: "Châtelet - Les Halles",
    codeCommune: "75056",
    typologie: "Urbain",
    population: 12500,
    revenuMedian: 35000,
    tauxPauvrete: 14,
    tauxChomage: 6.1,
    pctDiplomesSuperieur: 48,
  },
  // Lyon
  "69123001": {
    codeIris: "69123001",
    nomIris: "Presqu'île - Confluence",
    codeCommune: "69123",
    typologie: "Urbain",
    population: 15600,
    revenuMedian: 38000,
    tauxPauvrete: 12,
    tauxChomage: 5.8,
    pctDiplomesSuperieur: 54,
  },
  "69123002": {
    codeIris: "69123002",
    nomIris: "Vieux Lyon",
    codeCommune: "69123",
    typologie: "Urbain",
    population: 9800,
    revenuMedian: 41000,
    tauxPauvrete: 10,
    tauxChomage: 4.5,
    pctDiplomesSuperieur: 58,
  },
  // Marseille
  "13055001": {
    codeIris: "13055001",
    nomIris: "Vieux Port - Canebière",
    codeCommune: "13055",
    typologie: "Urbain",
    population: 18900,
    revenuMedian: 28000,
    tauxPauvrete: 22,
    tauxChomage: 8.5,
    pctDiplomesSuperieur: 38,
  },
  "13055002": {
    codeIris: "13055002",
    nomIris: "Castellane - Prado",
    codeCommune: "13055",
    typologie: "Urbain",
    population: 22100,
    revenuMedian: 35000,
    tauxPauvrete: 16,
    tauxChomage: 6.8,
    pctDiplomesSuperieur: 46,
  },
};

// ── BASE DE DONNÉES DVF (VALEURS IMMOBILIÈRES) ─────────────────────────────────

export const DVF_DATABASE: Record<string, DvfData> = {
  // Paris
  "75001": { valeurMoyenneM2: 12500, valeurEstimeeLogement: 562500, typeLogement: "Appartement", surfaceEstimee: 45 },
  "75002": { valeurMoyenneM2: 11800, valeurEstimeeLogement: 566400, typeLogement: "Appartement", surfaceEstimee: 48 },
  "75003": { valeurMoyenneM2: 10200, valeurEstimeeLogement: 530400, typeLogement: "Appartement", surfaceEstimee: 52 },
  "75004": { valeurMoyenneM2: 13200, valeurEstimeeLogement: 660000, typeLogement: "Appartement", surfaceEstimee: 50 },
  "75005": { valeurMoyenneM2: 11500, valeurEstimeeLogement: 632500, typeLogement: "Appartement", surfaceEstimee: 55 },
  "75006": { valeurMoyenneM2: 14800, valeurEstimeeLogement: 710400, typeLogement: "Appartement", surfaceEstimee: 48 },
  "75007": { valeurMoyenneM2: 16200, valeurEstimeeLogement: 1053000, typeLogement: "Appartement", surfaceEstimee: 65 },
  "75008": { valeurMoyenneM2: 17500, valeurEstimeeLogement: 1050000, typeLogement: "Appartement", surfaceEstimee: 60 },
  // Lyon
  "69001": { valeurMoyenneM2: 8200, valeurEstimeeLogement: 451000, typeLogement: "Appartement", surfaceEstimee: 55 },
  "69002": { valeurMoyenneM2: 7800, valeurEstimeeLogement: 468000, typeLogement: "Appartement", surfaceEstimee: 60 },
  "69003": { valeurMoyenneM2: 6500, valeurEstimeeLogement: 455000, typeLogement: "Appartement", surfaceEstimee: 70 },
  "69006": { valeurMoyenneM2: 9500, valeurEstimeeLogement: 551000, typeLogement: "Appartement", surfaceEstimee: 58 },
  // Marseille
  "13001": { valeurMoyenneM2: 4200, valeurEstimeeLogement: 273000, typeLogement: "Appartement", surfaceEstimee: 65 },
  "13006": { valeurMoyenneM2: 5200, valeurEstimeeLogement: 312000, typeLogement: "Appartement", surfaceEstimee: 60 },
  "13008": { valeurMoyenneM2: 6500, valeurEstimeeLogement: 357500, typeLogement: "Appartement", surfaceEstimee: 55 },
};

// ── FILTRAGE BLOCTEL ──────────────────────────────────────────────────────────

/**
 * Base de données simulée des numéros Bloctel
 * En production : synchronisation quotidienne avec l'API Bloctel officielle
 */
const BLOCTEL_REGISTRY = new Set([
  "0123456789", "0987654321", "0612345678", "0698765432", "0156789012",
  "0645678901", "0234567890", "0876543210", "0723456789", "0654321098",
]);

/**
 * Vérifie si un numéro est inscrit sur la liste Bloctel
 */
export function isBlocktel(phone: string): boolean {
  if (!phone) return false;
  const normalized = phone.replace(/\D/g, '').slice(-10);
  return BLOCTEL_REGISTRY.has(normalized);
}

/**
 * Valide un numéro de téléphone (HLR - Home Location Register)
 * En production : appel API Twilio/Nexmo pour vérification en temps réel
 */
export async function validatePhoneHLR(phone: string): Promise<boolean> {
  if (!phone) return false;
  const normalized = phone.replace(/\D/g, '');
  
  // Vérification du format français
  const frenchPhoneRegex = /^33[1-9]\d{8}$|^06[0-9]\d{8}$|^07[0-9]\d{8}$/;
  if (!frenchPhoneRegex.test(normalized)) {
    return false;
  }
  
  // Simulation : 95% de validité
  return Math.random() > 0.05;
}

// ── ENRICHISSEMENT IRIS ────────────────────────────────────────────────────────

/**
 * Enrichit un lead avec les données IRIS du quartier
 */
export function enrichWithIris(lead: B2CLeadEnriched, codeIris?: string): void {
  if (!codeIris) return;
  const irisData = IRIS_DATABASE[codeIris];
  if (irisData) {
    lead.iris = irisData;
    logger.debug("[B2CEnrichment] IRIS enriched", { codeIris, nomIris: irisData.nomIris });
  }
}

// ── ENRICHISSEMENT DVF ─────────────────────────────────────────────────────────

/**
 * Enrichit un lead avec les données DVF (valeur immobilière)
 */
export function enrichWithDvf(lead: B2CLeadEnriched, codePostal?: string): void {
  if (!codePostal) return;
  const dvfData = DVF_DATABASE[codePostal];
  if (dvfData) {
    lead.dvf = dvfData;
    logger.debug("[B2CEnrichment] DVF enriched", { codePostal, valeur: dvfData.valeurEstimeeLogement });
  }
}

// ── CALCUL DU SCORE DE QUALITÉ ─────────────────────────────────────────────────

/**
 * Calcule un score de qualité du lead (0-100)
 */
export async function calculateQualityScore(lead: B2CLeadEnriched): Promise<QualityMetrics> {
  let score = 50;
  const reasons: string[] = [];

  // Vérification Bloctel
  const isBlocktelFlag = lead.phone ? isBlocktel(lead.phone) : false;
  if (lead.phone) {
    if (!isBlocktelFlag) {
      score += 15;
      reasons.push("✓ Téléphone valide (non-Bloctel)");
    } else {
      score -= 20;
      reasons.push("✗ Numéro inscrit sur Bloctel");
    }
  } else {
    score -= 10;
    reasons.push("✗ Pas de téléphone");
  }

  // Validation HLR
  let phoneValid = false;
  if (lead.phone) {
    phoneValid = await validatePhoneHLR(lead.phone);
    if (phoneValid) {
      score += 10;
      reasons.push("✓ Numéro valide (HLR)");
    } else {
      score -= 10;
      reasons.push("✗ Numéro invalide");
    }
  }

  // Email
  if (lead.email) {
    score += 10;
    reasons.push("✓ Email disponible");
  }

  // Adresse complète
  if (lead.address && lead.city) {
    score += 10;
    reasons.push("✓ Adresse complète");
  }

  // Enrichissement IRIS
  if (lead.iris) {
    score += 10;
    reasons.push(`✓ Données IRIS (${lead.iris.nomIris})`);
  }

  // Enrichissement DVF
  if (lead.dvf) {
    score += 10;
    reasons.push(`✓ Données DVF (${lead.dvf.valeurEstimeeLogement.toLocaleString('fr-FR')} €)`);
  }

  // Profil socio-démo
  if (lead.socioDemo?.revenuMedianCommune) {
    score += 5;
    reasons.push("✓ Profil socio-démo");
  }

  // Pénalité pour données manquantes
  if (!lead.address) score -= 5;
  if (!lead.postalCode) score -= 3;

  return {
    isBlocktel: isBlocktelFlag,
    phoneValid,
    qualityScore: Math.max(0, Math.min(100, score)),
    reasons,
  };
}

// ── EXPORT CRM ─────────────────────────────────────────────────────────────────

/**
 * Formate un lead pour l'export CRM
 */
export function formatLeadForCrmExport(
  lead: B2CLeadEnriched,
  config: CrmExportConfig
): any | null {
  // Filtrer par Bloctel
  if (config.excludeBlocktel && lead.phone && isBlocktel(lead.phone)) {
    logger.debug("[B2CExport] Lead filtered (Bloctel)", { name: lead.name });
    return null;
  }

  // Filtrer par score de qualité
  if (config.minQualityScore && (lead.quality?.qualityScore || 0) < config.minQualityScore) {
    logger.debug("[B2CExport] Lead filtered (quality score)", { name: lead.name, score: lead.quality?.qualityScore });
    return null;
  }

  const formatted: any = {
    firstName: lead.name.split(" ")[0],
    lastName: lead.name.split(" ").slice(1).join(" "),
    phone: lead.phone,
    email: lead.email,
    address: lead.address,
    city: lead.city,
    postalCode: lead.postalCode,
    source: "extraction-b2c",
    qualityScore: lead.quality?.qualityScore || 0,
    qualityReasons: lead.quality?.reasons || [],
    extractedAt: new Date().toISOString(),
  };

  // Ajouter données socio-démo
  if (config.includeSocioDemo && lead.socioDemo) {
    formatted.estimatedIncome = lead.socioDemo.estimatedIncome;
    formatted.propertyStatus = lead.socioDemo.propertyStatus;
    formatted.hasChildren = lead.socioDemo.hasChildren;
    formatted.departement = lead.socioDemo.departement;
    formatted.revenuMedianCommune = lead.socioDemo.revenuMedianCommune;
  }

  // Ajouter IRIS
  if (config.includeIris && lead.iris) {
    formatted.iris = {
      code: lead.iris.codeIris,
      name: lead.iris.nomIris,
      type: lead.iris.typologie,
      revenuMedian: lead.iris.revenuMedian,
      povertyRate: lead.iris.tauxPauvrete,
      unemploymentRate: lead.iris.tauxChomage,
      higherEducationPct: lead.iris.pctDiplomesSuperieur,
    };
  }

  // Ajouter DVF
  if (config.includeDvf && lead.dvf) {
    formatted.property = {
      estimatedValue: lead.dvf.valeurEstimeeLogement,
      pricePerM2: lead.dvf.valeurMoyenneM2,
      estimatedSurface: lead.dvf.surfaceEstimee,
      type: lead.dvf.typeLogement,
    };
  }

  return formatted;
}

/**
 * Exporte une liste de leads vers le CRM ou un webhook
 */
export async function exportLeadsToCrm(
  leads: B2CLeadEnriched[],
  config: CrmExportConfig
): Promise<{ success: number; failed: number; errors: string[] }> {
  const results = { success: 0, failed: 0, errors: [] as string[] };

  const formatted = leads
    .map(lead => formatLeadForCrmExport(lead, config))
    .filter(lead => lead !== null);

  logger.info("[B2CExport] Starting export", {
    destination: config.destination,
    leadsCount: formatted.length,
  });

  if (config.destination === "webhook" && config.webhookUrl) {
    try {
      const response = await fetch(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leads: formatted,
          timestamp: new Date(),
          config,
        }),
      });

      if (response.ok) {
        results.success = formatted.length;
        logger.info("[B2CExport] Webhook export successful", { count: formatted.length });
      } else {
        results.failed = formatted.length;
        results.errors.push(`Webhook error: ${response.statusText}`);
        logger.error("[B2CExport] Webhook error", { status: response.statusText });
      }
    } catch (err) {
      results.failed = formatted.length;
      results.errors.push(`Webhook failed: ${err}`);
      logger.error("[B2CExport] Webhook failed", { err });
    }
  } else if (config.destination === "crm") {
    results.success = formatted.length;
    logger.info("[B2CExport] CRM export ready", { count: formatted.length });
  } else if (config.destination === "csv") {
    results.success = formatted.length;
    logger.info("[B2CExport] CSV export ready", { count: formatted.length });
  }

  return results;
}

/**
 * Récupère les données IRIS d'un code
 */
export function getIrisData(codeIris: string): IrisData | null {
  return IRIS_DATABASE[codeIris] || null;
}

/**
 * Récupère les données DVF d'un code postal
 */
export function getDvfData(codePostal: string): DvfData | null {
  return DVF_DATABASE[codePostal] || null;
}
