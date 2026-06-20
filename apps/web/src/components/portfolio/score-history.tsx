"use client";

import { usePortfolio, useScoreHistory } from "@/hooks/use-portfolio";
import { formatINR }                     from "@/lib/format";

export function ScoreHistory() {
  const { primaryPortfolioId } = usePortfolio();
  const { data, isLoading }    = useScoreHistory(primaryPortfolioId, 90);

  if (isLoading) return <div className="skeleton h-64 rounded-lg" />;

  const scores: Array<{ scoreDate: string; healthScore: number | null; totalValue: number | null }> =
    data?.scores ?? data ?? [];

  if (!scores.length) {
    return (
      <div className="card flex h-64 items-center justify-center">
        <p className="text-[13px] text-muted-foreground">Health history builds after first overnight run.</p>
      </div>
    );
  }

  const maxScore = 100;
  const maxValue = Math.max(...scores.map((s) => Number(s.totalValue ?? 0)));
  const width    = 100 / scores.length;

  // SVG sparkline path for portfolio value
  const valuePoints = scores.map((s, i) => {
    const x = (i / (scores.length - 1)) * 100;
    const y = 100 - ((Number(s.totalValue ?? 0) / maxValue) * 85);
    return `${x},${y}`;
  });

  const latestScore  = scores[scores.length - 1];
  const earliestScore = scores[0];
  const scoreDelta   = (latestScore.healthScore ?? 0) - (earliestScore.healthScore ?? 0);

  return (
    <div className="card h-64">
      <div className="mb-3 flex items-start justify-between">
        <div>
          <h2 className="text-sm font-medium">Portfolio Health (90d)</h2>
          <p className="text-[11px] text-muted-foreground">Computed nightly</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-mono font-medium">{latestScore.healthScore ?? "—"}</p>
          {scoreDelta !== 0 && (
            <p className={`text-[11px] ${scoreDelta > 0 ? "text-success" : "text-destructive"}`}>
              {scoreDelta > 0 ? "+" : ""}{scoreDelta} vs 90d ago
            </p>
          )}
        </div>
      </div>

      {/* SVG sparkline */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="h-32 w-full"
      >
        {/* Value line */}
        <polyline
          points={valuePoints.join(" ")}
          fill="none"
          stroke="hsl(43 89% 54% / 0.6)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        {/* Area fill */}
        <polygon
          points={`0,100 ${valuePoints.join(" ")} 100,100`}
          fill="hsl(43 89% 54% / 0.08)"
        />

        {/* Health score dots */}
        {scores.map((s, i) => {
          if (!s.healthScore) return null;
          const x = (i / (scores.length - 1)) * 100;
          const y = 100 - (s.healthScore / maxScore) * 85;
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r="1.5"
              fill={s.healthScore >= 75 ? "hsl(142 69% 42%)" : s.healthScore >= 50 ? "hsl(38 92% 50%)" : "hsl(0 75% 51%)"}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>

      {/* Legend */}
      <div className="mt-2 flex gap-4 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 bg-gold/60" /> Portfolio value
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2 rounded-full bg-success" /> Health score
        </span>
      </div>
    </div>
  );
}
