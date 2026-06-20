import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { runMonteCarlo } from "../jobs/montecarlo.js";

const router = Router();

// ── Validation schemas ────────────────────────────────────────
const CreateGoalSchema = z.object({
  name:              z.string().min(1).max(100),
  goalType:          z.enum(["RETIREMENT","EDUCATION","HOUSE","CAR","EMERGENCY","VACATION","WEALTH","CUSTOM"]),
  targetCorpus:      z.number().positive(),
  targetDate:        z.string().datetime(),
  monthlyContrib:    z.number().min(0).default(0),
  expectedReturn:    z.number().min(0.01).max(0.30).default(0.12),
  riskTolerance:     z.enum(["CONSERVATIVE","MODERATE","MODERATELY_HIGH","AGGRESSIVE","VERY_AGGRESSIVE"]).default("MODERATE"),
});

const SimulateSchema = z.object({
  currentCorpus:     z.number().min(0),
  monthlyContrib:    z.number().min(0),
  targetCorpus:      z.number().positive(),
  targetDate:        z.string().datetime(),
  expectedReturn:    z.number().min(0.01).max(0.30).default(0.12),
  stdDevOverride:    z.number().min(0.05).max(0.50).optional(),
});

// ── GET /goals — list all goals ───────────────────────────────
router.get("/", authenticate, async (req: Request, res: Response) => {
  const goals = await prisma.goal.findMany({
    where:   { userId: req.user!.id, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  res.json(goals);
});

// ── POST /goals — create a goal ───────────────────────────────
router.post("/", authenticate, async (req: Request, res: Response) => {
  const parsed = CreateGoalSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", issues: parsed.error.issues });
  }

  const { name, goalType, targetCorpus, targetDate, monthlyContrib, expectedReturn, riskTolerance } =
    parsed.data;

  // Run initial Monte Carlo
  const monteResult = runMonteCarlo({
    currentCorpus:     0,
    monthlyContrib,
    targetCorpus,
    targetDate:        new Date(targetDate),
    expectedAnnReturn: expectedReturn,
  });

  const goal = await prisma.goal.create({
    data: {
      userId:            req.user!.id,
      name,
      goalType,
      targetCorpus,
      targetDate:        new Date(targetDate),
      monthlyContrib,
      expectedReturn,
      riskTolerance,
      probabilityScore:  monteResult.probability,
      corpusGap:         Math.max(0, targetCorpus - monteResult.medianCorpus),
      requiredMonthlySip: monteResult.requiredSip,
      scenarioResults:   monteResult,
      aiNarrative:       buildQuickNarrative(name, monteResult),
    },
  });

  res.status(201).json(goal);
});

// ── GET /goals/:id — single goal ──────────────────────────────
router.get("/:id", authenticate, async (req: Request, res: Response) => {
  const goal = await prisma.goal.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
    include: { goalAllocations: true },
  });
  if (!goal) return res.status(404).json({ error: "Goal not found" });
  res.json(goal);
});

// ── PATCH /goals/:id — update goal ───────────────────────────
router.patch("/:id", authenticate, async (req: Request, res: Response) => {
  const goal = await prisma.goal.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!goal) return res.status(404).json({ error: "Goal not found" });

  const parsed = CreateGoalSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", issues: parsed.error.issues });
  }

  // Re-run Monte Carlo if financial params changed
  let monteFields = {};
  const financialChanged =
    parsed.data.targetCorpus !== undefined ||
    parsed.data.monthlyContrib !== undefined ||
    parsed.data.targetDate !== undefined ||
    parsed.data.expectedReturn !== undefined;

  if (financialChanged) {
    const result = runMonteCarlo({
      currentCorpus:     Number(goal.currentCorpus),
      monthlyContrib:    parsed.data.monthlyContrib ?? Number(goal.monthlyContrib),
      targetCorpus:      parsed.data.targetCorpus ?? Number(goal.targetCorpus),
      targetDate:        new Date(parsed.data.targetDate ?? goal.targetDate),
      expectedAnnReturn: parsed.data.expectedReturn ?? Number(goal.expectedReturn),
    });
    monteFields = {
      probabilityScore:  result.probability,
      corpusGap:         Math.max(0, (parsed.data.targetCorpus ?? Number(goal.targetCorpus)) - result.medianCorpus),
      requiredMonthlySip: result.requiredSip,
      scenarioResults:   result,
    };
  }

  const updated = await prisma.goal.update({
    where: { id: req.params.id },
    data: {
      ...parsed.data,
      targetDate: parsed.data.targetDate ? new Date(parsed.data.targetDate) : undefined,
      ...monteFields,
    },
  });

  res.json(updated);
});

// ── DELETE /goals/:id — soft delete ───────────────────────────
router.delete("/:id", authenticate, async (req: Request, res: Response) => {
  await prisma.goal.updateMany({
    where: { id: req.params.id, userId: req.user!.id },
    data:  { isActive: false },
  });
  res.json({ ok: true });
});

// ── POST /goals/simulate — on-demand Monte Carlo ──────────────
// Used by the Copilot workspace for "what if" queries
router.post("/simulate", authenticate, async (req: Request, res: Response) => {
  const parsed = SimulateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", issues: parsed.error.issues });
  }

  const result = runMonteCarlo({
    currentCorpus:     parsed.data.currentCorpus,
    monthlyContrib:    parsed.data.monthlyContrib,
    targetCorpus:      parsed.data.targetCorpus,
    targetDate:        new Date(parsed.data.targetDate),
    expectedAnnReturn: parsed.data.expectedReturn,
    stdDevOverride:    parsed.data.stdDevOverride,
  });

  res.json(result);
});

// ─── Helper ───────────────────────────────────────────────────
function buildQuickNarrative(
  goalName: string,
  result: { probability: number; requiredSip: number }
): string {
  if (result.probability >= 90)
    return `Your ${goalName} goal looks achievable. Keep your SIPs consistent.`;
  if (result.probability >= 60)
    return `${goalName} is possible but needs ₹${result.requiredSip.toLocaleString("en-IN")}/month SIP to be 90% confident.`;
  return `${goalName} needs a ₹${result.requiredSip.toLocaleString("en-IN")}/month SIP to reach your target. Start now — time is your biggest asset.`;
}

export default router;
