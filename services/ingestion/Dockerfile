# services/ingestion/Dockerfile
FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.1.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
COPY services/ingestion/package.json services/ingestion/package.json
RUN pnpm install --frozen-lockfile --filter @wealth-copilot/ingestion

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/services/ingestion/node_modules ./services/ingestion/node_modules
COPY services/ingestion ./services/ingestion
COPY apps/api/prisma ./apps/api/prisma
RUN cd services/ingestion && npx prisma generate --schema=../../apps/api/prisma/schema.prisma
RUN pnpm --filter @wealth-copilot/ingestion build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup -g 1001 -S nodejs && adduser -S worker -u 1001

COPY --from=builder /app/services/ingestion/dist          ./dist
COPY --from=builder /app/services/ingestion/node_modules  ./node_modules
COPY --from=builder /app/services/ingestion/package.json  ./package.json
COPY --from=builder /app/node_modules/.prisma             ./node_modules/.prisma

USER worker
CMD ["node", "dist/index.js"]
