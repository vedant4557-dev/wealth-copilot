/**
 * Standalone worker process for the nightly monitoring job.
 * Runs separately from the API server so heavy AI/compute work
 * doesn't block HTTP request handling.
 *
 * Deploy as its own container/process: `node dist/worker.js`
 */
import "dotenv/config";
import { monitoringWorker, enqueueNightlyRun } from "./jobs/nightly-monitor.js";
import { prisma } from "./lib/prisma.js";
import { redis }  from "./lib/redis.js";
import { CronJob } from "cron";

console.log("[Worker] Nightly monitoring worker started");

// Cron: 11:30 PM IST = 18:00 UTC
new CronJob(
  "0 18 * * *",
  () => {
    console.log("[Worker] Triggering nightly monitoring run...");
    enqueueNightlyRun().catch((err) => console.error("[Worker] Enqueue failed:", err));
  },
  null,
  true,
  "UTC"
);

monitoringWorker.on("completed", (job) => {
  console.log(`[Worker] Job ${job.id} completed for user ${job.data.userId}`);
});

monitoringWorker.on("error", (err) => {
  console.error("[Worker] Worker error:", err);
});

async function shutdown() {
  console.log("[Worker] Shutting down...");
  await monitoringWorker.close();
  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT",  shutdown);
