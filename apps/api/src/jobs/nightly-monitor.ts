/**
 * Autonomous Wealth Monitoring Job
 * Runs nightly at 11:30 PM IST after AMFI NAV update.
 *
 * For every active user:
 * 1. Recompute portfolio analytics
 * 2. Update PortfolioScore (daily record)
 * 3. Update WealthSnapshot (daily record)
 * 4. Update Goal probability scores
 * 5. Detect insight triggers
 * 6. Persist new Insight objects
 * 7. Invalidate caches
 *
 * This job is the heart of the "Bloomberg Terminal for retail investors" vision.
 * It does the work a financial advisor would do — overnight, for every user.
 */

import { Queue, Worker, type Job } from "bullmq";
import { prisma } from "../lib/prisma.js";
import { redis, cache, cacheKey } from "../lib/redis.js";
import { computeXirr, computeSharpe, computeSortino } from "@wealth-copilot/analytics";
import { runMonteCarlo } from "./montecarlo.js";
import { detectInsights } from "./insight-detector.js";

const QUEUE_NAME = "nightly-monitoring";

// ─── Queue setup ──────────────────────────────────────────────
export const monitoringQueue = new Queue(QUEUE_NAME, {
  connection: redis,
  defaultJobOptions: {
    attempts:    3,
    backoff:     { type: "exponential", delay: 60_000 },
    removeOnComplete: { count: 100 },
    removeOnFail:     { count: 50 },
  },
});

// ─── Enqueue all active users (called by cron at 23:30 IST) ──
// ISSUE 5 FIX: BullMQ deduplication race condition
// Root cause: addBulk() assigned no jobId, so if the cron fired twice
// (restart during cron window, accidental double-trigger, or Railway
// redeploy) every user got duplicate jobs → duplicate DB writes + AI calls.
//
// Fix: jobId = "monitor:{userId}:{YYYY-MM-DD}" — deterministic and unique
// per user per calendar day. BullMQ deduplicates by jobId within a queue:
// adding a job whose ID already exists (and is pending/active) is a no-op.
export async function enqueueNightlyRun(): Promise<void> {
  const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

  const users = await prisma.user.findMany({
    where: {
      portfolios: { some: { holdings: { some: {} } } },
    },
    select: { id: true },
  });

  const jobs = users.map((u) => ({
    name: "monitor-user",
    data: { userId: u.id, runAt: new Date().toISOString() },
    opts: {
      // Deterministic jobId prevents duplicate scheduling within same day
      jobId: `monitor:${u.id}:${today}`,
    },
  }));

  await monitoringQueue.addBulk(jobs);
  console.log(`[NightlyJob] Enqueued ${jobs.length} user monitoring jobs for ${today}`);
}

// ─── Worker ───────────────────────────────────────────────────
// ISSUE 2 FIX: reduced concurrency to prevent Prisma connection pool exhaustion.
// 20 concurrent workers on a 2-CPU container saturates the pool (default size ≈ 5).
// Set WORKER_CONCURRENCY env var to override (e.g. 10 on a 4-CPU instance).
const WORKER_CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 5);

export const monitoringWorker = new Worker(
  QUEUE_NAME,
  async (job: Job<{ userId: string }>) => {
    const { userId } = job.data;
    await processUser(userId);
  },
  {
    connection:  redis,
    concurrency: WORKER_CONCURRENCY,
  }
);

monitoringWorker.on("failed", (job, err) => {
  console.error(`[NightlyJob] Failed for user ${job?.data.userId}:`, err.message);
});

