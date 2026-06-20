"use client";

import { useState, useCallback } from "react";
import { useInsights }       from "@/hooks/use-insights";
import { cn }                from "@/lib/utils";
import { Button }            from "@/components/ui/button";
import { Badge }             from "@/components/ui/badge";
import type { Insight }      from "@/types";

const SEVERITY_STYLES = {
  CRITICAL: "insight-critical",
  WARNING:  "insight-warning",
  INFO:     "insight-info",
} as const;

const SEVERITY_BADGE = {
  CRITICAL: "badge-critical",
  WARNING:  "badge-warning",
  INFO:     "badge-info",
} as const;

const ACTION_LABELS: Record<string, string> = {
  REBALANCE:    "Rebalance →",
  REVIEW:       "Review →",
  INCREASE_SIP: "Adjust SIP →",
  SWITCH:       "Compare funds →",
};

export function InsightsFeed() {
  const { insights, counts, dismiss, act, isLoading } = useInsights();
  const [expanded, setExpanded] = useState<string | null>(null);

  const handleAct = useCallback(
    async (insight: Insight) => {
      await act(insight.id);
      // Navigate based on actionType
      if (insight.actionType === "REBALANCE" || insight.actionType === "REVIEW") {
        window.location.href = "/portfolio";
      } else if (insight.actionType === "INCREASE_SIP") {
        window.location.href = "/goals";
      } else if (insight.actionType === "SWITCH") {
        window.location.href = `/research?compare=${insight.affectedIsins.join(",")}`;
      }
    },
    [act]
  );

  if (isLoading) {
    return (
      <div className="space-y-3">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="skeleton h-16 rounded-lg" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium">Intelligence Feed</h2>
          <p className="text-[11px] text-muted-foreground">
            Updated overnight · {counts.total} active
          </p>
        </div>
        <div className="flex gap-1.5">
          {counts.CRITICAL > 0 && (
            <span className="badge-critical">{counts.CRITICAL} critical</span>
          )}
          {counts.WARNING > 0 && (
            <span className="badge-warning">{counts.WARNING}</span>
          )}
        </div>
      </div>

      {/* Feed */}
      {insights.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">
            All clear — no insights today. Your portfolio is healthy.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {insights.map((insight) => (
            <InsightCard
              key={insight.id}
              insight={insight}
              isExpanded={expanded === insight.id}
              onToggle={() => setExpanded(expanded === insight.id ? null : insight.id)}
              onDismiss={() => dismiss(insight.id)}
              onAct={() => handleAct(insight)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function InsightCard({
  insight,
  isExpanded,
  onToggle,
  onDismiss,
  onAct,
}: {
  insight: Insight;
  isExpanded: boolean;
  onToggle: () => void;
  onDismiss: () => void;
  onAct: () => void;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border p-3 transition-all duration-150",
        SEVERITY_STYLES[insight.severity]
      )}
    >
      {/* Top row */}
      <div
        className="flex cursor-pointer items-start justify-between gap-2"
        onClick={onToggle}
      >
        <div className="flex-1">
          <span className={cn("mb-1 block", SEVERITY_BADGE[insight.severity])}>
            {insight.severity}
          </span>
          <p className="text-sm font-medium leading-snug">{insight.headline}</p>
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onDismiss(); }}
          className="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Dismiss"
        >
          ×
        </button>
      </div>

      {/* Expanded detail */}
      {isExpanded && insight.detail && (
        <div className="mt-2 space-y-2">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {insight.detail}
          </p>
          {insight.actionType && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={onAct}>
                {ACTION_LABELS[insight.actionType] ?? "Take action →"}
              </Button>
              <Button size="sm" variant="ghost" onClick={onDismiss}>
                Dismiss
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
