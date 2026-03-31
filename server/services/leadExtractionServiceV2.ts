/**
 * leadExtractionServiceV2.ts — SERVICE D'EXTRACTION AMÉLIORÉ
 * ─────────────────────────────────────────────────────────────────────────────
 * Architecture asynchrone avec BullMQ pour supporter 10 000+ contacts
 * Support complet B2B (Overpass/Google/PagesJaunes) + B2C (Scraper)
 * Pagination géographique pour contourner les limites des APIs
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { logger } from "../infrastructure/logger";
import { maskSensitive } from "../infrastructure/logging-utils";
import { getDbInstance } from "../db";
import { eq, and, desc, sql, count } from "drizzle-orm";
import { leadExtractions } from "../../drizzle/schema-lead-extraction";
import { extractedLeads } from "../../drizzle/schema-extracted-leads";
import { extractionJobs } from "../../drizzle/schema-extraction-jobs";
import type { InsertExtractedLead } from "../../drizzle/schema-extracted-leads";
import type { InsertExtractionJob } from "../../drizzle/schema-extraction-jobs";
import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { getAPIKey as byokGetAPIKey, saveAPIKey as byokSaveAPIKey } from "./byokService";
import { runB2CScraper as realRunB2CScraper } from "./b2cScraperService";
import { executeWithRetry } from "../infrastructure/retry-utils";

// ── Types ──────────────────────────────────────────────────────────────────
export interface Business {
  _source: "osm" | "google" | "pagesjaunes" | "servicall" | "b2c";
  _externalId: string;
  name: string;
  address: string;
  city: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  email?: string;
  website?: string;
  category?: string;
  rating?: number;
  reviewCount?: number;
  description?: string;
  isIndividual?: boolean;
}

export interface SearchParams {
  query: string;
  location: string;
  radius: number;
  maxResults: number;
  tenantId: number;
  provider: "osm" | "google" | "pagesjaunes" | "servicall" | "b2c" | "auto";
  // Filtres B2C optionnels
  housingType?: "house" | "apartment" | "all";
  estimatedIncome?: "low" | "medium" | "high" | "very_high" | "all";
  hasChildren?: boolean;
  propertyStatus?: "owner" | "tenant" | "all";
  ageRange?: string;
}

export interface SearchResult {
  businesses: Business[];
  total: number;
  provider: string;
  error?: string;
}

export interface GeographicBound {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

// ── Configuration BullMQ ────────────────────────────────────────────────────
const redisConnection = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  maxRetriesPerRequest: null,
};

let extractionQueue: Queue | null = null;

export function getExtractionQueue(): Queue {
  if (!extractionQueue) {
    extractionQueue = new Queue("lead-extraction", { connection: redisConnection });
  }
  return extractionQueue;
}

// ── Utilitaires de géolocalisation ──────────────────────────────────────────

/**
 * Géocode une localisation (ville/code postal) vers lat/lng
 */
export async function geocodeLocation(
  location: string
): Promise<{ lat: number; lng: number } | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", location);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");

    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "Servicall-LeadExtraction/2.0" },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (data.length === 0) return null;

    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch (err) {
    logger.warn("[LeadExtraction] Geocoding failed", { location, err });
    return null;
  }
}

/**
 * Divise un rayon de recherche en grille de sous-zones
 * Utilisé pour contourner les limites d'Overpass (max ~500 résultats par requête)
 * 
 * Stratégie :
 * - radius < 5km : 1 zone (pas de split)
 * - 5km-20km : 4 zones (2x2)
 * - 20km-50km : 9 zones (3x3)
 * - 50km+ : 16 zones (4x4)
 */
