/**
 * AMFI NAV Ingestion Service — production hardened
 * Downloads daily NAV, batch-upserts, invalidates cache, pub/sub broadcast.
 */
import "dotenv/config";
import { Queue, Worker } from "bullmq";
import { PrismaClient }  from "@prisma/client";
import Redis             from "ioredis";
import { CronJob }       from "cron";

const prisma = new PrismaClient();
const redis  = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");

const AMFI_NAV_URL = "https://www.amfiindia.com/spages/NAVAll.txt";
const QUEUE_NAME   = "amfi-ingestion";
const BATCH_SIZE   = 500;

const ingestionQueue = new Queue(QUEUE_NAME, {
  connection: redis,
  defaultJobOptions: {
    attempts: 3, backoff: { type: "exponential", delay: 30_000 },
    removeOnComplete: { count: 50 }, removeOnFail: { count: 20 },
  },
});

// 8 PM IST = 14:30 UTC
new CronJob("30 14 * * *", async () => {
  console.log("[AMFI] Enqueuing daily NAV ingestion...");
  await ingestionQueue.add("ingest-nav", { date: new Date().toISOString() });
}, null, true, "UTC");

const worker = new Worker(QUEUE_NAME, async () => {
  const startedAt = Date.now();
  let recordsIn = 0, recordsOut = 0, errorMsg: string | null = null;
  try {
    const raw = await fetchNavFile();
    const rows = parseNavFile(raw);
    recordsIn = rows.length;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      await upsertBatch(rows.slice(i, i + BATCH_SIZE));
      recordsOut += Math.min(BATCH_SIZE, rows.length - i);
    }
    await redis.publish("nav:updated", JSON.stringify({ date: new Date().toISOString().split("T")[0], count: recordsOut }));
    const navKeys = await redis.keys("nav:latest:*");
    if (navKeys.length) await redis.del(...navKeys);
    console.log(`[AMFI] Done. ${recordsOut}/${recordsIn} upserted.`);
  } catch (err: any) {
    errorMsg = err.message;
    throw err;
  } finally {
    await prisma.ingestionLog.create({
      data: { source: "AMFI_NAV", status: errorMsg ? "error" : "success",
              recordsIn, recordsOut, errorMsg, finishedAt: new Date(),
              durationMs: Date.now() - startedAt },
    });
  }
}, { connection: redis, concurrency: 1 });

worker.on("failed", (_job, err) => console.error("[AMFI] Job failed:", err.message));

async function fetchNavFile(): Promise<string> {
  const res = await fetch(AMFI_NAV_URL, {
    headers: { "User-Agent": "WealthCopilot/2.0" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`AMFI HTTP ${res.status}`);
  return res.text();
}

interface NavRow { amfiCode: number; isin: string; name: string; nav: number; navDate: Date; }

function parseNavFile(raw: string): NavRow[] {
  const MONTH: Record<string, string> = {
    jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",
    jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12",
  };
  function parseDate(s: string): Date | null {
    const m1 = s.trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
    if (m1) return new Date(`${m1[3]}-${MONTH[m1[2].toLowerCase()]}-${m1[1]}`);
    const m2 = s.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m2) return new Date(`${m2[3]}-${m2[2]}-${m2[1]}`);
    return null;
  }
  const rows: NavRow[] = [];
  for (const line of raw.split("\n")) {
    const [codeStr, isinG, isinD, name, navStr, dateStr] = line.split(";").map(c => c.trim());
    const amfiCode = parseInt(codeStr, 10);
    const nav      = parseFloat(navStr);
    if (isNaN(amfiCode) || isNaN(nav) || nav <= 0) continue;
    const isin = (isinG || isinD || "").trim();
    if (!isin || isin === "-") continue;
    const navDate = parseDate(dateStr);
    if (!navDate) continue;
    rows.push({ amfiCode, isin, name: (name||"").trim(), nav, navDate });
  }
  return rows;
}

async function upsertBatch(rows: NavRow[]): Promise<void> {
  const isins   = rows.map(r => r.isin);
  const codes   = rows.map(r => r.amfiCode);
  const names   = rows.map(r => r.name);
  const navs    = rows.map(r => r.nav);
  const dates   = rows.map(r => r.navDate.toISOString().split("T")[0]);
  await prisma.$transaction([
    prisma.$executeRaw`
      INSERT INTO funds (isin, amfi_code, name, category, created_at, updated_at)
      SELECT unnest(${isins}::text[]), unnest(${codes}::int[]),
             unnest(${names}::text[]), 'Unknown', NOW(), NOW()
      ON CONFLICT (isin) DO UPDATE SET amfi_code=EXCLUDED.amfi_code, name=EXCLUDED.name, updated_at=NOW()`,
    prisma.$executeRaw`
      INSERT INTO nav_history (fund_isin, nav_date, nav, created_at)
      SELECT unnest(${isins}::text[]), unnest(${dates}::date[]),
             unnest(${navs}::numeric[]), NOW()
      ON CONFLICT (fund_isin, nav_date) DO UPDATE SET nav=EXCLUDED.nav`,
  ]);
}

async function shutdown() {
  await worker.close(); await prisma.$disconnect(); await redis.quit(); process.exit(0);
}
process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
console.log("[AMFI Ingestion] Started. Cron runs at 8 PM IST.");
