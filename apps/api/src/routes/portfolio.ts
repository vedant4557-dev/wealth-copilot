import { Router, type Request, type Response } from "express";
import { authenticate, requirePro } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router = Router();

// ── GET /portfolios — list user portfolios ────────────────────
router.get("/", authenticate, async (req: Request, res: Response) => {
  const portfolios = await prisma.portfolio.findMany({
    where:   { userId: req.user!.id },
    include: {
      scores:   { orderBy: { scoreDate: "desc" }, take: 1 },
      holdings: { select: { fundIsin: true, units: true, investedAmount: true } },
    },
    orderBy: { isPrimary: "desc" },
  });
  res.json(portfolios);
});

// ── GET /portfolios/:id/analytics — full analytics ────────────
router.get("/:id/analytics", authenticate, async (req: Request, res: Response) => {
  const { id } = req.params;

  // Ensure portfolio belongs to user
  const portfolio = await prisma.portfolio.findFirst({
    where: { id, userId: req.user!.id },
  });
  if (!portfolio) return res.status(404).json({ error: "Portfolio not found" });

  // Try cache
  const cached = await cache.get(cacheKey.analytics(id));
  if (cached) return res.json({ ...cached, cached: true });

  // Fetch latest score with full breakdown
  const score = await prisma.portfolioScore.findFirst({
    where:   { portfolioId: id },
    orderBy: { scoreDate: "desc" },
  });

  // Fetch holdings with latest NAV
  const holdings = await prisma.portfolioHolding.findMany({
    where:   { portfolioId: id },
    include: { fund: true },
  });

  const isins = holdings.map((h) => h.fundIsin);
  const navRows = await prisma.navHistory.findMany({
    where:    { fundIsin: { in: isins } },
    orderBy:  { navDate: "desc" },
    distinct: ["fundIsin"],
  });
  const navMap = Object.fromEntries(navRows.map((n) => [n.fundIsin, Number(n.nav)]));

  const holdingData = holdings.map((h) => {
    const nav   = navMap[h.fundIsin] ?? 0;
    const value = Number(h.units) * nav;
    return {
      fundIsin:      h.fundIsin,
      fundName:      h.fund.name,
      category:      h.fund.category,
      amc:           h.fund.amc,
      units:         Number(h.units),
      nav,
      currentValue:  value,
      investedAmount: Number(h.investedAmount ?? 0),
      sipAmount:     Number(h.sipAmount ?? 0),
      sipActive:     h.sipActive,
      expenseRatio:  h.fund.expenseRatio ? Number(h.fund.expenseRatio) : null,
    };
  });

  const totalValue    = holdingData.reduce((s, h) => s + h.currentValue, 0);
  const totalInvested = holdingData.reduce((s, h) => s + h.investedAmount, 0);

  const enriched = holdingData.map((h) => ({
    ...h,
    weightPct: totalValue > 0 ? (h.currentValue / totalValue) * 100 : 0,
    pnl:       h.currentValue - h.investedAmount,
    pnlPct:    h.investedAmount > 0 ? (h.currentValue - h.investedAmount) / h.investedAmount : 0,
  }));

  const result = {
    portfolioId:   id,
    totalValue,
    totalInvested,
    pnl:           totalValue - totalInvested,
    pnlPct:        totalInvested > 0 ? (totalValue - totalInvested) / totalInvested : 0,
    xirr:          score?.xirr ? Number(score.xirr) : null,
    healthScore:   score?.healthScore ?? null,
    diversityScore: score?.diversityScore ?? null,
    sharpe:        score?.sharpe ? Number(score.sharpe) : null,
    sortino:       score?.sortino ? Number(score.sortino) : null,
    maxDrawdown:   score?.maxDrawdown ? Number(score.maxDrawdown) : null,
    beta:          score?.beta ? Number(score.beta) : null,
    sectorExposure: score?.sectorExposure ?? null,
    overlapMatrix:  score?.overlapMatrix ?? null,
    holdings:      enriched,
    lastUpdated:   score?.computedAt ?? null,
  };

  await cache.set(cacheKey.analytics(id), result, TTL.ANALYTICS);
  res.json(result);
});

// ── GET /portfolios/:id/score-history — health score over time ─
router.get("/:id/score-history", authenticate, async (req: Request, res: Response) => {
  const { id }   = req.params;
  const { days } = req.query;
  const limit    = Math.min(Number(days ?? 90), 365);

  const portfolio = await prisma.portfolio.findFirst({
    where: { id, userId: req.user!.id },
  });
  if (!portfolio) return res.status(404).json({ error: "Portfolio not found" });

  const since = new Date();
  since.setDate(since.getDate() - limit);

  const scores = await prisma.portfolioScore.findMany({
    where:   { portfolioId: id, scoreDate: { gte: since } },
    select:  {
      scoreDate:     true,
      healthScore:   true,
      totalValue:    true,
      pnlPct:        true,
      xirr:          true,
    },
    orderBy: { scoreDate: "asc" },
  });

  res.json(scores);
});

// ── GET /portfolios/:id/wealth-timeline — daily snapshot ──────
router.get("/wealth-timeline", authenticate, async (req: Request, res: Response) => {
  const { days } = req.query;
  const limit    = Math.min(Number(days ?? 365), 1825); // max 5 years

  const since = new Date();
  since.setDate(since.getDate() - limit);

  // Cursor-paginated for large datasets
  const { cursor } = req.query;
  const snapshots  = await prisma.wealthSnapshot.findMany({
    where:   {
      userId:       req.user!.id,
      snapshotDate: { gte: since },
      ...(cursor ? { id: { lt: cursor as string } } : {}),
    },
    orderBy: { snapshotDate: "asc" },
    take:    500, // max 500 per page
    select:  {
      id:           true,
      snapshotDate: true,
      totalInvested: true,
      totalValue:   true,
      pnl:          true,
      pnlPct:       true,
      xirr:         true,
    },
  });

  const nextCursor =
    snapshots.length === 500 ? snapshots[snapshots.length - 1].id : null;

  res.json({ snapshots, nextCursor });
});

// ── POST /portfolios/:id/import-cas ───────────────────────────
router.post("/:id/import-cas", authenticate, async (req: Request, res: Response) => {
  const { id }       = req.params;
  const { casData }  = req.body as { casData: unknown };

  const portfolio = await prisma.portfolio.findFirst({
    where: { id, userId: req.user!.id },
  });
  if (!portfolio) return res.status(404).json({ error: "Portfolio not found" });

  // Delegate to CAS ingestion service (internal HTTP call)
  try {
    const serviceUrl = process.env.CAS_PARSER_URL ?? "http://cas-parser:8000";
    const response   = await fetch(`${serviceUrl}/parse`, {
      method:  "POST",
      headers: {
        "Content-Type":  "application/json",
        "X-Service-Key": process.env.INTERNAL_SERVICE_KEY!,
      },
      body: JSON.stringify({ casData, portfolioId: id }),
    });

    if (!response.ok) throw new Error(`CAS parser returned ${response.status}`);

    // Invalidate analytics cache after import
    await Promise.all([
      cache.del(cacheKey.portfolio(id)),
      cache.del(cacheKey.analytics(id)),
    ]);

    const result = await response.json();
    res.json({ ok: true, imported: result });
  } catch (err) {
    console.error("[CAS import]", err);
    res.status(502).json({ error: "CAS import service unavailable" });
  }
});

export default router;
