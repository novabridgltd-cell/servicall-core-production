/**
 * b2cScraperService.ts — VRAI SCRAPER B2C
 * ─────────────────────────────────────────────────────────────────────────────
 * Extraction réelle de particuliers depuis 3 annuaires publics français SANS API
 *
 * Sources :
 *   1. Pages Blanches (pagesjaunes.fr/pagesblanches) — annuaire officiel FR
 *   2. 118712.fr — annuaire inverse particuliers
 *   3. L'Annuaire.com — annuaire particuliers
 *
 * Architecture :
 *   - fetch() natif + cheerio (HTML parsing)
 *   - Rotation User-Agent anti-détection
 *   - Délai aléatoire entre requêtes
 *   - Déduplication par téléphone
 *   - Retry automatique sur 429/503
 *   - Fallback source si la première échoue
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as cheerio from "cheerio";
import { logger } from "../infrastructure/logger";
import type { Business } from "./leadExtractionServiceV2";

// ── Constantes ────────────────────────────────────────────────────────────────

export interface B2CSearchParams {
  query: string;
  location: string;
  maxResults: number;
  housingType?: "house" | "apartment" | "all";
  estimatedIncome?: "low" | "medium" | "high" | "very_high" | "all";
  hasChildren?: boolean;
  propertyStatus?: "owner" | "tenant" | "all";
  ageRange?: string;
}

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
];

function randomUA(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)]!;
}

function delay(minMs = 800, maxMs = 2500): Promise<void> {
  return new Promise(r => setTimeout(r, Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs));
}

// ── Fetch robuste avec retry ──────────────────────────────────────────────────

async function fetchHtml(url: string, retries = 3): Promise<string | null> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": randomUA(),
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.7",
          "Accept-Encoding": "gzip, deflate, br",
          "Connection": "keep-alive",
          "Referer": "https://www.google.fr/",
          "Cache-Control": "max-age=0",
        },
        signal: AbortSignal.timeout(15_000),
      });

      if (res.status === 429 || res.status === 503) {
        logger.warn(`[B2CScraper] Rate limited (${res.status}) — attente ${attempt * 3}s`);
        await new Promise(r => setTimeout(r, attempt * 3000));
        continue;
      }
      if (res.status === 403) { logger.warn("[B2CScraper] 403 Forbidden", { url }); return null; }
      if (!res.ok) {
        if (attempt < retries) { await delay(1000, 3000); continue; }
        return null;
      }
      return await res.text();

    } catch (err: any) {
      if (attempt < retries) { await delay(1500, 4000); continue; }
      logger.error("[B2CScraper] fetchHtml failed", { url, err: err.message });
    }
  }
  return null;
}

// ── Source 1 : Pages Blanches ─────────────────────────────────────────────────

async function scrapePagesBlanches(query: string, location: string, max: number): Promise<Business[]> {
  const results: Business[] = [];
  const perPage = Math.min(max, 20);
  const pages = Math.ceil(max / perPage);

  for (let page = 1; page <= pages && results.length < max; page++) {
    if (page > 1) await delay(1200, 3000);

    const url = new URL("https://www.pagesjaunes.fr/pagesblanches/recherche");
    url.searchParams.set("quoiqui", query);
    url.searchParams.set("ou", location);
    url.searchParams.set("univers", "PB");
    url.searchParams.set("nbElem", String(perPage));
    if (page > 1) url.searchParams.set("page", String(page));

    logger.info("[B2CScraper] Pages Blanches", { page, url: url.toString() });
    const html = await fetchHtml(url.toString());
    if (!html) break;

    const $ = cheerio.load(html);
    const articles = $("article.bi-profile, li.bi-profile, div[class*='bi-profile']");
    if (articles.length === 0) break;

    articles.each((_, el) => {
      if (results.length >= max) return false as any;
      const $el = $(el);
      const name = $el.find(".bi-identity-name, [data-cy='bi-identity-name']").first().text().trim()
        || $el.find("h3, h2").first().text().trim();
      if (!name || name.length < 2) return;

      const phone = (
        $el.find("[data-cy='phone-link']").attr("href")?.replace("tel:", "") ||
        $el.find("a[href^='tel:']").attr("href")?.replace("tel:", "")
      )?.replace(/\s/g, "").trim();

      const addressRaw = $el.find(".bi-address, [data-cy='address']").first().text().trim().replace(/\s+/g, " ");
      const cpMatch = addressRaw.match(/(\d{5})\s+(.+)$/);

      results.push({
        _source: "b2c" as any,
        _externalId: `pb-${Buffer.from(`${name}-${phone || location}`).toString("base64").slice(0, 12)}`,
        name,
        address: cpMatch ? addressRaw.replace(cpMatch[0], "").trim() : (addressRaw || "—"),
        city:  cpMatch?.[2]?.trim() || location,
        postalCode: cpMatch?.[1],
        country: "France",
        phone: phone || undefined,
        category: "Particulier",
        isIndividual: true,
        description: `Particulier extrait depuis Pages Blanches — ${location}`,
      });
    });

    if (articles.length < perPage) break;
  }
  return results;
}

// ── Source 2 : 118712.fr ─────────────────────────────────────────────────────

async function scrape118712(query: string, location: string, max: number): Promise<Business[]> {
  const results: Business[] = [];

  const url = new URL("https://www.118712.fr/recherche/particuliers");
  url.searchParams.set("q", query);
  url.searchParams.set("ville", location);

  logger.info("[B2CScraper] 118712", { url: url.toString() });
  const html = await fetchHtml(url.toString());
  if (!html) return [];

  const $ = cheerio.load(html);
  const cards = $("div.person-card, article.result-item, li.annuaire-result, div[class*='person']");

  cards.each((_, el) => {
    if (results.length >= max) return false as any;
    const $el = $(el);
    const name = ($el.find(".person-name, .name, h3").first().text().trim() || $el.find("[class*='name']").first().text().trim());
    if (!name || name.length < 2) return;

    const phone = ($el.find("a[href^='tel:']").attr("href")?.replace("tel:", "") || $el.find(".phone, .tel").first().text().trim())?.replace(/\s/g, "").trim();
    const addressRaw = $el.find(".address, .location").first().text().trim().replace(/\s+/g, " ");
    const cpMatch = addressRaw.match(/(\d{5})\s+(.+)$/);

    results.push({
      _source: "b2c" as any,
      _externalId: `118-${Buffer.from(`${name}-${phone || location}`).toString("base64").slice(0, 12)}`,
      name,
      address: cpMatch ? addressRaw.replace(cpMatch[0], "").trim() : (addressRaw || "—"),
      city: cpMatch?.[2]?.trim() || location,
      postalCode: cpMatch?.[1],
      country: "France",
      phone: phone || undefined,
      category: "Particulier",
      isIndividual: true,
      description: `Particulier extrait depuis 118712 — ${location}`,
    });
  });

  return results;
}

// ── Source 3 : L'Annuaire.com ─────────────────────────────────────────────────

async function scrapeLAnnuaire(query: string, location: string, max: number): Promise<Business[]> {
  const results: Business[] = [];

  const url = new URL("https://www.lannuaire.com/recherche/");
  url.searchParams.set("nom", query);
  url.searchParams.set("ville", location);
  url.searchParams.set("type", "particulier");
  url.searchParams.set("nb", String(Math.min(max, 25)));

  logger.info("[B2CScraper] L'Annuaire.com", { url: url.toString() });
  const html = await fetchHtml(url.toString());
  if (!html) return [];

  const $ = cheerio.load(html);
  const items = $("div.result-item, li.annuaire-item, div[class*='annuaire'], article[class*='result']");

  items.each((_, el) => {
    if (results.length >= max) return false as any;
    const $el = $(el);
    const name = $el.find("a.nom, .name, h3").first().text().trim() || $el.find("[class*='nom']").first().text().trim();
    if (!name || name.length < 2) return;

    const phone = ($el.find("a[href^='tel:']").attr("href")?.replace("tel:", "") || $el.find(".tel, span.telephone").first().text().trim())?.replace(/\s/g, "").trim();
    const addressRaw = $el.find("address, .adresse").first().text().trim().replace(/\s+/g, " ");
    const cpMatch = addressRaw.match(/(\d{5})\s+(.+)$/);

    results.push({
      _source: "b2c" as any,
      _externalId: `lan-${Buffer.from(`${name}-${phone || location}`).toString("base64").slice(0, 12)}`,
      name,
      address: cpMatch ? addressRaw.replace(cpMatch[0], "").trim() : (addressRaw || "—"),
      city: cpMatch?.[2]?.trim() || location,
      postalCode: cpMatch?.[1],
      country: "France",
      phone: phone || undefined,
      category: "Particulier",
      isIndividual: true,
      description: `Particulier extrait depuis L'Annuaire — ${location}`,
    });
  });

  return results;
}

// ── Déduplication ─────────────────────────────────────────────────────────────

function dedup(leads: Business[]): Business[] {
  const seen = new Set<string>();
  return leads.filter(l => {
    const key = (l as any).phone?.replace(/\D/g, "") || `${l.name.toLowerCase().replace(/\s+/g, "")}-${l.city.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Point d'entrée — rétrocompatible avec l'ancienne signature ────────────────

export async function runB2CScraper(
  params: B2CSearchParams | string,
  locationArg?: string,
  maxResultsArg?: number
): Promise<Business[]> {
  let query: string, location: string, maxResults: number;

  if (typeof params === "string") {
    query = params;
    location = locationArg || "France";
    maxResults = maxResultsArg || 20;
  } else {
    query = params.query;
    location = params.location;
    maxResults = params.maxResults;
  }

  logger.info("[B2CScraper] Démarrage", { query, location, maxResults });

  const all: Business[] = [];

  // Source 1 — Pages Blanches
  try {
    const r = await scrapePagesBlanches(query, location, maxResults);
    all.push(...r);
    logger.info(`[B2CScraper] Pages Blanches → ${r.length}`);
  } catch (err) { logger.warn("[B2CScraper] Pages Blanches échoué", { err }); }

  // Source 2 — 118712 si insuffisant
  if (all.length < maxResults) {
    await delay(800, 2000);
    try {
      const r = await scrape118712(query, location, maxResults - all.length);
      all.push(...r);
      logger.info(`[B2CScraper] 118712 → ${r.length}`);
    } catch (err) { logger.warn("[B2CScraper] 118712 échoué", { err }); }
  }

  // Source 3 — L'Annuaire si encore insuffisant
  if (all.length < maxResults) {
    await delay(800, 2000);
    try {
      const r = await scrapeLAnnuaire(query, location, maxResults - all.length);
      all.push(...r);
      logger.info(`[B2CScraper] L'Annuaire → ${r.length}`);
    } catch (err) { logger.warn("[B2CScraper] L'Annuaire échoué", { err }); }
  }

  const final = dedup(all).slice(0, maxResults);
  logger.info("[B2CScraper] Terminé", { total: all.length, deduped: final.length });
  return final;
}

export { scrapePagesBlanches, scrape118712, scrapeLAnnuaire };
