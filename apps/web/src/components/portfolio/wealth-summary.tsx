"use client";

import { usePortfolio, useWealthTimeline } from "@/hooks/use-portfolio";
import { formatINR, formatPct, formatXirr } from "@/lib/format";
import { cn } from "@/lib/utils";

export function WealthSummary() {
  const { analytics, isLoading } = usePortfolio();

  if (isLoading) {
    return <div className="skeleton h-48 rounded-lg" />;
  }

  if (!analytics) {
    return (
      <div className="card flex items-center justify-center py-8">
        <div className="text-center">
          <p className="text-sm font-medium">No portfolio data yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Import your CAS statement to get started.
          </p>
          <a
            href="/portfolio/import"
            className="mt-3 inline-flex items-center text-[13px] text-gold-foreground underline-offset-4 hover:underline"
          >
            Import CAS →
          </a>
        </div>
      </div>
    );
  }

  const isPnlPositive = analytics.pnl >= 0;

  return (
    <div className="card space-y-4">
      {/* Hero numbers */}
      <div className="flex items-start justify-between">
        <div>
          <p className="label">Current value</p>
          <p className="num-xl mt-1">{formatINR(analytics.totalValue)}</p>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={cn(
                "text-sm font-medium",
                isPnlPositive ? "value-positive" : "value-negative"
              )}
            >
              {isPnlPositive ? "+" : ""}{formatINR(analytics.pnl)} ({formatPct(analytics.pnlPct)})
            </span>
            <span className="text-[12px] text-muted-foreground">all-time</span>
          </div>
        </div>

        {/* Health score ring */}
        {analytics.healthScore != null && (
          <HealthScoreRing score={analytics.healthScore} />
        )}
      </div>

      {/* Key metrics grid */}
      <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
        <Metric
          label="Invested"
          value={formatINR(analytics.totalInvested)}
        />
        <Metric
          label="XIRR"
          value={analytics.xirr != null ? formatXirr(analytics.xirr) : "—"}
          positive={analytics.xirr != null ? analytics.xirr > 0.08 : undefined}
        />
        <Metric
          label="Sharpe"
          value={analytics.sharpe != null ? analytics.sharpe.toFixed(2) : "—"}
          positive={analytics.sharpe != null ? analytics.sharpe > 1 : undefined}
        />
        <Metric
          label="Max drawdown"
          value={analytics.maxDrawdown != null ? formatPct(analytics.maxDrawdown) : "—"}
          positive={analytics.maxDrawdown != null ? analytics.maxDrawdown > -0.15 : undefined}
        />
      </div>

      {/* Fund count + last updated */}
      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
        <span>{analytics.holdings.length} funds</span>
        {analytics.lastUpdated && (
          <span>
            Updated {new Date(analytics.lastUpdated).toLocaleDateString("en-IN", {
              day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
            })}
          </span>
        )}
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  positive,
}: {
  label:     string;
  value:     string;
  positive?: boolean;
}) {
  return (
    <div>
      <p className="label">{label}</p>
      <p
        className={cn(
          "num-md mt-1",
          positive === true  && "value-positive",
          positive === false && "value-negative"
        )}
      >
        {value}
      </p>
    </div>
  );
}

function HealthScoreRing({ score }: { score: number }) {
  const color =
    score >= 75 ? "text-success" :
    score >= 50 ? "text-warning" :
    "text-destructive";

  const label =
    score >= 75 ? "Healthy" :
    score >= 50 ? "Fair" :
    "Needs attention";

  return (
    <div className="flex flex-col items-center gap-1">
      <div
        className={cn(
          "flex h-14 w-14 items-center justify-center rounded-full border-2",
          score >= 75 ? "border-success/30" :
          score >= 50 ? "border-warning/30" :
          "border-destructive/30"
        )}
      >
        <span className={cn("text-lg font-mono font-medium", color)}>
          {score}
        </span>
      </div>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}
