import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { createServer } from "http";
import { Server as SocketServer } from "socket.io";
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
        defaultSrc:  ["'self'"],
        scriptSrc:   ["'self'"],
        styleSrc:    ["'self'", "'unsafe-inline'"],
        imgSrc:      ["'self'", "data:", "https:"],
        connectSrc:  ["'self'", "wss:"],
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
  windowMs: 15 * 60 * 1000, // 15 min
  max:      300,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator:    (req) => req.ip ?? "unknown",
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 min
  max:      20,          // 20 AI calls/min per IP
  keyGenerator: (req) =>
    (req.headers["x-user-id"] as string) ?? req.ip ?? "unknown",
  message: { error: "Too many AI requests. Please slow down." },
});

app.use(globalLimiter);

// ─── Routes ───────────────────────────────────────────────────
app.use("/api/auth",      authRouter);
app.use("/api/payments",  paymentsRouter); // webhook inside is unauthenticated by design
app.use("/api/nav",       navRouter);
app.use("/api/ai",        aiLimiter, aiRouter);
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

// ─── Socket.io — real-time NAV broadcasts ─────────────────────
const io = new SocketServer(server, {
  cors:      { origin: process.env.FRONTEND_URL ?? "http://localhost:3000", credentials: true },
  transports: ["websocket", "polling"],
});

// Multi-instance adapter via Redis
io.adapter(createAdapter(redis, redisSub));

// Auth middleware for Socket.io (fixed: no inline require())
const JWT_SECRET = process.env.JWT_SECRET!;

io.use((socket, next) => {
  const token = socket.handshake.auth?.token as string | undefined;
  if (!token) return next(new Error("Authentication required"));

  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub: string };
    socket.data.userId = payload.sub;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", (socket) => {
  const userId = socket.data.userId as string;
  socket.join(`user:${userId}`);

  // Subscribe to user's personalised NAV room
  socket.on("subscribe:portfolio", (portfolioId: string) => {
    socket.join(`portfolio:${portfolioId}`);
  });

  socket.on("disconnect", () => {
    socket.leave(`user:${userId}`);
  });
});

// NAV broadcast: called by ingestion service after AMFI update
// redis.subscribe("nav:updated", (message) => {
//   const { isin, nav, date } = JSON.parse(message);
//   io.emit("nav:updated", { isin, nav, date });
// });

// ─── Note ─────────────────────────────────────────────────────
// The nightly monitoring cron and BullMQ worker run in a SEPARATE
// process (apps/api/src/worker.ts → `node dist/worker.js`).
// This keeps heavy AI/compute jobs from blocking HTTP request handling.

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
  await prisma.$disconnect();
  await redis.quit();
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT",  shutdown);

// ─── Start ────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`[API] Running on port ${PORT} in ${process.env.NODE_ENV} mode`);
});

export { io };
