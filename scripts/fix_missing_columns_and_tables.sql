-- Script de correction finale pour ServiceCall - Production
-- Ajout des colonnes manquantes à la table users identifiées lors des tests CNC
ALTER TABLE users ADD COLUMN IF NOT EXISTS callback_phone VARCHAR(20);
ALTER TABLE users ADD COLUMN IF NOT EXISTS callback_notify_mode VARCHAR(20) DEFAULT 'none';
ALTER TABLE users ADD COLUMN IF NOT EXISTS callback_enabled BOOLEAN DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_available_for_transfer BOOLEAN DEFAULT false;

-- Vérification et création des tables critiques pour les extracteurs si absentes
CREATE TABLE IF NOT EXISTS lead_extractions (
    id SERIAL PRIMARY KEY,
    tenant_id INTEGER REFERENCES tenants(id),
    search_query TEXT,
    location TEXT,
    source VARCHAR(50),
    status VARCHAR(20) DEFAULT 'pending',
    results_count INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS extracted_leads (
    id SERIAL PRIMARY KEY,
    extraction_id INTEGER REFERENCES lead_extractions(id),
    name TEXT,
    phone VARCHAR(50),
    email TEXT,
    address TEXT,
    website TEXT,
    category TEXT,
    data JSONB,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Index pour optimiser les recherches de leads
CREATE INDEX IF NOT EXISTS idx_lead_extractions_tenant ON lead_extractions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_extracted_leads_extraction ON extracted_leads(extraction_id);
