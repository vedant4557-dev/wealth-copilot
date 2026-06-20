"use client";

import { usePortfolio } from "@/hooks/use-portfolio";
import { useInsights }  from "@/hooks/use-insights";
import { formatINR, formatPct } from "@/lib/format";
import { cn }           from "@/lib/utils";

export function MorningBriefing() {
  const { analytics }      = usePortfolio();
  const { insights, counts } = useInsights();

  const greeting = getGreeting();
  const critical  = insights.filter((i) => i.severity === "CRITICAL").slice(0, 1)[0];

  return (
    <div className="rounded-lg border border-gold/20 bg-gold/5 px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-gold-foreground/70">
            {greeting}
          </p>
          <p className="mt-1 text-sm leading-relaxed">
            {buildBriefingText(analytics, counts, critical)}
          </p>
        </div>

        {counts.total > 0 && (
          <div className="flex shrink-0 flex-col items-end gap-1">
            {counts.CRITICAL > 0 && (
              <span className="badge-critical">{counts.CRITICAL} critical</span>
            )}
            {counts.WARNING > 0 && (
              <span className="badge-warning">{counts.WARNING} warnings</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function buildBriefingText(
  analytics: any,
  counts: { total: number; CRITICAL: number; WARNING: number },
  critical: any
): string {
  if (!analytics) {
    return "Import your CAS statement to activate your AI wealth copilot.";
  }

  const parts: string[] = [];

  // Portfolio position
  const pnlDirection = analytics.pnl >= 0 ? "up" : "down";
  parts.push(
    `Your portfolio is ${pnlDirection} ${formatINR(Math.abs(analytics.pnl))} (${formatPct(Math.abs(analytics.pnlPct))}) overall.`
  );

  // Top critical insight
  if (critical) {
    parts.push(critical.headline);
  } else if (counts.total === 0) {
    parts.push("No alerts today — your portfolio looks healthy.");
  }

  // Call to action
  if (counts.total > 1) {
    parts.push(`Review ${counts.total} insights in your feed.`);
  }

  return parts.join(" ");
}