// ─── Core processing per user ─────────────────────────────────
async function processUser(userId: string): Promise<void> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Fetch user with all portfolio data
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      portfolios: {
        where: { isPrimary: true },
        include: {
          holdings: {
            include: {
              fund: true,
              transactions: { orderBy: { txnDate: "asc" } },
            },
          },
          scores: { orderBy: { scoreDate: "desc" }, take: 2 },
        },
      },
      goals: { where: { isActive: true } },
    },
  });

  if (!user || !user.portfolios.length) return;

  const portfolio = user.portfolios[0];

  // ── Step 1: Fetch latest NAVs for all held funds ─────────────
  const isins = portfolio.holdings.map((h) => h.fundIsin);
  const navRows = await prisma.navHistory.findMany({
    where:   { fundIsin: { in: isins } },
    orderBy: { navDate: "desc" },
    distinct: ["fundIsin"],
  });
  const latestNavMap = Object.fromEntries(
    navRows.map((n) => [n.fundIsin, Number(n.nav)])
  );

  // ── Step 2: Compute portfolio-level analytics ─────────────────
  let totalValue    = 0;
  let totalInvested = 0;

  const holdingBreakdown = portfolio.holdings.map((h) => {
    const nav     = latestNavMap[h.fundIsin] ?? 0;
    const value   = Number(h.units) * nav;
    const invested = Number(h.investedAmount ?? 0);
    totalValue    += value;
    totalInvested += invested;

    // Build cash flows for XIRR
    const cashFlows = h.transactions.map((t) => ({
      date:   t.txnDate,
      amount: t.txnType === "PURCHASE" || t.txnType === "SIP"
        ? -Number(t.amount ?? 0)
        : Number(t.amount ?? 0),
    }));
    if (cashFlows.length) cashFlows.push({ date: today, amount: value });

    return {
      fundIsin:  h.fundIsin,
      fundName:  h.fund.name,
      category:  h.fund.category,
      value,
      invested,
      units:     Number(h.units),
      nav,
      weightPct: 0, // calculated below
      cashFlows,
      xirr:      cashFlows.length > 1 ? computeXirr(cashFlows) : null,
    };
  });

  holdingBreakdown.forEach((h) => {
    h.weightPct = totalValue > 0 ? (h.value / totalValue) * 100 : 0;
  });

  // Portfolio-level XIRR: aggregate all transactions
  const allCashFlows = portfolio.holdings.flatMap((h) =>
    h.transactions.map((t) => ({
      date:   t.txnDate,
      amount: t.txnType === "PURCHASE" || t.txnType === "SIP"
        ? -Number(t.amount ?? 0)
        : Number(t.amount ?? 0),
    }))
  );
  if (allCashFlows.length) allCashFlows.push({ date: today, amount: totalValue });
  const portfolioXirr = allCashFlows.length > 1 ? computeXirr(allCashFlows) : null;

  // ── Step 3: Compute health score ──────────────────────────────
  const healthScore = computeHealthScore({
    holdings:      holdingBreakdown,
    totalValue,
    portfolioXirr,
  });

  // ── Step 4: Upsert PortfolioScore ────────────────────────────
  await prisma.portfolioScore.upsert({
    where: { portfolioId_scoreDate: { portfolioId: portfolio.id, scoreDate: today } },
    create: {
      portfolioId:   portfolio.id,
      scoreDate:     today,
      healthScore,
      totalValue,
      totalInvested,
      pnl:           totalValue - totalInvested,
      pnlPct:        totalInvested > 0 ? (totalValue - totalInvested) / totalInvested : 0,
      xirr:          portfolioXirr,
      fundBreakdown: holdingBreakdown,
    },
    update: {
      healthScore,
      totalValue,
      totalInvested,
      pnl:           totalValue - totalInvested,
      pnlPct:        totalInvested > 0 ? (totalValue - totalInvested) / totalInvested : 0,
      xirr:          portfolioXirr,
      fundBreakdown: holdingBreakdown,
    },
  });

  // ── Step 5: Upsert WealthSnapshot ────────────────────────────
  await prisma.wealthSnapshot.upsert({
    where: { userId_snapshotDate: { userId, snapshotDate: today } },
    create: {
      userId,
      snapshotDate:  today,
      totalInvested,
      totalValue,
      pnl:           totalValue - totalInvested,
      pnlPct:        totalInvested > 0 ? (totalValue - totalInvested) / totalInvested : 0,
      xirr:          portfolioXirr,
    },
    update: {
      totalInvested,
      totalValue,
      pnl:           totalValue - totalInvested,
      pnlPct:        totalInvested > 0 ? (totalValue - totalInvested) / totalInvested : 0,
      xirr:          portfolioXirr,
    },
  });

  // ── Step 6: Update Goal probability scores ────────────────────
  for (const goal of user.goals) {
    const result = runMonteCarlo({
      currentCorpus:     Number(goal.currentCorpus) + totalValue,
      monthlyContrib:    Number(goal.monthlyContrib),
      targetCorpus:      Number(goal.targetCorpus),
      targetDate:        goal.targetDate,
      expectedAnnReturn: Number(goal.expectedReturn),
    });

    await prisma.goal.update({
      where: { id: goal.id },
      data: {
        currentCorpus:      totalValue,
        probabilityScore:   result.probability,
        corpusGap:          Math.max(0, Number(goal.targetCorpus) - result.medianCorpus),
        requiredMonthlySip: result.requiredSip,
        scenarioResults:    result,
        aiNarrative:        generateGoalNarrative(goal.name, result),
      },
    });
  }

  // ── Step 7: Detect and persist insights ──────────────────────
  const previousScore = portfolio.scores[0] ?? null;
  const insights = await detectInsights({
    userId,
    portfolioId:   portfolio.id,
    holdings:      holdingBreakdown,
    healthScore,
    previousScore,
    goals:         user.goals,
    totalValue,
    portfolioXirr,
  });

  if (insights.length) {
    // Expire old undismissed insights of same type before inserting new
    const types = [...new Set(insights.map((i) => i.insightType))];
    await prisma.insight.updateMany({
      where:  { userId, insightType: { in: types as any }, dismissed: false },
      data:   { expiresAt: new Date() },
    });

    await prisma.insight.createMany({ data: insights });
  }

  // ── Step 8: Invalidate caches ─────────────────────────────────
  await Promise.all([
    cache.del(cacheKey.portfolio(portfolio.id)),
    cache.del(cacheKey.analytics(portfolio.id)),
    cache.del(cacheKey.insights(userId)),
  ]);
}