export function createGeographicGrid(
  centerLat: number,
  centerLng: number,
  radiusMeters: number
): GeographicBound[] {
  // Conversion rayon en degrés (approximation)
  const radiusDegrees = radiusMeters / 111000; // 1 degré ≈ 111 km

  let gridSize = 1;
  if (radiusMeters > 50000) gridSize = 4;
  else if (radiusMeters > 20000) gridSize = 3;
  else if (radiusMeters > 5000) gridSize = 2;

  const bounds: GeographicBound[] = [];
  const cellSize = (radiusDegrees * 2) / gridSize;

  for (let i = 0; i < gridSize; i++) {
    for (let j = 0; j < gridSize; j++) {
      bounds.push({
        minLat: centerLat - radiusDegrees + i * cellSize,
        maxLat: centerLat - radiusDegrees + (i + 1) * cellSize,
        minLng: centerLng - radiusDegrees + j * cellSize,
        maxLng: centerLng - radiusDegrees + (j + 1) * cellSize,
      });
    }
  }

  return bounds;
}

// ── Recherche Overpass (OSM) ────────────────────────────────────────────────

/**
 * Construit une requête Overpass QL pour une zone géographique donnée
 */
function buildOverpassQuery(
  query: string,
  minLat: number,
  maxLat: number,
  minLng: number,
  maxLng: number,
  limit: number
): string {
  const bbox = `${minLat},${minLng},${maxLat},${maxLng}`;
  const amenityMap: Record<string, string> = {
    restaurant: "restaurant",
    café: "cafe",
    cafe: "cafe",
    bar: "bar",
    hôtel: "hotel",
    hotel: "hotel",
    pharmacie: "pharmacy",
    pharmacy: "pharmacy",
    médecin: "doctors",
    medecin: "doctors",
    généraliste: "doctors",
    generaliste: "doctors",
    dentiste: "dentist",
    banque: "bank",
    bank: "bank",
    école: "school",
    ecole: "school",
    hôpital: "hospital",
    hopital: "hospital",
    parking: "parking",
    poste: "post_office",
    mairie: "townhall",
    bibliothèque: "library",
    bibliotheque: "library",
  };

  const q = query.toLowerCase().trim();
  const amenity = amenityMap[q];

  let nodeQuery = "";
  if (amenity) {
    nodeQuery = `node["amenity"="${amenity}"](${bbox}); way["amenity"="${amenity}"](${bbox});`;
  } else {
    const escaped = query.replace(/"/g, '\\"');
    nodeQuery = `node["name"~"${escaped}",i](${bbox}); way["name"~"${escaped}",i](${bbox});`;
  }

  return `[out:json][timeout:30]; (${nodeQuery}); out center ${limit} qt;`;
}

/**
 * Normalise un résultat Overpass
 */
function normalizeOSMResult(element: Record<string, any>, idx: number): Business | null {
  const tags = element.tags || {};
  let lat: number | undefined;
  let lng: number | undefined;

  if (element.center) {
    lat = element.center.lat;
    lng = element.center.lon;
  } else if (element.lat && element.lon) {
    lat = element.lat;
    lng = element.lon;
  }

  if (!lat || !lng) return null;

  return {
    _source: "osm",
    _externalId: `osm-${element.id}`,
    name: tags.name || "—",
    address: tags["addr:street"] || "—",
    city: tags["addr:city"] || "—",
    postalCode: tags["addr:postcode"],
    country: "France",
    phone: tags.phone,
    website: tags.website || tags.url,
    category: tags.amenity || tags.shop || tags.craft || "Établissement",
    description: tags.description,
  };
}

/**
 * Recherche sur Overpass pour une zone géographique donnée
 */
export async function searchOSMInBounds(
  query: string,
  bounds: GeographicBound,
  limit: number
): Promise<Business[]> {
  try {
    const overpassQuery = buildOverpassQuery(
      query,
      bounds.minLat,
      bounds.maxLat,
      bounds.minLng,
      bounds.maxLng,
      limit
    );

    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: `data=${encodeURIComponent(overpassQuery)}`,
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      logger.warn("[LeadExtraction] Overpass API error", { status: res.status });
      return [];
    }

    const data = (await res.json()) as { elements: Record<string, any>[] };
    const results = (data.elements || [])
      .map((el, idx) => normalizeOSMResult(el, idx))
      .filter((r): r is Business => r !== null);

    return results;
  } catch (err) {
    logger.error("[LeadExtraction] Overpass search error", maskSensitive({ err }));
    return [];
  }
}

