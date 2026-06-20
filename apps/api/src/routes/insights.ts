import { Router, type Request, type Response } from "express";
import { authenticate } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router = Router();

// ── GET /insights — user's intelligence feed ──────────────────
router.get("/", authenticate, async (req: Request, res: Response) => {
  const { type, severity, limit = "20", cursor } = req.query;
  const userId = req.user!.id;

  // Try cache for default (undismissed) feed
  if (!type && !severity && !cursor) {
    const cached = await cache.get(cacheKey.insights(userId));
    if (cached) return res.json({ ...cached, cached: true });
  }

  const now     = new Date();
  const take    = Math.min(Number(limit), 50);

  const insights = await prisma.insight.findMany({
    where: {
      userId,
      dismissed: false,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...(type     ? { insightType: type as any }     : {}),
      ...(severity ? { severity:    severity as any }  : {}),
      ...(cursor   ? { id: { lt: cursor as string } }  : {}),
    },
    orderBy: [
      { severity:  "desc" },   // CRITICAL → WARNING → INFO
      { createdAt: "desc" },
    ],
    take,
  });

  const nextCursor = insights.length === take ? insights[take - 1].id : null;

  const result = { insights, nextCursor, total: insights.length };

  // Cache default feed
  if (!type && !severity && !cursor) {
    await cache.set(cacheKey.insights(userId), result, TTL.INSIGHTS);
  }

  res.json(result);
});

// ── GET /insights/counts — badge counts for UI ────────────────
router.get("/counts", authenticate, async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const now    = new Date();

  const counts = await prisma.insight.groupBy({
    by:     ["severity"],
    where:  {
      userId,
      dismissed: false,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    _count: { id: true },
  });

  const result = { CRITICAL: 0, WARNING: 0, INFO: 0, total: 0 };
  for (const row of counts) {
    result[row.severity] = row._count.id;
    result.total        += row._count.id;
  }

  res.json(result);
});

// ── PATCH /insights/:id/dismiss ───────────────────────────────
router.patch("/:id/dismiss", authenticate, async (req: Request, res: Response) => {
  await prisma.insight.updateMany({
    where: { id: req.params.id, userId: req.user!.id },
    data:  { dismissed: true },
  });

  await cache.del(cacheKey.insights(req.user!.id));
  res.json({ ok: true });
});

// ── PATCH /insights/:id/act ───────────────────────────────────
router.patch("/:id/act", authenticate, async (req: Request, res: Response) => {
  await prisma.insight.updateMany({
    where: { id: req.params.id, userId: req.user!.id },
    data:  { actedOn: true, dismissed: true },
  });

  await cache.del(cacheKey.insights(req.user!.id));
  res.json({ ok: true });
});

// ── POST /insights/dismiss-all ────────────────────────────────
router.post("/dismiss-all", authenticate, async (req: Request, res: Response) => {
  const { type } = req.body as { type?: string };

  await prisma.insight.updateMany({
    where: {
      userId:    req.user!.id,
      dismissed: false,
      ...(type ? { insightType: type as any } : {}),
    },
    data: { dismissed: true },
  });

  await cache.del(cacheKey.insights(req.user!.id));
  res.json({ ok: true });
});

export default router;
