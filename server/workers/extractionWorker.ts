/**
 * extractionWorker.ts — WORKER BULLMQ POUR LES EXTRACTIONS
 * ─────────────────────────────────────────────────────────────────────────────
 * Traite les jobs d'extraction en arrière-plan
 * Support complet B2B et B2C avec gestion des erreurs et retry
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Worker, Queue } from "bullmq";
import Redis from "ioredis";
import { logger } from "../infrastructure/logger";
import { executeExtraction } from "../services/leadExtractionServiceV2";
import type { SearchParams } from "../services/leadExtractionServiceV2";

// ── Configuration Redis ──────────────────────────────────────────────────────
const redisConnection = {
  host: process.env.REDIS_HOST || "localhost",
  port: parseInt(process.env.REDIS_PORT || "6379"),
  maxRetriesPerRequest: null,
};

// ── Worker ──────────────────────────────────────────────────────────────────

export async function startExtractionWorker() {
  const worker = new Worker(
    "lead-extraction",
    async (job) => {
      logger.info("[ExtractionWorker] Processing job", { jobId: job.id, data: job.data });

      try {
        const { extractionId, ...params } = job.data as {
          extractionId: number;
        } & SearchParams;

        // Exécuter l'extraction
        const result = await executeExtraction(extractionId, params);

        // Mettre à jour la progression
        await job.updateProgress(100);

        logger.info("[ExtractionWorker] Job completed", {
          jobId: job.id,
          extractionId,
          count: result.count,
        });

        return result;
      } catch (err) {
        logger.error("[ExtractionWorker] Job failed", {
          jobId: job.id,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
    {
      connection: redisConnection,
      concurrency: 3, // Traiter 3 jobs en parallèle
    }
  );

  // Event listeners
  worker.on("completed", (job) => {
    logger.info("[ExtractionWorker] Job completed", { jobId: job.id });
  });

  worker.on("failed", (job, err) => {
    logger.error("[ExtractionWorker] Job failed", {
      jobId: job?.id,
      error: err.message,
    });
  });

  worker.on("error", (err) => {
    logger.error("[ExtractionWorker] Worker error", { error: err.message });
  });

  logger.info("[ExtractionWorker] Started");
  return worker;
}

// ── Fonction d'initialisation ────────────────────────────────────────────────

let workerInstance: Worker | null = null;

export async function initializeExtractionWorker() {
  if (workerInstance) {
    logger.warn("[ExtractionWorker] Worker already initialized");
    return workerInstance;
  }

  workerInstance = await startExtractionWorker();
  return workerInstance;
}

export async function stopExtractionWorker() {
  if (workerInstance) {
    await workerInstance.close();
    workerInstance = null;
    logger.info("[ExtractionWorker] Stopped");
  }
}

export function getExtractionWorker() {
  return workerInstance;
}