// ─── Health score algorithm ───────────────────────────────────
function computeHealthScore(data: {
  holdings: Array<{ weightPct: number; category: string; xirr: number | null }>;
  totalValue: number;
  portfolioXirr: number | null;
}): number {
  let score = 100;

  // Concentration: single fund > 40% weight → deduct
  const maxWeight = Math.max(...data.holdings.map((h) => h.weightPct));
  if (maxWeight > 50) score -= 20;
  else if (maxWeight > 40) score -= 10;
  else if (maxWeight > 30) score -= 5;

  // Diversification: < 3 funds → deduct
  if (data.holdings.length < 3) score -= 15;
  else if (data.holdings.length === 3) score -= 5;

  // XIRR vs benchmark (Nifty 50 ≈ 12% CAGR historically)
  if (data.portfolioXirr !== null) {
    if (data.portfolioXirr < 0.06) score -= 20;
    else if (data.portfolioXirr < 0.08) score -= 10;
    else if (data.portfolioXirr > 0.15) score += 5;
  }

  // Category diversity: penalise if >70% in one category
  const categoryWeights: Record<string, number> = {};
  data.holdings.forEach((h) => {
    categoryWeights[h.category] = (categoryWeights[h.category] ?? 0) + h.weightPct;
  });
  const maxCategoryWeight = Math.max(...Object.values(categoryWeights));
  if (maxCategoryWeight > 80) score -= 15;
  else if (maxCategoryWeight > 70) score -= 8;

  return Math.max(0, Math.min(100, Math.round(score)));
}

// ─── Goal narrative generator ─────────────────────────────────
function generateGoalNarrative(
  goalName: string,
  result: { probability: number; medianCorpus: number; targetCorpus: number; requiredSip: number }
): string {
  const gap = result.targetCorpus - result.medianCorpus;
  const formatted = (n: number) =>
    n >= 1e7
      ? `₹${(n / 1e7).toFixed(1)}Cr`
      : `₹${(n / 1e5).toFixed(1)}L`;

  if (result.probability >= 90) {
    return `You're on track for ${goalName}. Current trajectory reaches ${formatted(result.medianCorpus)} — above target. Keep your current SIPs running.`;
  } else if (result.probability >= 70) {
    return `${goalName} is achievable but needs attention. You're projected to reach ${formatted(result.medianCorpus)}, ${formatted(gap)} short. Consider increasing SIP by ${formatted(result.requiredSip - 0)}/month.`;
  } else {
    return `${goalName} is at risk. At current contribution rate, there's only a ${result.probability}% chance of reaching target. Action needed: increase monthly SIP to ${formatted(result.requiredSip)}.`;
  }
}
