import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { Request, Response, NextFunction } from "express";
import { createServer } from "http";
import { randomBytes } from "crypto";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers";
import { createContext } from "./_core/context";
import { serveStatic, setupVite } from "./_core/vite";
import { logger } from "./infrastructure/logger";
import { dbManager } from "./services/dbManager";
import { initializeDatabaseOrExit } from "./services/dbInitializationService";
import { validateEnv as validateEnvSchema } from "./config/envSchema";
import { setupGlobalErrorHandlers, expressErrorHandler, notFoundHandler } from "./middleware/errorHandler";
import { ENV } from "./_core/env";
import WebSocket, { WebSocketServer } from "ws";
import { jwtVerify } from "jose";
import { RealtimeVoicePipeline } from "./services/realtimeVoicePipeline";
import { StripeWorker } from "./services/stripeWorker";
import { storageService } from "./services/storage";
import { loginLimiter, registerLimiter, apiLimiter } from "./middleware/rateLimit";
import { registerCRMClient } from "./infrastructure/websocketBroadcast";
import { startCallbackWorker } from "./workers/callbackWorker";

// ✅ FIX CRITIQUE — Token store pour le câblage WebSocket IA ←→ Twilio
// Twilio ne peut pas envoyer de cookies de session JWT. On utilise un token
// éphémère (TTL 5 min) généré à chaque appel entrant IA, passé en query-param
// dans l'URL du <Stream> TwiML, et validé ici lors de l'upgrade WebSocket.
export interface VoiceStreamToken {
  tenantId: number;
  callSid: string;
  callId: number;
  expiresAt: number; // ms timestamp
  // ✅ FIX — agentId transmis pour activer le coaching temps réel en mode BOTH
  agentId?: number;
  agentMode?: "AI" | "HUMAN" | "BOTH";
}
export const voiceStreamTokens = new Map<string, VoiceStreamToken>();

