# Wealth Copilot

> AI-native wealth intelligence for Indian mutual fund investors.
> Bloomberg Terminal + Perplexity + Wealthfront — for Indian mutual funds.

## Architecture

```
wealth-copilot/
├── apps/
│   ├── api/          — Express backend (Node.js 20, TypeScript)
│   │   ├── src/
│   │   │   ├── lib/          — prisma.ts singleton, redis.ts
│   │   │   ├── middleware/   — auth.ts (RBAC), sanitize.ts (prompt injection guard)
│   │   │   ├── routes/       — ai.ts, portfolio.ts, goals.ts, insights.ts, funds.ts
│   │   │   ├── jobs/         — nightly-monitor.ts, montecarlo.ts, insight-detector.ts
│   │   │   └── index.ts      — Express server + Socket.io + BullMQ cron
│   │   └── prisma/
│   │       ├── schema.prisma — Full schema (Goals, Insights, WealthSnapshot, etc.)
│   │       └── pgvector.sql  — Vector extension migration for RAG
│   │
│   └── web/          — Next.js 15 App Router (React 19)
│       └── src/
│           ├── app/          — Route pages (dashboard, portfolio, goals, ai, research)
│           ├── components/   — portfolio/, goals/, ai/, ui/
│           ├── hooks/        — use-portfolio, use-insights (SWR)
│           ├── lib/          — api.ts, format.ts, utils.ts
│           └── types/        — Shared TypeScript types
│
├── packages/
│   ├── analytics/    — XIRR, Sharpe, Sortino, Monte Carlo (kept from v1)
│   └── ai/           — RAG pipeline (pgvector, hybrid retrieval, embeddings)
│
├── services/
│   ├── cas-parser/   — Python FastAPI (PDF parsing, MIME validation, auth)
│   └── ingestion/    — AMFI NAV daily ingestion (BullMQ, batch upsert)
│
└── infra/
    ├── docker-compose.yml
    └── nginx.conf
```

## Quick Start

### Prerequisites
- Node.js >= 20
- pnpm >= 9
- Docker + Docker Compose
- PostgreSQL with pgvector extension

### 1. Clone and install
```bash
git clone <repo>
cd wealth-copilot
cp .env.example .env
# Edit .env with your values
pnpm install
```

### 2. Start infrastructure
```bash
docker compose -f infra/docker-compose.yml up postgres redis -d
```

### 3. Run database migrations
```bash
pnpm db:migrate
# Then apply pgvector extension:
psql $DATABASE_URL -f apps/api/prisma/pgvector.sql
```

### 4. Start development
```bash
pnpm dev
# API:  http://localhost:4000
# Web:  http://localhost:3000
# CAS:  http://localhost:8000
```

## Key Design Decisions

### Why pgvector instead of a separate vector DB?
Zero new infra. pgvector runs as a Postgres extension — same DB, same migrations, same backups. At 100K users with ~1M knowledge chunks, pgvector with HNSW indexing handles semantic search in <50ms.

### Why BullMQ for the nightly job?
Redis-backed queues with retry, backoff, job deduplication. The nightly monitoring job processes 100K users in parallel (concurrency=20) without blowing up the Postgres connection pool. Each user job is independent — one failure doesn't affect others.

### Why streaming AI responses?
Claude takes 3–8 seconds for a 500-token response. Without streaming, users stare at a spinner. With SSE streaming, they see words appear in ~300ms. The UX difference is dramatic.

### The 10x feature: Autonomous Wealth Decisions
Every night the system runs what a Bloomberg analyst + financial advisor would do — for every user's specific portfolio. By morning, 1–3 pre-reasoned, evidence-backed insights appear in the Intelligence Feed. Users don't analyze — they approve or dismiss.

## API Routes

### Auth (merged from original — Supabase-backed)
- `POST  /api/auth/signup`
- `POST  /api/auth/login`
- `POST  /api/auth/refresh`
- `POST  /api/auth/logout`
- `GET   /api/auth/me`
- `PATCH /api/auth/me`

### Payments (merged from original — Razorpay)
- `POST /api/payments/create-subscription`
- `POST /api/payments/webhook` — unauthenticated, signature-verified
- `GET  /api/payments/subscription`
- `POST /api/payments/cancel`

### NAV (merged from original — was referenced but unbuilt)
- `GET  /api/nav/:isin`
- `POST /api/nav/bulk`
- `GET  /api/nav/:isin/history`
- `POST /api/nav/trigger-ingestion` — PRO only

### AI
- `POST /api/ai/chat` — streaming copilot (SSE)
- `GET  /api/ai/conversations` — conversation history
- `GET  /api/ai/conversations/:id`

### Portfolio
- `GET  /api/portfolios` — list portfolios
- `GET  /api/portfolios/:id/analytics` — full analytics (cached 10m)
- `GET  /api/portfolios/:id/score-history` — health score trend
- `GET  /api/portfolios/wealth-timeline` — daily snapshots (cursor-paginated)
- `POST /api/portfolios/:id/import-cas`

### Goals
- `GET    /api/goals`
- `POST   /api/goals`
- `PATCH  /api/goals/:id`
- `DELETE /api/goals/:id`
- `POST   /api/goals/simulate` — on-demand Monte Carlo

### Insights
- `GET   /api/insights` — intelligence feed (cursor-paginated)
- `GET   /api/insights/counts` — badge counts
- `PATCH /api/insights/:id/dismiss`
- `PATCH /api/insights/:id/act`

### Funds
- `GET /api/funds/:isin` — fund detail + DNA score
- `GET /api/funds/:isin/nav-history`
- `GET /api/funds/:isin/holdings`
- `GET /api/funds/screener` — PRO only, 30+ filters
- `GET /api/funds/compare?isins=ISIN1,ISIN2`

## Plan Tiers

| Feature                    | FREE | PLUS | PRO  | ELITE |
|----------------------------|------|------|------|-------|
| Portfolio analytics        | ✓    | ✓    | ✓    | ✓     |
| AI Copilot (20 msgs/day)   | ✓    | ✓    | ✓    | ✓     |
| Goals (up to 3)            | ✓    | ✓    | ✓    | ✓     |
| Intelligence Feed          | ✓    | ✓    | ✓    | ✓     |
| Fund Screener              |      | ✓    | ✓    | ✓     |
| Monte Carlo simulations    |      | ✓    | ✓    | ✓     |
| Fund DNA scores            |      | ✓    | ✓    | ✓     |
| Unlimited AI messages      |      |      | ✓    | ✓     |
| Tax optimisation           |      |      | ✓    | ✓     |
| API access                 |      |      |      | ✓     |

## Security

- JWT authentication (all routes)
- Server-side plan enforcement (no client-side gates)
- Prompt injection guard on all AI inputs
- Cross-user AI cache isolation (userId + portfolioId + message hash)
- MIME validation on CAS uploads
- PAN stored as SHA-256 hash only
- CSRF protection via SameSite cookies
- Rate limiting: 300 req/15min global, 20 AI calls/min per user
- Audit log for all PAN/KYC access

## Monitoring

The `/health` endpoint returns DB + Redis liveness. Add to your uptime monitor.

For production, set `SENTRY_DSN` and `POSTHOG_API_KEY` in `.env`.
