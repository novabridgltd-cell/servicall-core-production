-- Migration: Ajout tables extracted_leads et extraction_jobs
-- Support de l'extraction en masse avec pagination côté serveur

-- Table extracted_leads : stockage individuel des leads extraits
CREATE TABLE IF NOT EXISTS "extracted_leads" (
    "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
    "extraction_id" integer NOT NULL REFERENCES "lead_extractions"("id") ON DELETE CASCADE,
    "external_id" varchar(255) NOT NULL,
    "source" varchar(50) NOT NULL,
    "name" varchar(255) NOT NULL,
    "address" text,
    "city" varchar(255),
    "postal_code" varchar(20),
    "country" varchar(100) DEFAULT 'France',
    "phone" varchar(50),
    "email" varchar(255),
    "website" varchar(500),
    "category" varchar(255),
    "description" text,
    "is_individual" boolean DEFAULT false,
    "rating" numeric(3,2),
    "review_count" integer,
    "metadata" json,
    "imported_at" timestamp,
    "imported_as_prospect_id" integer,
    "created_at" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- Indexes pour extracted_leads
CREATE INDEX IF NOT EXISTS "extracted_leads_tenant_id_idx" ON "extracted_leads"("tenant_id");
CREATE INDEX IF NOT EXISTS "extracted_leads_extraction_id_idx" ON "extracted_leads"("extraction_id");
CREATE INDEX IF NOT EXISTS "extracted_leads_external_id_idx" ON "extracted_leads"("external_id");
CREATE INDEX IF NOT EXISTS "extracted_leads_source_idx" ON "extracted_leads"("source");
CREATE INDEX IF NOT EXISTS "extracted_leads_created_at_idx" ON "extracted_leads"("created_at");
CREATE INDEX IF NOT EXISTS "extracted_leads_tenant_extraction_idx" ON "extracted_leads"("tenant_id", "extraction_id");
CREATE INDEX IF NOT EXISTS "extracted_leads_imported_idx" ON "extracted_leads"("imported_at");

-- Enum pour les statuts de jobs
CREATE TYPE extraction_job_status AS ENUM (
    'pending',
    'processing',
    'completed',
    'failed',
    'paused'
);

-- Enum pour les types de jobs
CREATE TYPE extraction_job_type AS ENUM (
    'geographic_split',
    'b2c_scraper',
    'import_batch'
);

-- Table extraction_jobs : suivi des jobs BullMQ
CREATE TABLE IF NOT EXISTS "extraction_jobs" (
    "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    "tenant_id" integer NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
    "extraction_id" integer NOT NULL REFERENCES "lead_extractions"("id") ON DELETE CASCADE,
    "bull_job_id" varchar(255) UNIQUE,
    "job_type" extraction_job_type NOT NULL,
    "status" extraction_job_status NOT NULL DEFAULT 'pending',
    "params" json NOT NULL,
    "results_count" integer DEFAULT 0,
    "processed_count" integer DEFAULT 0,
    "page_number" integer DEFAULT 1,
    "page_size" integer DEFAULT 100,
    "total_pages" integer,
    "error_message" text,
    "error_count" integer DEFAULT 0,
    "metadata" json,
    "started_at" timestamp,
    "completed_at" timestamp,
    "created_at" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updated_at" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- Indexes pour extraction_jobs
CREATE INDEX IF NOT EXISTS "extraction_jobs_tenant_id_idx" ON "extraction_jobs"("tenant_id");
CREATE INDEX IF NOT EXISTS "extraction_jobs_extraction_id_idx" ON "extraction_jobs"("extraction_id");
CREATE INDEX IF NOT EXISTS "extraction_jobs_status_idx" ON "extraction_jobs"("status");
CREATE INDEX IF NOT EXISTS "extraction_jobs_bull_job_id_idx" ON "extraction_jobs"("bull_job_id");
CREATE INDEX IF NOT EXISTS "extraction_jobs_created_at_idx" ON "extraction_jobs"("created_at");
CREATE INDEX IF NOT EXISTS "extraction_jobs_tenant_status_idx" ON "extraction_jobs"("tenant_id", "status");
