/**
 * SCHEMA — Extraction Jobs
 * Table extraction_jobs : suivi des jobs BullMQ pour les extractions en masse
 * Permet le monitoring et la reprise en cas d'erreur
 */

import { pgTable, integer, varchar, text, timestamp, json, index, pgEnum } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { tenants } from "./schema";
import { leadExtractions } from "./schema-lead-extraction";

// ============================================
// ENUMS
// ============================================
export const extractionJobStatusEnum = pgEnum("extraction_job_status", [
  "pending",      // En attente de traitement
  "processing",   // En cours de traitement
  "completed",    // Complété avec succès
  "failed",       // Échec
  "paused",       // En pause
]);

export const extractionJobTypeEnum = pgEnum("extraction_job_type", [
  "geographic_split",  // Découpage géographique (B2B)
  "b2c_scraper",       // Scraping B2C
  "import_batch",      // Import en batch
]);

// ============================================
// EXTRACTION_JOBS TABLE
// ============================================
export const extractionJobs = pgTable(
  "extraction_jobs",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    extractionId: integer("extraction_id")
      .notNull()
      .references(() => leadExtractions.id, { onDelete: "cascade" }),
    // Identifiant du job BullMQ
    bullJobId: varchar("bull_job_id", { length: 255 }).unique(),
    // Type de job
    jobType: extractionJobTypeEnum("job_type").notNull(),
    // Statut
    status: extractionJobStatusEnum("status").notNull().default("pending"),
    // Paramètres du job
    params: json("params").notNull(), // { query, location, radius, provider, ... }
    // Résultats
    resultsCount: integer("results_count").default(0),
    processedCount: integer("processed_count").default(0),
    // Pagination pour les jobs volumineux
    pageNumber: integer("page_number").default(1),
    pageSize: integer("page_size").default(100),
    totalPages: integer("total_pages"),
    // Erreurs
    errorMessage: text("error_message"),
    errorCount: integer("error_count").default(0),
    // Métadonnées
    metadata: json("metadata"),
    // Timestamps
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    tenantIdIdx: index("extraction_jobs_tenant_id_idx").on(table.tenantId),
    extractionIdIdx: index("extraction_jobs_extraction_id_idx").on(table.extractionId),
    statusIdx: index("extraction_jobs_status_idx").on(table.status),
    bullJobIdIdx: index("extraction_jobs_bull_job_id_idx").on(table.bullJobId),
    createdAtIdx: index("extraction_jobs_created_at_idx").on(table.createdAt),
    // Index composite pour les recherches
    tenantStatusIdx: index("extraction_jobs_tenant_status_idx").on(table.tenantId, table.status),
  })
);

export type ExtractionJob = typeof extractionJobs.$inferSelect;
export type InsertExtractionJob = typeof extractionJobs.$inferInsert;

// ── Relations ─────────────────────────────────────────────────────────────
export const extractionJobsRelations = relations(extractionJobs, ({ one }) => ({
  tenant: one(tenants, {
    fields: [extractionJobs.tenantId],
    references: [tenants.id],
  }),
  extraction: one(leadExtractions, {
    fields: [extractionJobs.extractionId],
    references: [leadExtractions.id],
  }),
}));