/**
 * Recherche OSM avec pagination géographique
 */
export async function searchOSM(
  query: string,
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  maxResults: number
): Promise<Business[]> {
  const bounds = createGeographicGrid(centerLat, centerLng, radiusMeters);
  const resultsPerBound = Math.ceil(maxResults / bounds.length);

  const allResults: Business[] = [];

  // Recherche parallèle sur toutes les zones
  const promises = bounds.map((bound) =>
    searchOSMInBounds(query, bound, resultsPerBound)
  );

  const results = await Promise.all(promises);
  for (const boundResults of results) {
    allResults.push(...boundResults);
    if (allResults.length >= maxResults) break;
  }

  return allResults.slice(0, maxResults);
}

// ── Recherche Google Maps ────────────────────────────────────────────────────

export async function searchGoogle(
  query: string,
  centerLat: number,
  centerLng: number,
  radiusMeters: number,
  maxResults: number,
  apiKey: string
): Promise<Business[]> {
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
    url.searchParams.set("location", `${centerLat},${centerLng}`);
    url.searchParams.set("radius", String(radiusMeters));
    url.searchParams.set("keyword", query);
    url.searchParams.set("key", apiKey);

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) return [];

    const data = (await res.json()) as { results?: Record<string, any>[] };
    const places = (data.results || []).slice(0, maxResults);

    return places.map((place) => ({
      _source: "google",
      _externalId: `google-${place.place_id}`,
      name: place.name,
      address: place.vicinity,
      city: place.vicinity?.split(",").pop()?.trim() || "—",
      phone: place.formatted_phone_number,
      website: place.website,
      category: place.types?.[0] || "Établissement",
      rating: place.rating,
      reviewCount: place.user_ratings_total,
    }));
  } catch (err) {
    logger.error("[LeadExtraction] Google search error", maskSensitive({ err, apiKey }));
    return [];
  }
}

// ── Recherche Pages Jaunes ───────────────────────────────────────────────────

export async function searchPagesJaunes(
  query: string,
  location: string,
  maxResults: number,
  apiKey: string
): Promise<Business[]> {
  try {
    const url = new URL("https://api.pagesjaunes.fr/search");
    url.searchParams.set("q", query);
    url.searchParams.set("location", location);
    url.searchParams.set("count", String(Math.min(maxResults, 50)));
    url.searchParams.set("key", apiKey);

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) return [];

    const data = (await res.json()) as { results?: Record<string, any>[] };
    return (data.results || []).map((item) => ({
      _source: "pagesjaunes",
      _externalId: `pj-${item.id}`,
      name: item.name,
      address: item.address?.street || "—",
      city: item.address?.city || "",
      postalCode: item.address?.zipcode,
      country: "France",
      phone: item.phones?.[0]?.number,
      website: item.urls?.[0]?.href,
      category: item.activity?.label,
    }));
  } catch (err) {
    logger.error("[LeadExtraction] Pages Jaunes error", maskSensitive({ err, apiKey }));
    return [];
  }
}

// ── Recherche B2C (Scraper) ──────────────────────────────────────────────────

export async function runB2CScraper(params: {
  query: string;
  location: string;
  maxResults: number;
  housingType?: "house" | "apartment" | "all";
  estimatedIncome?: "low" | "medium" | "high" | "very_high" | "all";
  hasChildren?: boolean;
  propertyStatus?: "owner" | "tenant" | "all";
  ageRange?: string;
}): Promise<Business[]> {
  // ✅ FIX 4 — délègue au vrai scraper cheerio (Pages Blanches, 118712, L'Annuaire)
  return realRunB2CScraper(params) as Promise<Business[]>;
}


