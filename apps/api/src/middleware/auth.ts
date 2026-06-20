import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";
import type { Plan } from "@prisma/client";

export interface AuthUser {
  id: string;
  email: string;
  plan: Plan;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET!;
if (!JWT_SECRET) throw new Error("JWT_SECRET env var is required");

// ─── Core auth ────────────────────────────────────────────────
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing authorization header" });
  }

  const token = header.slice(7);
  let payload: { sub: string; email: string };

  try {
    payload = jwt.verify(token, JWT_SECRET) as typeof payload;
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  // Check Redis cache first to avoid DB hit on every request
  const cached = await cache.get<AuthUser>(cacheKey.userPlan(payload.sub));
  if (cached) {
    req.user = cached;
    return next();
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, email: true, plan: true, planExpiresAt: true },
  });

  if (!user) return res.status(401).json({ error: "User not found" });

  // Downgrade plan if subscription expired
  const effectivePlan: Plan =
    user.planExpiresAt && user.planExpiresAt < new Date() ? "FREE" : user.plan;

  req.user = { id: user.id, email: user.email, plan: effectivePlan };
  await cache.set(cacheKey.userPlan(user.id), req.user, TTL.USER_PLAN);

  next();
}

// ─── Plan gating — SERVER-SIDE ONLY (fixes the critical bug) ──
const PLAN_HIERARCHY: Record<Plan, number> = {
  FREE: 0,
  PLUS: 1,
  PRO:  2,
  ELITE: 3,
};

export function requirePlan(minimum: Plan) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Unauthenticated" });

    const userLevel = PLAN_HIERARCHY[req.user.plan];
    const required  = PLAN_HIERARCHY[minimum];

    if (userLevel < required) {
      return res.status(403).json({
        error: "Plan upgrade required",
        requiredPlan: minimum,
        currentPlan: req.user.plan,
        upgradeUrl: "/upgrade",
      });
    }
    next();
  };
}

// Convenience shorthands
export const requirePlus  = requirePlan("PLUS");
export const requirePro   = requirePlan("PRO");
export const requireElite = requirePlan("ELITE");
