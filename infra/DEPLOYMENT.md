# Deployment Guide

Two deployment paths are documented below. Pick based on your stage:

- **Docker Compose (self-hosted)** — for a VPS, your own server, or early-stage
  full control. Recommended for the seed/pilot phase since it runs the whole
  stack (including the nightly worker and CAS parser) as one unit.
- **Managed cloud (Vercel + Railway/Render + Supabase)** — for fastest path to
  production with zero ops, better for scaling past a few thousand users.

Both paths assume Postgres with the `pgvector` extension and Redis.

---

## Option A: Docker Compose (self-hosted)

### Prerequisites
- A Linux server (Ubuntu 22.04+ recommended), 2 vCPU / 4GB RAM minimum
- Docker + Docker Compose v2
- A domain name (for TLS) — optional for staging

### 1. Clone and configure
```bash
git clone <your-repo-url> wealth-copilot
cd wealth-copilot
cp .env.example .env
```

Edit `.env` and fill in **at minimum**:
```
POSTGRES_PASSWORD=<strong random password>
JWT_SECRET=$(openssl rand -base64 64)
INTERNAL_SERVICE_KEY=$(openssl rand -hex 32)
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...           # for RAG embeddings
SUPABASE_URL=https://...
SUPABASE_SERVICE_KEY=...
NEXT_PUBLIC_API_URL=http://your-server-ip:4000   # or https://api.yourdomain.com
```

### 2. First-time setup
```bash
# Start just the databases first
docker compose -f infra/docker-compose.yml --env-file .env up -d postgres redis

# Run the bootstrap script (migrations + pgvector + build everything)
chmod +x infra/deploy.sh
./infra/deploy.sh
```

This will:
1. Wait for Postgres to be healthy
2. Run `prisma migrate deploy`
3. Enable the `pgvector` extension and create HNSW indexes
4. Build and start all 7 services (api, worker, web, cas-parser, ingestion, nginx, + dbs)
5. Health-check the API

### 3. Verify
```bash
curl http://localhost:4000/health
# {"status":"ok","db":true,"redis":true,...}

curl http://localhost:8000/health
# {"status":"ok","version":"2.0.0"}

curl http://localhost:3000
# Next.js app
```

Visit `http://your-server-ip` (nginx proxies everything on port 80).

### 4. Going to production (TLS)
1. Get certs (Let's Encrypt via certbot, or your provider's cert)
2. Place `fullchain.pem` and `privkey.pem` in `infra/certs/`
3. Update `infra/nginx.conf` — replace `copilot.example.com` with your domain
4. Switch the nginx volume mount in `docker-compose.yml`:
   ```yaml
   nginx:
     volumes:
       - ./nginx.conf:/etc/nginx/nginx.conf:ro   # was nginx.local.conf
   ```
5. Restart: `docker compose -f infra/docker-compose.yml up -d nginx`

### 5. Ongoing operations
```bash
# View logs
docker compose -f infra/docker-compose.yml logs -f api worker

# Apply new migrations after schema changes
docker compose -f infra/docker-compose.yml run --rm api npx prisma migrate deploy

# Restart a single service after code changes
docker compose -f infra/docker-compose.yml up -d --build api

# Check the nightly worker ran
docker compose -f infra/docker-compose.yml logs worker | grep "NightlyJob"
```

### Scaling notes
- `api` can run multiple replicas (stateless) — add `deploy: replicas: 2` and
  ensure Socket.io's Redis adapter is configured (already is)
- `worker` should stay at 1 replica unless you shard by userId — BullMQ
  concurrency=20 handles ~100K users within the nightly window
- Move Postgres to a managed service (RDS, Supabase, Neon) once you exceed
  what a single server can handle — just update `DATABASE_URL`

---

## Option B: Managed cloud (Vercel + Railway + Supabase)

Best for: fastest path to a public URL, automatic scaling, zero server ops.

### 1. Database — Supabase
1. Create a project at supabase.com
2. Enable the `vector` extension: Database → Extensions → search "vector" → enable
3. Get your connection strings (`DATABASE_URL`, `DIRECT_URL`) from Settings → Database
4. Run migrations locally against it:
   ```bash
   DATABASE_URL="postgresql://...supabase..." npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
   psql "$DATABASE_URL" -f apps/api/prisma/pgvector.sql
   ```
5. Use Supabase Auth (already wired in `routes/auth.ts`) — get `SUPABASE_SERVICE_KEY`

### 2. Redis — Upstash or Railway
1. Create a Redis instance (Upstash has a generous free tier with REST + TCP)
2. Get the `REDIS_URL`

### 3. API + Worker + CAS Parser — Railway or Render
Railway is simplest for multi-service monorepos:
1. New Project → Deploy from GitHub repo
2. Add 3 services from the same repo, each with a different root/Dockerfile:
   - **api**: root `apps/api`, uses `apps/api/Dockerfile`, start command `node dist/index.js`
   - **worker**: same image, override start command to `node dist/worker.js`
   - **cas-parser**: root `services/cas-parser`, uses its Dockerfile
3. Set environment variables on each service (same `.env` values)
4. Railway auto-assigns a public URL for `api` and `cas-parser` — note these down
5. Set `CAS_PARSER_URL` on the `api` service to the cas-parser's Railway URL

### 4. Frontend — Vercel
1. Import the repo into Vercel
2. Set **Root Directory** to `apps/web`
3. Framework preset: Next.js (auto-detected)
4. Environment variables:
   ```
   NEXT_PUBLIC_API_URL=https://your-api.up.railway.app
   ```
5. Deploy — Vercel handles build, CDN, and PPR/streaming automatically

### 5. Cron — nightly monitoring
Railway's `worker` service runs continuously with its own internal cron
(`apps/api/src/worker.ts` uses `node-cron`'s `CronJob`), so no extra setup
needed — just ensure the worker service has `restart: always` equivalent
(Railway does this by default).

### Managed path cost estimate (early stage, <5K users)
| Service          | Provider  | Est. monthly |
|-------------------|-----------|---------------|
| Postgres + Auth   | Supabase  | $0–25 (free tier → Pro) |
| Redis             | Upstash   | $0–10 |
| API + Worker      | Railway   | $10–20 |
| CAS Parser        | Railway   | $5 |
| Frontend          | Vercel    | $0 (Hobby) → $20 (Pro) |
| **Total**         |           | **~$15–80/mo** |

---

## Pre-deploy checklist

- [ ] `JWT_SECRET` and `INTERNAL_SERVICE_KEY` are strong random values, not defaults
- [ ] `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are set (RAG embeddings need OpenAI)
- [ ] `pgvector` extension is enabled and HNSW index created (`pgvector.sql`)
- [ ] Razorpay webhook URL is registered in Razorpay dashboard pointing to
      `https://yourdomain.com/api/payments/webhook`
- [ ] CORS `FRONTEND_URL` in API matches your actual frontend domain
- [ ] `NEXT_PUBLIC_API_URL` in web matches your actual API domain
- [ ] Worker process is running and the nightly cron fires (check logs at ~11:30 PM IST)
- [ ] `/health` endpoint returns `db: true, redis: true`
