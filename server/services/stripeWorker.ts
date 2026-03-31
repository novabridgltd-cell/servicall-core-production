import { logger } from "../infrastructure/logger";
import * as db from "../db";
import Stripe from "stripe";

/**
 * WORKER DE TRAITEMENT DES WEBHOOKS STRIPE
 * Traite les événements en attente dans la table stripe_events
 */
export class StripeWorker {
  private static isProcessing = false;

  /**
   * Démarre la boucle de traitement
   */
  // ✅ FIX H2 — stocker le handle pour pouvoir arrêter le worker proprement
  private static intervalHandle: ReturnType<typeof setInterval> | null = null;

  static start(intervalMs: number = 5000) {
    if (this.intervalHandle) {
      logger.warn("[StripeWorker] Worker already running — skipping duplicate start");
      return;
    }
    logger.info("[StripeWorker] Starting worker loop", { intervalMs });
    this.intervalHandle = setInterval(() => this.processPendingEvents(), intervalMs);
  }

  static stop() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
      logger.info("[StripeWorker] Worker stopped");
    }
  }

  /**
   * Traite les événements en attente
   */
  static async processPendingEvents() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const pendingEvents = await db.getPendingStripeEvents();
      if (pendingEvents.length === 0) {
        this.isProcessing = false;
        return;
      }

      logger.info(`[StripeWorker] Processing ${pendingEvents.length} pending events`);

      for (const eventRecord of pendingEvents) {
        try {
          await this.handleEvent(eventRecord);
          await db.updateStripeEventStatus(eventRecord.id, true);
          logger.info(`[StripeWorker] Successfully processed event`, { 
            id: eventRecord.id, 
            stripeId: eventRecord.stripeEventId,
            type: eventRecord.type 
          });
        } catch (error: any) {
          logger.error(`[StripeWorker] Failed to process event`, { 
            id: eventRecord.id, 
            stripeId: eventRecord.stripeEventId,
            error: (error instanceof Error ? (error instanceof Error ? error.message : String(error)) : String(error)) 
          });
          await db.updateStripeEventStatus(eventRecord.id, false);
        }
      }
    } catch (error: any) {
      logger.error("[StripeWorker] Error in worker loop", { error: (error instanceof Error ? error.message : String(error)) });
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Logique métier par type d'événement
   */
  private static async handleEvent(record: any) {
    const event = record.payload as Stripe.Event;

    switch (event.type) {
      case "invoice.paid":
        await this.handleInvoicePaid(event.data.object as Stripe.Invoice);
        break;

      case "invoice.payment_failed":
        await this.handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
        break;

      case "customer.subscription.deleted":
        await this.handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;

      case "payment_intent.succeeded":
        // Logique optionnelle pour les payment intents
        break;

      default:
        logger.debug(`[StripeWorker] Unhandled event type: ${event.type}`);
    }
  }

  private static async handleInvoicePaid(stripeInvoice: Stripe.Invoice) {
    logger.info(`[StripeWorker] Handling invoice.paid: ${stripeInvoice.id}`);
    
    await db.updateInvoiceByStripeId(stripeInvoice.id, {
      status: "paid",
      paidAt: new Date(),
      pdfUrl: stripeInvoice.invoice_pdf,
    });

    // In Stripe API v2026+, subscription is accessed via parent.subscription_details
    const subscriptionId = (stripeInvoice as any).subscription;
    if (subscriptionId) {
      await db.updateSubscriptionByStripeId(subscriptionId as string, {
        status: "active",
        currentPeriodEnd: new Date(stripeInvoice.period_end * 1000),
      });
    }
  }

  private static async handleInvoicePaymentFailed(stripeInvoice: Stripe.Invoice) {
    logger.warn(`[StripeWorker] Handling invoice.payment_failed: ${stripeInvoice.id}`);
    await db.updateInvoiceByStripeId(stripeInvoice.id, {
      status: "failed",
    });
  }

  private static async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
    logger.info(`[StripeWorker] Handling customer.subscription.deleted: ${subscription.id}`);
    await db.updateSubscriptionByStripeId(subscription.id, {
      status: "expired",
    });
  }
}
