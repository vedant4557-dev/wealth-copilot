import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { createServer } from "http";
import { Server as SocketServer, type Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import jwt from "jsonwebtoken";
import { redis, redisSub } from "./lib/redis.js";
import { prisma } from "./lib/prisma.js";

import aiRouter        from "./routes/ai.js";
import portfolioRouter from "./routes/portfolio.js";
import goalsRouter     from "./routes/goals.js";
import insightsRouter  from "./routes/insights.js";
import fundsRouter     from "./routes/funds.js";
import authRouter      from "./routes/auth.js";
import paymentsRouter  from "./routes/payments.js";
import navRouter       from "./routes/nav.js";

const app    = express();
const server = createServer(app);
const PORT   = Number(process.env.PORT ?? 4000);

// ─── Security middleware ──────────────────────────────────────
app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc:  ["'self'"],
        styleSrc:   ["'self'", "'unsafe-inline'"],
        imgSrc:     ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "wss:"],
      },
    },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
  })
);

app.use(
  cors({
    origin:      process.env.FRONTEND_URL ?? "http://localhost:3000",
    credentials: true,
    methods:     ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// ─── Rate limiting ────────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max:      300,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    (req) => req.ip ?? "unknown",
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max:      20,
  keyGenerator: (req) =>
    (req.headers["x-user-id"] as string) ?? req.ip ?? "unknown",
  message: { error: "Too many AI requests. Please slow down." },
});

app.use(globalLimiter);

// ─── Routes ───────────────────────────────────────────────────
app.use("/api/auth",       authRouter);
app.use("/api/payments",   paymentsRouter);
app.use("/api/nav",        navRouter);
app.use("/api/ai",         aiLimiter, aiRouter);
app.use("/api/portfolios", portfolioRouter);
app.use("/api/goals",      goalsRouter);
app.use("/api/insights",   insightsRouter);
app.use("/api/funds",      fundsRouter);

// ─── Health check ─────────────────────────────────────────────
app.get("/health", async (_req, res) => {
  const [dbOk, redisOk] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    redis.ping().then((r) => r === "PONG").catch(() => false),
  ]);
  const status = dbOk && redisOk ? 200 : 503;
  res.status(status).json({
    status: status === 200 ? "ok" : "degraded",
    db:     dbOk,
    redis:  redisOk,
    uptime: process.uptime(),
    ts:     new Date().toISOString(),
  });
});

// ─── Socket.io ────────────────────────────────────────────────
// ISSUE 3 FIX: Socket.io memory leak
// Root cause: disconnect handler only called socket.leave(user room), but
// portfolio rooms accumulated on reconnect because subscribe:portfolio had no
// corresponding cleanup, and disconnect listener was added inside the
// connection handler on every reconnect — stacking duplicate listeners.
//
// ISSUE 4 FIX: JWT refresh token sync
// Root cause: token refresh happened over HTTP but the Socket.io connection
// kept the old token in socket.data. On the next reconnect the io.use()
// middleware re-verified the token — but if the old token was still valid
// (not expired yet), the stale userId stayed. After expiry, the socket was
// silently killed with "Invalid token" and real-time updates stopped.
// Fix: accept a refresh:token event on the socket so the client can push a
// new token immediately after HTTP refresh, without needing to reconnect.

const io = new SocketServer(server, {
  cors:       { origin: process.env.FRONTEND_URL ?? "http://localhost:3000", credentials: true },
  transports: ["websocket", "polling"],
  // ISSUE 3 FIX: limit reconnection room accumulation
  connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000 },
});

io.adapter(createAdapter(redis, redisSub));

const JWT_SECRET = process.env.JWT_SECRET!;
if (!JWT_SECRET) throw new Error("JWT_SECRET env var is required");

