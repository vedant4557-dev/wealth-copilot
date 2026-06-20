import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticate, requirePro } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router = Router();

// ── GET /funds/:isin — single fund with intelligence ─────────
router.get("/:isin", authenticate, async (req: Request, res: Response) => {
  const { isin } = req.params;

  const cached = await cache.get(cacheKey.fundScore(isin));
  if (cached) return res.json({ ...cached, cached: true });

  const fund = await prisma.fund.findUnique({
    where:   { isin },
    include: { intelligence: true },
  });
  if (!fund) return res.status(404).json({ error: "Fund not found" });

  // Latest NAV
  const latestNav = await prisma.navHistory.findFirst({
    where:   { fundIsin: isin },
    orderBy: { navDate: "desc" },
  });

  const result = { ...fund, latestNav: latestNav ? Number(latestNav.nav) : null };
  await cache.set(cacheKey.fundScore(isin), result, TTL.FUND_SCORES);
  res.json(result);
});

// ── GET /funds/:isin/nav-history — rolling returns chart ──────
router.get("/:isin/nav-history", authenticate, async (req: Request, res: Response) => {
  const { isin }         = req.params;
  const { days = "365" } = req.query;
  const limit            = Math.min(Number(days), 1825);

  const since = new Date();
  since.setDate(since.getDate() - limit);

  // Cursor pagination — no full table scans
  const { cursor } = req.query;
  const rows = await prisma.navHistory.findMany({
    where:   {
      fundIsin: isin,
      navDate:  { gte: since },
      ...(cursor ? { navDate: { lt: new Date(cursor as string) } } : {}),
    },
    orderBy: { navDate: "asc" },
    take:    500,
    select:  { navDate: true, nav: true },
  });

  const nextCursor = rows.length === 500 ? rows[rows.length - 1].navDate.toISOString() : null;
  res.json({ rows, nextCursor });
});

// ── GET /funds/:isin/holdings — portfolio composition ─────────
router.get("/:isin/holdings", authenticate, async (req: Request, res: Response) => {
  const { isin } = req.params;

  // Latest month's holdings
  const latest = await prisma.fundHolding.findFirst({
    where:   { fundIsin: isin },
    orderBy: { asOfDate: "desc" },
    select:  { asOfDate: true },
  });
  if (!latest) return res.json({ holdings: [], asOfDate: null });

  const holdings = await prisma.fundHolding.findMany({
    where:   { fundIsin: isin, asOfDate: latest.asOfDate },
    orderBy: { weightPct: "desc" },
    take:    50,
  });

  res.json({ holdings, asOfDate: latest.asOfDate });
});

// ── GET /funds/screener — filtered fund list (PRO) ────────────
router.get(
  "/screener",
  authenticate,
  requirePro,
  async (req: Request, res: Response) => {
    const ScreenerSchema = z.object({
      category:        z.string().optional(),
      amc:             z.string().optional(),
      minDnaScore:     z.coerce.number().min(0).max(100).optional(),
      maxExpenseRatio: z.coerce.number().min(0).optional(),
      minAumCr:        z.coerce.number().min(0).optional(),
      sortBy:          z.enum(["dnaScore","expenseRatio","aumCr","name"]).default("dnaScore"),
      order:           z.enum(["asc","desc"]).default("desc"),
      limit:           z.coerce.number().min(1).max(100).default(20),
      cursor:          z.string().optional(),
    });

    const parsed = ScreenerSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid params", issues: parsed.error.issues });
    }

    const {
      category, amc, minDnaScore, maxExpenseRatio,
      minAumCr, sortBy, order, limit, cursor,
    } = parsed.data;

    const funds = await prisma.fund.findMany({
      where: {
        isActive: true,
        ...(category          ? { category: { contains: category, mode: "insensitive" } } : {}),
        ...(amc               ? { amc:      { contains: amc,      mode: "insensitive" } } : {}),
        ...(maxExpenseRatio   ? { expenseRatio: { lte: maxExpenseRatio } }                : {}),
        ...(minAumCr          ? { aumCr:        { gte: minAumCr } }                      : {}),
        ...(minDnaScore != null
          ? { intelligence:   { dnaScore: { gte: minDnaScore } } }
          : {}),
        ...(cursor ? { isin: { gt: cursor } } : {}),
      },
      include: {
        intelligence: {
          select: { dnaScore: true, consistencyScore: true, costEfficiency: true, riskAdjustedRank: true },
        },
      },
      orderBy: sortBy === "dnaScore"
        ? { intelligence: { dnaScore: order } }
        : { [sortBy]: order },
      take: limit + 1,
    });

    const hasMore    = funds.length > limit;
    const results    = hasMore ? funds.slice(0, limit) : funds;
    const nextCursor = hasMore ? results[results.length - 1].isin : null;

    res.json({ funds: results, nextCursor, hasMore });
  }
);

// ── GET /funds/compare — side-by-side comparison ──────────────
router.get("/compare", authenticate, async (req: Request, res: Response) => {
  const { isins } = req.query;
  if (!isins) return res.status(400).json({ error: "isins query param required" });

  const isinList = (isins as string).split(",").slice(0, 4); // max 4

  const funds = await prisma.fund.findMany({
    where:   { isin: { in: isinList } },
    include: { intelligence: true },
  });

  // Latest NAV for each
  const navRows = await prisma.navHistory.findMany({
    where:    { fundIsin: { in: isinList } },
    orderBy:  { navDate: "desc" },
    distinct: ["fundIsin"],
  });
  const navMap = Object.fromEntries(navRows.map((n) => [n.fundIsin, Number(n.nav)]));

  const enriched = funds.map((f) => ({
    ...f,
    latestNav: navMap[f.isin] ?? null,
  }));

  res.json(enriched);
});

export default router;