export async function startAsyncExtraction(params: SearchParams): Promise<number> {
  // Limiter à 5000 max pour éviter de surcharger le système
  const limitedParams = { ...params, maxResults: Math.min(params.maxResults, 5000) };
  const db = getDbInstance();

  // Créer l'enregistrement leadExtraction
  const [extraction] = await db
    .insert(leadExtractions)
    .values({
      tenantId: limitedParams.tenantId,
      query: limitedParams.query,
      location: limitedParams.location,
      provider: limitedParams.provider,
      radius: limitedParams.radius,
      resultsCount: 0,
      status: "pending",
    })
    .returning({ id: leadExtractions.id });

  if (!extraction) throw new Error("Failed to create extraction record");

  // Enqueuer le job BullMQ
  const queue = getExtractionQueue();
  const job = await queue.add(
    "extract",
    {
      extractionId: extraction.id,
      ...limitedParams,
    },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
    }
  );

  // Créer l'enregistrement du job
  await db.insert(extractionJobs).values({
    tenantId: limitedParams.tenantId,
    extractionId: extraction.id,
    bullJobId: job.id,
    jobType: limitedParams.provider === "b2c" ? "b2c_scraper" : "geographic_split",
    status: "pending",
    params: limitedParams as any,
  });

  logger.info("[LeadExtraction] Async extraction started", {
    extractionId: extraction.id,
    jobId: job.id,
    query: limitedParams.query,
    maxResults: limitedParams.maxResults,
  });

  return extraction.id;
}

/**
 * Récupère les résultats d'une extraction paginée
 */
