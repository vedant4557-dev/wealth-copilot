# apps/api/Dockerfile
# Multi-stage build for the Express API

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.1.0 --activate
WORKDIR /app

# ── Dependencies ────────────────────────────────────────────
FROM base AS deps
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/analytics/package.json packages/analytics/package.json
COPY packages/ai/package.json packages/ai/package.json
RUN pnpm install --frozen-lockfile

# ── Build ────────────────────────────────────────────────────
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY . .
RUN pnpm --filter @wealth-copilot/api prisma generate
RUN pnpm --filter @wealth-copilot/api build

# ── Runtime ──────────────────────────────────────────────────
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -g 1001 -S nodejs && adduser -S apiuser -u 1001

COPY --from=builder /app/apps/api/dist          ./dist
COPY --from=builder /app/apps/api/node_modules  ./node_modules
COPY --from=builder /app/apps/api/package.json  ./package.json
COPY --from=builder /app/apps/api/prisma        ./prisma
COPY --from=builder /app/node_modules/.prisma   ./node_modules/.prisma

RUN apk add --no-cache curl

USER apiuser
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
  CMD curl -f http://localhost:4000/health || exit 1

CMD ["node", "dist/index.js"]
