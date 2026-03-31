/**
 * Tenant Service - Gestion sécurisée du tenantId
 */

import { SignJWT, jwtVerify } from "jose";
import type { Request, Response } from "express";
import { logger } from "../infrastructure/logger";
import * as db from "../db";

const TENANT_COOKIE_NAME = "servicall_tenant";
const TENANT_JWT_SECRET = process.env['TENANT_JWT_SECRET'] || process.env['ENCRYPTION_KEY'];
const TENANT_COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

if (!TENANT_JWT_SECRET && process.env['NODE_ENV'] === "production") {
  logger.error("[TenantService] CRITICAL: TENANT_JWT_SECRET is not configured");
  process.exit(1);
}

export interface TenantPayload {
  tenantId: number;
  userId: number;
  role: "owner" | "admin" | "manager" | "agent" | "viewer";
  issuedAt: number;
}

export async function createTenantToken(
  tenantId: number,
  userId: number,
  role: TenantPayload["role"]
): Promise<string> {
  // ✅ FIX C2 — refuser de signer avec "dev-secret" en production ; lever une erreur explicite
  if (!TENANT_JWT_SECRET) {
    throw new Error("[TenantService] TENANT_JWT_SECRET is not configured — cannot issue tenant token");
  }
  const secretKey = new TextEncoder().encode(TENANT_JWT_SECRET);
  const issuedAt = Date.now();
  
  return await new SignJWT({ tenantId, userId, role, issuedAt })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setExpirationTime("30d")
    .setIssuedAt(Math.floor(issuedAt / 1000))
    .sign(secretKey);
}

export async function verifyTenantToken(token: string): Promise<TenantPayload | null> {
  try {
    // ✅ FIX C2 — même protection que createTenantToken : pas de fallback "dev-secret"
    if (!TENANT_JWT_SECRET) {
      logger.error("[TenantService] TENANT_JWT_SECRET is not configured — cannot verify tenant token");
      return null;
    }
    const secretKey = new TextEncoder().encode(TENANT_JWT_SECRET);
    const { payload } = await jwtVerify(token, secretKey, { algorithms: ["HS256"] });
    return payload as unknown as TenantPayload;
  } catch (error: any) {
    return null;
  }
}

export function setTenantCookie(res: Response, token: string): void {
  res.cookie(TENANT_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env['NODE_ENV'] === "production",
    sameSite: (process.env["NODE_ENV"] === "production" ? "none" : "lax") as "none" | "lax",
    maxAge: TENANT_COOKIE_MAX_AGE,
    path: "/",
  });
}

export function clearTenantCookie(res: Response): void {
  res.clearCookie(TENANT_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env['NODE_ENV'] === "production",
    sameSite: (process.env["NODE_ENV"] === "production" ? "none" : "lax") as "none" | "lax",
    path: "/",
  });
}

export function getTenantCookie(req: Request): string | null {
  return (req.cookies as Record<string, string>)?.[TENANT_COOKIE_NAME] || null;
}

/**
 * ✅ FIX CRITIQUE: extractTenantContext
 * 
 * AVANT (VULNÉRABLE):
 *   - Acceptait le cookie JWT signé ✅
 *   - Acceptait l'en-tête x-tenant-id non signé ❌ IDOR RISK
 *   - Créait un contexte synthétique avec userId: 0, role: "agent"
 *   - N'importe quel client pouvait envoyer x-tenant-id: 123
 * 
 * APRÈS (SÉCURISÉ):
 *   - Accepte UNIQUEMENT le cookie JWT signé ✅
 *   - Rejette l'en-tête x-tenant-id (non signé) ❌
 *   - Retourne null si pas de cookie valide
 *   - Force l'authentification avant accès tenant
 */
export async function extractTenantContext(req: Request): Promise<TenantPayload | null> {
  const token = getTenantCookie(req);
  if (token) {
    const payload = await verifyTenantToken(token);
    if (payload) return payload;
  }

  // ✅ FIX CRITIQUE: Suppression du fallback x-tenant-id non signé
  // Cela force le client à avoir un cookie JWT signé valide
  // Aucun fallback sur header non authentifié

  return null;
}

export async function switchTenant(userId: number, tenantId: number, res: Response): Promise<{ success: boolean; error?: string }> {
  // ✅ BLOC 1: DB_ENABLED guard supprimé
  const role = await db.getUserRoleInTenant(userId, tenantId);
  if (!role) return { success: false, error: "Accès refusé" };
  const token = await createTenantToken(tenantId, userId, role as "owner" | "admin" | "manager" | "agent" | "viewer");
  setTenantCookie(res, token);
  return { success: true };
}

export async function initializeDefaultTenant(userId: number, res: Response): Promise<{ tenantId: number; role: string | null } | null> {
  // ✅ BLOC 1: DB_ENABLED guard supprimé
  const tenants = await db.getUserTenants(userId);
  if (tenants.length === 0) return null;
  const defaultTenant = tenants[0];
  const token = await createTenantToken(defaultTenant!.id, userId, (defaultTenant!.role as TenantPayload["role"]) ?? "agent");
  setTenantCookie(res, token);
  return { tenantId: defaultTenant!.id, role: defaultTenant!.role };
}
