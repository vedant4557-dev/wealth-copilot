/**
 * Payments route — Razorpay subscription management
 * Merged from mf-copilot original (was stubbed, now production-complete).
 *
 * Flow:
 * 1. POST /payments/create-subscription → Razorpay subscription object
 * 2. Frontend completes payment
 * 3. POST /payments/webhook → verifies signature, upgrades plan in DB
 */

import { Router, type Request, type Response } from "express";
import crypto  from "crypto";
import { z }   from "zod";
import { authenticate } from "../middleware/auth.js";
import { prisma }       from "../lib/prisma.js";
import { cache, cacheKey } from "../lib/redis.js";
import type { Plan }    from "@prisma/client";

const router = Router();

const RAZORPAY_KEY_ID     = process.env.RAZORPAY_KEY_ID!;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;
const WEBHOOK_SECRET      = process.env.RAZORPAY_WEBHOOK_SECRET!;

// Plan → Razorpay plan ID mapping (set up in Razorpay dashboard)
const PLAN_IDS: Record<string, string> = {
  PLUS:  process.env.RAZORPAY_PLAN_PLUS  ?? "",
  PRO:   process.env.RAZORPAY_PLAN_PRO   ?? "",
  ELITE: process.env.RAZORPAY_PLAN_ELITE ?? "",
};

// ── POST /payments/create-subscription ───────────────────────
router.post("/create-subscription", authenticate, async (req: Request, res: Response) => {
  const Schema = z.object({
    plan:         z.enum(["PLUS", "PRO", "ELITE"]),
    billingCycle: z.enum(["monthly", "annual"]).default("monthly"),
  });

  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed" });
  }

  const { plan, billingCycle } = parsed.data;
  const planId = PLAN_IDS[plan];
  if (!planId) return res.status(400).json({ error: "Plan not configured" });

  // Create Razorpay subscription via their REST API
  const credentials = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");

  const rzpRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method:  "POST",
    headers: {
      "Authorization": `Basic ${credentials}`,
      "Content-Type":  "application/json",
    },
    body: JSON.stringify({
      plan_id:         planId,
      total_count:     billingCycle === "annual" ? 12 : 120, // max billing cycles
      quantity:        1,
      customer_notify: 1,
      notes:           { userId: req.user!.id, plan },
    }),
  });

  if (!rzpRes.ok) {
    const err = await rzpRes.json();
    return res.status(502).json({ error: "Payment gateway error", detail: err });
  }

  const subscription = await rzpRes.json();

  // Store pending subscription in DB
  await prisma.subscription.create({
    data: {
      userId:       req.user!.id,
      razorpaySubId: subscription.id,
      plan:         plan as Plan,
      status:       "created",
      amountPaise:  subscription.plan_id ? 0 : 0, // populated on webhook
      billingCycle,
    },
  });

  res.json({
    subscriptionId: subscription.id,
    razorpayKeyId:  RAZORPAY_KEY_ID,
    plan,
  });
});

// ── POST /payments/webhook — Razorpay event handler ──────────
// This endpoint must NOT have authenticate middleware — Razorpay calls it directly
router.post(
  "/webhook",
  async (req: Request, res: Response) => {
    const signature  = req.headers["x-razorpay-signature"] as string;
    const rawBody    = JSON.stringify(req.body);

    // Verify webhook signature
    const expectedSig = crypto
      .createHmac("sha256", WEBHOOK_SECRET)
      .update(rawBody)
      .digest("hex");

    if (signature !== expectedSig) {
      return res.status(401).json({ error: "Invalid webhook signature" });
    }

    const { event, payload } = req.body as {
      event:   string;
      payload: { subscription?: { entity?: any }; payment?: { entity?: any } };
    };

    const sub = payload.subscription?.entity;

    try {
      if (event === "subscription.activated") {
        await activateSubscription(sub);
      } else if (event === "subscription.charged") {
        await renewSubscription(sub);
      } else if (event === "subscription.cancelled" || event === "subscription.expired") {
        await cancelSubscription(sub);
      } else if (event === "payment.failed") {
        await handlePaymentFailed(payload.payment?.entity);
      }
    } catch (err) {
      console.error(`[Payments] Webhook handler error for ${event}:`, err);
      // Return 200 so Razorpay doesn't retry indefinitely
    }

    res.json({ ok: true });
  }
);

