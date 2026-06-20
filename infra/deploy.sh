#!/usr/bin/env bash
# Deployment bootstrap script.
# Run once after `docker compose up -d postgres redis` to set up the database.
#
# Usage: ./infra/deploy.sh

set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found. Copy .env.example to .env and fill in values first."
  exit 1
fi

echo "==> Loading environment..."
set -a
source .env
set +a

echo "==> Waiting for Postgres to be healthy..."
until docker compose -f infra/docker-compose.yml exec -T postgres pg_isready -U "${POSTGRES_USER:-wc}" >/dev/null 2>&1; do
  sleep 1
done
echo "    Postgres is ready."

echo "==> Running Prisma migrations..."
docker compose -f infra/docker-compose.yml run --rm api npx prisma migrate deploy --schema=./prisma/schema.prisma

echo "==> Enabling pgvector extension..."
docker compose -f infra/docker-compose.yml exec -T postgres \
  psql -U "${POSTGRES_USER:-wc}" -d wealthcopilot -f /dev/stdin < apps/api/prisma/pgvector.sql

echo "==> Building and starting all services..."
docker compose -f infra/docker-compose.yml up -d --build

echo "==> Waiting for API health check..."
for i in {1..30}; do
  if curl -sf http://localhost:4000/health >/dev/null; then
    echo "    API is healthy."
    break
  fi
  sleep 2
done

echo ""
echo "Deployment complete."
echo "  Web:        http://localhost:3000"
echo "  API:        http://localhost:4000"
echo "  CAS Parser: http://localhost:8000"
echo ""
echo "Next steps:"
echo "  - Seed fund master data:  docker compose -f infra/docker-compose.yml exec ingestion node dist/seed.js"
echo "  - Check logs:              docker compose -f infra/docker-compose.yml logs -f api worker"
