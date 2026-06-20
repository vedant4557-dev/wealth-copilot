/**
 * NAV route — merged from mf-copilot original (was referenced but not built)
 * Provides: latest NAV lookup, bulk NAV for portfolio, manual ingestion trigger
 */

import { Router, type Request, type Response } from "express";
import { authenticate, requirePro } from "../middleware/auth.js";
import { prisma }   from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router = Router();

// ── GET /nav/:isin — latest NAV for a single fund ─────────────
router.get("/:isin", authenticate, async (req: Request, res: Response) => {
  const { isin } = req.params;

  const cached = await cache.get(cacheKey.latestNav(isin));
  if (cached) return res.json({ ...cached as object, cached: true });

  const row = await prisma.navHistory.findFirst({
    where:   { fundIsin: isin },
    orderBy: { navDate: "desc" },
    select:  { nav: true, navDate: true, fundIsin: true },
  });

  if (!row) return res.status(404).json({ error: "Fund or NAV not found" });

  const result = { isin, nav: Number(row.nav), navDate: row.navDate };
  await cache.set(cacheKey.latestNav(isin), result, TTL.NAV);
  res.json(result);
});

// ── POST /nav/bulk — latest NAVs for multiple ISINs ───────────
router.post("/bulk", authenticate, async (req: Request, res: Response) => {
  const { isins } = req.body as { isins?: string[] };
  if (!Array.isArray(isins) || !isins.length) {
    return res.status(400).json({ error: "isins array required" });
  }
  if (isins.length > 100) {
    return res.status(400).json({ error: "Max 100 ISINs per request" });
  }

  const rows = await prisma.navHistory.findMany({
    where:    { fundIsin: { in: isins } },
    orderBy:  { navDate: "desc" },
    distinct: ["fundIsin"],
    select:   { fundIsin: true, nav: true, navDate: true },
  });

  const result = Object.fromEntries(
    rows.map((r) => [r.fundIsin, { nav: Number(r.nav), navDate: r.navDate }])
  );

  res.json(result);
});

// ── GET /nav/:isin/history — paginated NAV history ────────────
router.get("/:isin/history", authenticate, async (req: Request, res: Response) => {
  const { isin }         = req.params;
  const { days = "365", cursor } = req.query;
  const limit = Math.min(Number(days), 1825);

  const since = new Date();
  since.setDate(since.getDate() - limit);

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
  res.json({ rows: rows.map((r) => ({ date: r.navDate, nav: Number(r.nav) })), nextCursor });
});

// ── POST /nav/trigger-ingestion — manual AMFI pull (PRO) ──────
router.post("/trigger-ingestion", authenticate, requirePro, async (req: Request, res: Response) => {
  // Enqueue immediate ingestion job (BullMQ)
  try {
    const { monitoringQueue } = await import("../jobs/nightly-monitor.js");
    await monitoringQueue.add("manual-nav-trigger", { triggeredBy: req.user!.id, ts: Date.now() });
    res.json({ ok: true, message: "NAV ingestion queued" });
  } catch (err) {
    res.status(502).json({ error: "Failed to enqueue ingestion job" });
  }
});

export default router;