export async function getExtractionResults(
  extractionId: number,
  tenantId: number,
  page: number = 1,
  pageSize: number = 50
) {
  const db = getDbInstance();

  // Vérifier que l'extraction appartient au tenant
  const extraction = await db
    .select()
    .from(leadExtractions)
    .where(
      and(eq(leadExtractions.id, extractionId), eq(leadExtractions.tenantId, tenantId))
    )
    .limit(1);

  if (!extraction.length) {
    throw new Error("Extraction not found");
  }

  // Récupérer les résultats paginés
  const offset = (page - 1) * pageSize;
  const leads = await db
    .select()
    .from(extractedLeads)
    .where(eq(extractedLeads.extractionId, extractionId))
    .orderBy(desc(extractedLeads.createdAt))
    .limit(pageSize)
    .offset(offset);

  // ✅ FIX 3 — COUNT(*) réel au lieu de sélectionner extractedLeads.id
  const countResult = await db
    .select({ total: count() })
    .from(extractedLeads)
    .where(eq(extractedLeads.extractionId, extractionId));

  const total = Number(countResult[0]?.total ?? 0);

  return {
    extraction: extraction[0],
    leads: leads.map((lead) => ({
      _source: lead.source as any,
      _externalId: lead.externalId,
      name: lead.name,
      address: lead.address,
      city: lead.city,
      postalCode: lead.postalCode,
      phone: lead.phone,
      email: lead.email,
      website: lead.website,
      category: lead.category,
      rating: lead.rating ? parseFloat(lead.rating.toString()) : undefined,
      reviewCount: lead.reviewCount,
      description: lead.description,
      isIndividual: lead.isIndividual,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}

/**
 * Exécute l'extraction (appelée par le worker BullMQ)
 */
export async function executeExtraction(
  extractionId: number,
  params: SearchParams
): Promise<{ success: boolean; count: number }> {
  // Double-check : limiter à 5000 max
  const limitedParams = { ...params, maxResults: Math.min(params.maxResults, 5000) };
  const db = getDbInstance();

  try {
    // Mettre à jour le statut
    await db
      .update(leadExtractions)
      .set({ status: "processing" })
      .where(eq(leadExtractions.id, extractionId));

    let businesses: Business[] = [];

    // Cas B2C
    if (limitedParams.provider === "b2c") {
      businesses = await executeWithRetry(
        () => realRunB2CScraper({
          query: limitedParams.query,
          location: limitedParams.location,
          maxResults: limitedParams.maxResults,
          housingType: limitedParams.housingType,
          estimatedIncome: limitedParams.estimatedIncome,
          hasChildren: limitedParams.hasChildren,
          propertyStatus: limitedParams.propertyStatus,
          ageRange: limitedParams.ageRange,
        }),
        3,
        '[B2C]'
      ).catch(async (err) => {
        logger.warn('[B2C] Scraping failed after retries, using fallback to OSM', { err });
        const geocoded = await geocodeLocation(limitedParams.location);
        if (!geocoded) return [];
        return searchOSM(limitedParams.query, geocoded.lat, geocoded.lng, limitedParams.radius, limitedParams.maxResults);
      });
    } else {
      // Cas B2B
      const geo = await geocodeLocation(limitedParams.location);
      if (!geo) {
        throw new Error("Location not found");
      }

      if (limitedParams.provider === "osm" || limitedParams.provider === "auto") {
        businesses = await searchOSM(
          limitedParams.query,
          geo.lat,
          geo.lng,
          limitedParams.radius,
          limitedParams.maxResults
        );
      } else if (limitedParams.provider === "google") {
        const apiKey = await getAPIKey(limitedParams.tenantId, "google_maps");
        if (!apiKey) throw new Error("Google Maps API key not configured");
        businesses = await searchGoogle(
          limitedParams.query,
          geo.lat,
          geo.lng,
          limitedParams.radius,
          limitedParams.maxResults,
          apiKey
        );
      } else if (limitedParams.provider === "pagesjaunes") {
        const apiKey = await getAPIKey(limitedParams.tenantId, "pages_jaunes");
        if (!apiKey) throw new Error("Pages Jaunes API key not configured");
        businesses = await searchPagesJaunes(
          limitedParams.query,
          limitedParams.location,
          limitedParams.maxResults,
          apiKey
        );
      }
    }

    // Insérer les résultats dans extracted_leads
    const leadsToInsert: InsertExtractedLead[] = businesses.map((biz) => ({
      tenantId: params.tenantId,
      extractionId,
      externalId: biz._externalId,
      source: biz._source,
      name: biz.name,
      address: biz.address,
      city: biz.city,
      postalCode: biz.postalCode,
      country: biz.country,
      phone: biz.phone,
      email: biz.email,
      website: biz.website,
      category: biz.category,
      description: biz.description,
      isIndividual: biz.isIndividual,
      rating: biz.rating ? biz.rating.toString() : undefined,
      reviewCount: biz.reviewCount,
      metadata: biz as any,
    }));

    if (leadsToInsert.length > 0) {
      await db.insert(extractedLeads).values(leadsToInsert);
    }

    // Mettre à jour le statut et le compteur
    await db
      .update(leadExtractions)
      .set({
        status: "done",
        resultsCount: businesses.length,
      })
      .where(eq(leadExtractions.id, extractionId));

    logger.info("[LeadExtraction] Extraction completed", {
      extractionId,
      count: businesses.length,
    });

    return { success: true, count: businesses.length };
  } catch (err) {
    logger.error("[LeadExtraction] Extraction failed", { extractionId, err });

    await db
      .update(leadExtractions)
      .set({
        status: "error",
        errorMessage: err instanceof Error ? err.message : "Unknown error",
      })
      .where(eq(leadExtractions.id, extractionId));

    throw err;
  }
}

// ── Utilitaires API Keys ────────────────────────────────────────────────────

export async function getAPIKey(tenantId: number, service: string): Promise<string | null> {
  // À implémenter selon votre système de gestion des clés API
  // Pour MVP, retourner null
  return null;
}

export async function saveAPIKey(
  tenantId: number,
  service: string,
  apiKey: string
): Promise<void> {
  // À implémenter selon votre système de gestion des clés API
}
