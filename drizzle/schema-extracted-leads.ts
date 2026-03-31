/**
 * SCHEMA — Extracted Leads
 * Table extracted_leads : stockage des leads individuels extraits
 * Permet la pagination côté serveur et la gestion de volumes massifs (10 000+)
 */

import { pgTable, integer, varchar, text, timestamp, json, index, decimal, boolean } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { tenants } from "./schema";
import { leadExtractions } from "./schema-lead-extraction";

// ============================================
// EXTRACTED_LEADS TABLE
// ============================================
export const extractedLeads = pgTable(
  "extracted_leads",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    extractionId: integer("extraction_id")
      .notNull()
      .references(() => leadExtractions.id, { onDelete: "cascade" }),
    // Identifiant externe unique (ex: osm-12345, google-abc, b2c-xyz)
    externalId: varchar("external_id", { length: 255 }).notNull(),
    // Source du lead
    source: varchar("source", { length: 50 }).notNull(), // 'osm' | 'google' | 'pagesjaunes' | 'servicall' | 'b2c'
    // Données du lead
    name: varchar("name", { length: 255 }).notNull(),
    address: text("address"),
    city: varchar("city", { length: 255 }),
    postalCode: varchar("postal_code", { length: 20 }),
    country: varchar("country", { length: 100 }).default("France"),
    phone: varchar("phone", { length: 50 }),
    email: varchar("email", { length: 255 }),
    website: varchar("website", { length: 500 }),
    category: varchar("category", { length: 255 }),
    description: text("description"),
    // Métadonnées
    isIndividual: boolean("is_individual").default(false), // true pour B2C
    rating: decimal("rating", { precision: 3, scale: 2 }),
    reviewCount: integer("review_count"),
    // Métadonnées additionnelles (filtres B2C, etc.)
    metadata: json("metadata"),
    // Statut d'import
    importedAt: timestamp("imported_at"),
    importedAsProspectId: integer("imported_as_prospect_id"),
    // Timestamps
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    tenantIdIdx: index("extracted_leads_tenant_id_idx").on(table.tenantId),
    extractionIdIdx: index("extracted_leads_extraction_id_idx").on(table.extractionId),
    externalIdIdx: index("extracted_leads_external_id_idx").on(table.externalId),
    sourceIdx: index("extracted_leads_source_idx").on(table.source),
    createdAtIdx: index("extracted_leads_created_at_idx").on(table.createdAt),
    // Index composite pour les recherches paginées
    tenantExtractionIdx: index("extracted_leads_tenant_extraction_idx").on(table.tenantId, table.extractionId),
    // Index pour les recherches par statut d'import
    importedIdx: index("extracted_leads_imported_idx").on(table.importedAt),
  })
);

export type ExtractedLead = typeof extractedLeads.$inferSelect;
export type InsertExtractedLead = typeof extractedLeads.$inferInsert;

// ── Relations ─────────────────────────────────────────────────────────────
export const extractedLeadsRelations = relations(extractedLeads, ({ one }) => ({
  tenant: one(tenants, {
    fields: [extractedLeads.tenantId],
    references: [tenants.id],
  }),
  extraction: one(leadExtractions, {
    fields: [extractedLeads.extractionId],
    references: [leadExtractions.id],
  }),
}));