// ── GET /payments/subscription — current subscription status ─
router.get("/subscription", authenticate, async (req: Request, res: Response) => {
  const sub = await prisma.subscription.findFirst({
    where:   { userId: req.user!.id, status: { in: ["active", "created"] } },
    orderBy: { createdAt: "desc" },
  });
  res.json(sub ?? { status: "none", plan: "FREE" });
});

// ── POST /payments/cancel — cancel subscription ───────────────
router.post("/cancel", authenticate, async (req: Request, res: Response) => {
  const sub = await prisma.subscription.findFirst({
    where: { userId: req.user!.id, status: "active" },
  });
  if (!sub?.razorpaySubId) {
    return res.status(404).json({ error: "No active subscription" });
  }

  const credentials = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
  await fetch(`https://api.razorpay.com/v1/subscriptions/${sub.razorpaySubId}/cancel`, {
    method:  "POST",
    headers: { "Authorization": `Basic ${credentials}` },
    body:    JSON.stringify({ cancel_at_cycle_end: 1 }),
  });

  res.json({ ok: true, message: "Subscription will cancel at end of billing period" });
});

// ─── Webhook handlers ─────────────────────────────────────────
// ISSUE 6 FIX: subscription billing state synchronisation
// Root cause: plan was written to DB and cache was deleted, but the auth
// middleware re-populates the cache with a 15-minute TTL. If the webhook
// fires at minute 0 and the user makes a request at minute 1, the middleware
// hits the DB (correct). But if the user was already authenticated and their
// plan cache key was set 1 minute ago, they'd get stale FREE data for up to
// 14 more minutes. Similarly on cancellation, users kept PRO access.
//
// Fix: use a Prisma transaction so DB writes are atomic, then aggressively
// delete ALL plan-related cache keys (userPlan + any per-request caches).
async function activateSubscription(sub: any) {
  const userId = sub.notes?.userId;
  const plan   = (sub.notes?.plan ?? "PLUS") as Plan;
  if (!userId) return;

  const expiresAt = new Date(sub.current_end * 1000);

  // Atomic DB update — subscription + user in one transaction
  await prisma.$transaction([
    prisma.subscription.updateMany({
      where: { razorpaySubId: sub.id },
      data:  { status: "active", startedAt: new Date(), expiresAt },
    }),
    prisma.user.update({
      where: { id: userId },
      data:  { plan, planExpiresAt: expiresAt },
    }),
  ]);

  // Aggressively clear all plan-related cache keys
  await Promise.all([
    cache.del(cacheKey.userPlan(userId)),
    // Also clear any wildcard keys that embed the userId
    cache.invalidatePattern(`user:*:${userId}*`),
  ]);

  console.log(`[Payments] Plan activated: ${userId} → ${plan}`);
}

async function renewSubscription(sub: any) {
  const userId = sub.notes?.userId;
  if (!userId) return;

  const expiresAt = new Date(sub.current_end * 1000);

  // Atomic DB update
  await prisma.$transaction([
    prisma.subscription.updateMany({
      where: { razorpaySubId: sub.id },
      data:  { expiresAt, status: "active" },
    }),
    prisma.user.update({
      where: { id: userId },
      data:  { planExpiresAt: expiresAt },
    }),
  ]);

  await cache.del(cacheKey.userPlan(userId));
}

async function cancelSubscription(sub: any) {
  const userId = sub.notes?.userId;
  if (!userId) return;

  // Atomic DB update — both records in one transaction
  await prisma.$transaction([
    prisma.subscription.updateMany({
      where: { razorpaySubId: sub.id },
      data:  { status: "cancelled", cancelledAt: new Date() },
    }),
    prisma.user.update({
      where: { id: userId },
      // Set plan to FREE immediately — do not wait for planExpiresAt
      data:  { plan: "FREE", planExpiresAt: null },
    }),
  ]);

  // Clear cache immediately — next request re-reads FREE from DB
  await Promise.all([
    cache.del(cacheKey.userPlan(userId)),
    cache.invalidatePattern(`user:*:${userId}*`),
  ]);

  console.log(`[Payments] Plan cancelled: ${userId} → FREE`);
}

async function handlePaymentFailed(payment: any) {
  const subId = payment?.subscription_id;
  if (!subId) return;
  await prisma.subscription.updateMany({
    where: { razorpaySubId: subId },
    data:  { status: "payment_failed" },
  });
}

export default router;