// Auth middleware — runs on every (re)connect
io.use((socket, next) => {
  const token = socket.handshake.auth?.token as string | undefined;
  if (!token) return next(new Error("Authentication required"));

  try {
    const payload     = jwt.verify(token, JWT_SECRET) as { sub: string; exp?: number };
    socket.data.userId    = payload.sub;
    socket.data.tokenExp  = payload.exp ?? 0;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", (socket: Socket) => {
  const userId = socket.data.userId as string;

  // Join personal room
  socket.join(`user:${userId}`);

  // Track subscribed portfolio rooms for cleanup
  const subscribedPortfolios = new Set<string>();

  // ── Subscribe to portfolio NAV room ───────────────────────
  socket.on("subscribe:portfolio", (portfolioId: string) => {
    if (typeof portfolioId !== "string" || !portfolioId.match(/^[0-9a-f-]{36}$/i)) return;
    // Leave previous subscription before joining new one
    if (subscribedPortfolios.has(portfolioId)) return; // already subscribed
    socket.join(`portfolio:${portfolioId}`);
    subscribedPortfolios.add(portfolioId);
  });

  socket.on("unsubscribe:portfolio", (portfolioId: string) => {
    socket.leave(`portfolio:${portfolioId}`);
    subscribedPortfolios.delete(portfolioId);
  });

  // ISSUE 4 FIX: token refresh synchronisation
  // Client calls socket.emit("refresh:token", newAccessToken) immediately
  // after a successful HTTP /api/auth/refresh. We re-verify the new token
  // and update socket.data so real-time updates keep working.
  socket.on("refresh:token", (newToken: unknown) => {
    if (typeof newToken !== "string") return;
    try {
      const payload = jwt.verify(newToken, JWT_SECRET) as { sub: string; exp?: number };
      // Only allow refreshing for the same user — prevents session hijack
      if (payload.sub !== socket.data.userId) {
        socket.emit("auth:error", { message: "Token user mismatch" });
        socket.disconnect(true);
        return;
      }
      socket.data.tokenExp = payload.exp ?? 0;
      socket.emit("auth:refreshed", { userId: payload.sub });
    } catch {
      socket.emit("auth:error", { message: "Invalid token" });
      socket.disconnect(true);
    }
  });

  // ISSUE 3 FIX: comprehensive disconnect cleanup
  // Leave ALL rooms this socket ever joined — prevents stale room subscriptions
  // from accumulating across reconnects on long-running server processes.
  socket.on("disconnect", () => {
    socket.leave(`user:${userId}`);
    for (const portfolioId of subscribedPortfolios) {
      socket.leave(`portfolio:${portfolioId}`);
    }
    subscribedPortfolios.clear();
    // Remove all event listeners added above to free handler memory
    socket.removeAllListeners();
  });
});

// NAV broadcast — subscribed by ingestion worker via Redis pub/sub
redisSub.subscribe("nav:updated", (err) => {
  if (err) console.error("[Socket] Redis subscribe error:", err);
});
redisSub.on("message", (_channel: string, message: string) => {
  try {
    const data = JSON.parse(message);
    io.emit("nav:updated", data);
  } catch { /* malformed message */ }
});

// ─── Worker note ──────────────────────────────────────────────
// Nightly monitoring cron + BullMQ worker run in apps/api/src/worker.ts
// as a separate process (`node dist/worker.js`) — keeps compute off the
// HTTP event loop.

// ─── Error handler ────────────────────────────────────────────
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error("[Unhandled error]", err);
    res.status(500).json({
      error:   "Internal server error",
      message: process.env.NODE_ENV === "development" ? err.message : undefined,
    });
  }
);

// ─── Graceful shutdown ────────────────────────────────────────
async function shutdown() {
  console.log("Shutting down gracefully...");
  io.close();
  await prisma.$disconnect();
  await redis.quit();
  await redisSub.quit();
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT",  shutdown);

// ─── Start ────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`[API] Running on port ${PORT} in ${process.env.NODE_ENV} mode`);
});

export { io };