async function startServer() {
  // 1. Initialisation de l'infrastructure
  setupGlobalErrorHandlers();
  validateEnvSchema();

  logger.info("[Server] Initialisation de la base de données...");
  try {
    await dbManager.initialize();
    if (ENV.dbEnabled) {
      await initializeDatabaseOrExit().catch((_err) =>
        logger.warn("[Server] ⚠️ Échec initializeDatabaseOrExit, poursuite du boot...")
      );
    }
    logger.info("[Server] ✅ Base de données initialisée");
  } catch (error: unknown) {
    logger.error("[Server] ❌ Erreur DB : " + (error instanceof Error ? error.message : String(error)));
    if (ENV.isProduction) process.exit(1);
  }

  logger.info("[Server] Connexion à Redis...");
  try {
    const { connectRedis } = await import("./infrastructure/redis/redis.client");
    await connectRedis();
    logger.info("[Server] ✅ Redis connecté");
  } catch (e) {
    logger.warn("[Server] ⚠️ Redis non disponible — fonctionnement dégradé", { error: e });
  }

  logger.info("[Server] Initialisation du stockage...");
  try {
    await storageService.init();
    logger.info("[Server] ✅ Stockage initialisé");
  } catch (e) {
    logger.warn("[Server] ⚠️ Stockage non initialisé", { error: e });
  }

  try {
    StripeWorker.start();
    logger.info("[Server] ✅ Stripe Worker démarré");
  } catch (e) {
    logger.warn("[Server] ⚠️ Stripe Worker non démarré", { error: e });
  }

  try {
    const { startAllWorkers } = await import("./workers");
    await Promise.resolve(startAllWorkers());
    logger.info("[Server] ✅ Workers BullMQ démarrés");
  } catch (e) {
    logger.warn("[Server] ⚠️ Workers non démarrés", { error: e });
  }

  // 2. Configuration Express
  const app = express();
  const server = createServer(app);

  app.set("trust proxy", 1);
  
  // Sécurité & Middlewares
  app.use(helmet({
    contentSecurityPolicy: false, // Désactivé pour compatibilité proxy
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
  }));
  
  app.use(cors({
    origin: true,
    credentials: true,
  }));
  
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Rate Limiting
  app.use("/api/trpc/auth.login", loginLimiter);
  app.use("/api/trpc/auth.register", registerLimiter);
  app.use("/api/trpc", apiLimiter);

  // ── Routes API utilitaires ───────────────────────────────────────────────────
  // CSRF Token : retourne csrfEnabled:false car la protection est gérée via SameSite cookies
  app.get('/api/csrf-token', (_req: Request, res: Response) => {
    res.json({ csrfEnabled: false, csrfToken: null });
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '3.0.0' });
  });

  app.get('/healthz', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // ── Routes Twilio Webhooks (Express — hors tRPC) ──────────────────────────
  const twilioApiRouter = await import("./api/twilio").then(m => m.default);
  app.use("/api/twilio", twilioApiRouter);

  const agentSwitchApiRouter = await import("./api/agentSwitch").then(m => m.default);
  app.use("/api/agent-switch", agentSwitchApiRouter);

  const whatsappApiRouter = await import("./api/whatsapp").then(m => m.default);
  app.use("/api/whatsapp", whatsappApiRouter);

  // ── Routes Rappels (Express) ──────────────────────────────────────────────
  const callbacksApiRouter = await import("./routers/callbackRouter").then(m => m.default);
  app.use("/api/callbacks", callbacksApiRouter);

  // tRPC
  app.use(
    '/api/trpc',
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  // Frontend & Static
  const { existsSync } = await import("fs");
  const { resolve: resolvePath } = await import("path");
  const distExists = existsSync(resolvePath(process.cwd(), "dist", "public", "index.html"));
  if (ENV.nodeEnv === "development" && !distExists) {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Error Handlers
  app.use(notFoundHandler);
  app.use(expressErrorHandler);

  // 3. WebSocket Voice Pipeline
  const wss = new WebSocketServer({ server, path: "/voice-stream" });
  const activeSessions = new Map<string, RealtimeVoicePipeline>();

  wss.on("connection", async (ws: WebSocket, req) => {
    let callId: string | null = null;
    let pipeline: RealtimeVoicePipeline | null = null;
    let authenticatedTenantId: number | null = null;
    let authenticatedCallId: number = 0;
    let authenticatedCallSid: string | null = null;
    // ✅ FIX — Variables pour mode BOTH (copilot IA) et coaching temps réel
    let authenticatedAgentId: number | undefined = undefined;
    let authenticatedAgentMode: "AI" | "HUMAN" | "BOTH" = "AI";

    try {
      const url = new URL(req.url ?? "", "http://localhost");

      // ✅ FIX — Double mécanisme d'authentification :
      //
      // (A) Token éphémère query-param : utilisé par Twilio lors d'un appel entrant IA.
      //     Twilio ne peut pas envoyer des cookies — on utilise le token court-durée
      //     généré dans handleIncomingCall() et stocké dans voiceStreamTokens.
      //
      // (B) Cookie JWT session : utilisé par le frontend (softphone, dashboard).
      //     Comportement historique préservé.

      const streamToken = url.searchParams.get("token");

      if (streamToken) {
        // Chemin (A) : appel entrant Twilio IA
        const tokenData = voiceStreamTokens.get(streamToken);
        if (!tokenData) {
          throw new Error("Voice stream token invalide ou expiré");
        }
        if (Date.now() > tokenData.expiresAt) {
          voiceStreamTokens.delete(streamToken);
          throw new Error("Voice stream token expiré");
        }
        // Consommer le token immédiatement (usage unique)
        voiceStreamTokens.delete(streamToken);

        authenticatedTenantId = tokenData.tenantId;
        authenticatedCallId = tokenData.callId;
        authenticatedCallSid = tokenData.callSid;
        authenticatedAgentId = tokenData.agentId;
        authenticatedAgentMode = tokenData.agentMode ?? "AI";
        logger.info("[WebSocket] Connexion IA authentifiée via token éphémère", {
          tenantId: authenticatedTenantId,
          callSid: authenticatedCallSid,
          agentMode: authenticatedAgentMode,
        });
      } else {
        // Chemin (B) : connexion frontend via cookie JWT
        const cookieHeader = req.headers.cookie || "";
        const match = cookieHeader.match(/servicall_session=([^;]+)/);
        const token = match?.[1];
        if (!token) throw new Error("No session token");
        const secret = new TextEncoder().encode(process.env["JWT_SECRET"] || "");
        const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
        authenticatedTenantId = typeof payload.tenantId === "number" ? payload.tenantId : null;
        if (!authenticatedTenantId) throw new Error("No tenantId in token");
      }
    } catch (err) {
      logger.warn("[WebSocket] Rejected unauthenticated connection", { err });
      ws.close(4401, "Unauthorized");
      return;
    }

    ws.on("message", async (message: any) => {
      try {
        const data = JSON.parse(message);
        if (data.event === "start") {
          callId = authenticatedCallSid ?? data.start?.callSid;
          const resolvedCallId = authenticatedCallId || parseInt(callId ?? "0", 10);

          // ✅ FIX — En mode BOTH, agentId est transmis pour activer RealtimeAgentCoachingService
          // Le pipeline en mode "copilot" n'émet pas de TTS (l'humain parle),
          // il analyse l'audio et envoie des suggestions à l'agent via WS.
          pipeline = new RealtimeVoicePipeline(ws, {
            callId: resolvedCallId,
            streamSid: data.start?.streamSid,
            callSid: callId!,
            tenantId: authenticatedTenantId!,
            // ✅ Données prospect transmises pour le SmartTransferService
            prospectPhone: (voiceStreamTokens.get(data.start?.customParameters?.token ?? "") as any)?.prospectPhone,
            prospectName: (voiceStreamTokens.get(data.start?.customParameters?.token ?? "") as any)?.prospectName,
            prospectId: (voiceStreamTokens.get(data.start?.customParameters?.token ?? "") as any)?.prospectId,
            systemPrompt: authenticatedAgentMode === "BOTH"
              ? "Tu es un copilote IA. Analyse la conversation et suggère des actions à l'agent humain."
              : undefined, // ✅ undefined → loadSystemPromptForTenant() dans start()
            // agentId non-undefined → RealtimeAgentCoachingService s'initialise automatiquement
            agentId: authenticatedAgentId,
          });

          // ✅ NOUVEAU — Écouter l'événement de transfert émis par VoicePipelineService
          (pipeline as any).on?.("transfer_required", async (transferData: any) => {
            const { decision, trigger } = transferData;
            try {
              const webhookBase = (process.env["WEBHOOK_URL"] || "https://api.servicall.local").replace(/\/$/, "");

              if (decision.action === "transfer_human") {
                // Envoyer un <Redirect> TwiML à Twilio pour transférer l'appel
                const transferUrl = `${webhookBase}/api/twilio/do-transfer?` +
                  `agentPhone=${encodeURIComponent(decision.agentPhone)}` +
                  `&prospectName=${encodeURIComponent(transferData.summary?.slice(0, 50) ?? "")}` +
                  `&callSid=${encodeURIComponent(callId ?? "")}`;

                ws.send(JSON.stringify({
                  event: "redirect",
                  url: transferUrl,
                  streamSid: data.start?.streamSid,
                }));

                logger.info("[WS] Transfer redirect sent to Twilio", {
                  callId,
                  agentPhone: decision.agentPhone,
                });
              } else if (decision.action === "schedule_callback") {
                logger.info("[WS] Callback scheduled, ending call gracefully", {
                  callId,
                  callbackId: decision.callbackId,
                });
                // Laisser le pipeline prononcer le message de confirmation puis raccrocher
                setTimeout(() => {
                  ws.send(JSON.stringify({ event: "hangup", streamSid: data.start?.streamSid }));
                  cleanupSession(callId);
                }, 8000);
              }
            } catch (err) {
              logger.error("[WS] Error handling transfer_required", { err });
            }
          });

          activeSessions.set(callId!, pipeline);
          await pipeline.start();
        } else if (data.event === "stop") {
          cleanupSession(callId);
        }
      } catch (error: unknown) {
        logger.error("[WebSocket] Error processing message", { error });
      }
    });

    ws.on("close", () => cleanupSession(callId));
    ws.on("error", () => cleanupSession(callId));

    function cleanupSession(id: string | null) {
      if (id && activeSessions.has(id)) {
        const p = activeSessions.get(id);
        (p as any)?.stop().catch((e: any) => logger.error("Error stopping pipeline", e));
        activeSessions.delete(id);
      }
      if ((globalThis as any).gc) (globalThis as any).gc();
    }
  });

  // 4. WebSocket CRM Events — Notifications temps réel vers les agents (dashboard)
  const crmWss = new WebSocketServer({ server, path: "/crm-events" });

  crmWss.on("connection", async (ws: WebSocket, req) => {
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      const token = url.searchParams.get("token");
      if (!token) { ws.close(4001, "Missing token"); return; }

      if (!ENV.jwtSecret) { ws.close(4003, "Server misconfiguration"); logger.error("[CRM WS] JWT_SECRET not configured"); return; }
      const secret = new TextEncoder().encode(ENV.jwtSecret);
      const { payload } = await jwtVerify(token, secret);
      const tenantId = payload["tenantId"] as number;
      if (!tenantId) { ws.close(4002, "Invalid token"); return; }

      registerCRMClient(tenantId, ws);
      ws.send(JSON.stringify({ type: "CONNECTED", data: { tenantId } }));
      logger.info("[CRM WS] Agent connected to CRM events", { tenantId });
    } catch (err) {
      logger.warn("[CRM WS] Auth failed", { err });
      ws.close(4001, "Unauthorized");
    }
  });

  // 5. Démarrage
  const port = parseInt(String(process.env["PORT"] ?? 5000), 10);
  server.listen(port, () => {
    logger.info(`[Server] ✅ Sécurisé et démarré sur le port ${port}`);
    startCallbackWorker();
    logger.info("[Server] ✅ Callback worker démarré");
  });

  process.on("SIGTERM", () => {
    logger.info("[Server] SIGTERM reçu, arrêt gracieux...");
    server.close(() => process.exit(0));
  });
}

startServer().catch((error) => {
  logger.error("❌ ERREUR FATALE", error);
  process.exit(1);
});
