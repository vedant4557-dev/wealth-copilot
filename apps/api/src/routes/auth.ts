/**
 * Auth route — merged from mf-copilot original
 * Supports both Supabase Auth (primary) and custom JWT (API clients).
 * Handles: signup, login, logout, token refresh, profile update.
 */

import { Router, type Request, type Response } from "express";
import { createClient }   from "@supabase/supabase-js";
import jwt                from "jsonwebtoken";
import { z }              from "zod";
import { prisma }         from "../lib/prisma.js";
import { authenticate }   from "../middleware/auth.js";
import { cache, TTL, cacheKey } from "../lib/redis.js";

const router  = Router();

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_KEY!
);

const JWT_SECRET = process.env.JWT_SECRET!;

// ── Schemas ───────────────────────────────────────────────────
const SignupSchema = z.object({
  email:    z.string().email(),
  password: z.string().min(8),
  name:     z.string().min(1).max(100),
});

const LoginSchema = z.object({
  email:    z.string().email(),
  password: z.string().min(1),
});

// ── POST /auth/signup ─────────────────────────────────────────
router.post("/signup", async (req: Request, res: Response) => {
  const parsed = SignupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", issues: parsed.error.issues });
  }

  const { email, password, name } = parsed.data;

  // Create Supabase user
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: { name, plan: "FREE" },
  });

  if (authError) {
    if (authError.message.includes("already registered")) {
      return res.status(409).json({ error: "Email already in use" });
    }
    return res.status(400).json({ error: authError.message });
  }

  // Create user in our DB (mirrors Supabase user)
  const user = await prisma.user.create({
    data: {
      id:    authData.user.id,
      email,
      name,
      plan:  "FREE",
    },
    select: { id: true, email: true, name: true, plan: true, createdAt: true },
  });

  // Create primary portfolio
  await prisma.portfolio.create({
    data: { userId: user.id, name: "My Portfolio", isPrimary: true },
  });

  res.status(201).json({ user });
});

// ── POST /auth/login ──────────────────────────────────────────
router.post("/login", async (req: Request, res: Response) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed" });
  }

  const { email, password } = parsed.data;

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.session) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  // Update last login
  await prisma.user.update({
    where: { id: data.user.id },
    data:  { lastLoginAt: new Date() },
  });

  // Invalidate plan cache on login to pick up any changes
  await cache.del(cacheKey.userPlan(data.user.id));

  res.json({
    accessToken:  data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt:    data.session.expires_at,
    user: {
      id:    data.user.id,
      email: data.user.email,
      name:  data.user.user_metadata?.name,
      plan:  data.user.user_metadata?.plan ?? "FREE",
    },
  });
});

// ── POST /auth/refresh ────────────────────────────────────────
router.post("/refresh", async (req: Request, res: Response) => {
  const { refreshToken } = req.body as { refreshToken?: string };
  if (!refreshToken) return res.status(400).json({ error: "refreshToken required" });

  const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken });

  if (error || !data.session) {
    return res.status(401).json({ error: "Invalid or expired refresh token" });
  }

  res.json({
    accessToken:  data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt:    data.session.expires_at,
  });
});

// ── POST /auth/logout ─────────────────────────────────────────
router.post("/logout", authenticate, async (req: Request, res: Response) => {
  await cache.del(cacheKey.userPlan(req.user!.id));
  // Supabase logout is client-side; we just clear server-side cache
  res.json({ ok: true });
});

// ── GET /auth/me ──────────────────────────────────────────────
router.get("/me", authenticate, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where:  { id: req.user!.id },
    select: { id: true, email: true, name: true, plan: true, riskProfile: true,
              kycStatus: true, avatar: true, createdAt: true },
  });
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json(user);
});

// ── PATCH /auth/me — update profile ──────────────────────────
router.patch("/me", authenticate, async (req: Request, res: Response) => {
  const UpdateSchema = z.object({
    name:        z.string().min(1).max(100).optional(),
    riskProfile: z.enum(["CONSERVATIVE","MODERATE","MODERATELY_HIGH","AGGRESSIVE","VERY_AGGRESSIVE"]).optional(),
    avatar:      z.string().url().optional(),
  });

  const parsed = UpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Validation failed", issues: parsed.error.issues });
  }

  const user = await prisma.user.update({
    where:  { id: req.user!.id },
    data:   parsed.data,
    select: { id: true, email: true, name: true, plan: true, riskProfile: true, avatar: true },
  });

  // Sync name back to Supabase metadata
  if (parsed.data.name) {
    await supabase.auth.admin.updateUserById(req.user!.id, {
      user_metadata: { name: parsed.data.name },
    });
  }

  await cache.del(cacheKey.userPlan(req.user!.id));
  res.json(user);
});

export default router;
