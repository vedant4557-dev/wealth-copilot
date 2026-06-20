"use client";

import useSWR from "swr";
import { apiFetch }         from "@/lib/api";
import { formatINR, formatDate } from "@/lib/format";
import { cn }               from "@/lib/utils";
import type { Goal }        from "@/types";

export function GoalList() {
  const { data: goals, isLoading } = useSWR<Goal[]>(
    "goals",
    () => apiFetch("/api/goals")
  );

  if (isLoading) return <div className="skeleton h-64 rounded-lg" />;

  if (!goals?.length) {
    return (
      <div className="card py-12 text-center">
        <p className="text-sm font-medium">No goals yet</p>
        <p className="mt-1 text-[13px] text-muted-foreground max-w-xs mx-auto">
          Set a retirement, education, or house goal and get your probability score instantly.
        </p>
        <a
          href="/goals/new"
          className="mt-4 inline-flex items-center rounded-md border border-gold/30 bg-gold/5 px-4 py-2 text-sm text-gold-foreground hover:bg-gold/10"
        >
          + Create your first goal
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {goals.map((goal) => (
        <GoalRow key={goal.id} goal={goal} />
      ))}
    </div>
  );
}

function GoalRow({ goal }: { goal: Goal }) {
  const prob = goal.probabilityScore ?? 0;

  const statusColor =
    prob >= 80 ? "text-success" :
    prob >= 50 ? "text-warning" :
    "text-destructive";

  const barColor =
    prob >= 80 ? "bg-success" :
    prob >= 50 ? "bg-warning" :
    "bg-destructive";

  const monthsLeft = Math.max(
    0,
    (new Date(goal.targetDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24 * 30)
  );

  return (
    <a href={`/goals/${goal.id}`} className="card-hover block">
      <div className="flex items-start gap-4">
        {/* Probability ring */}
        <div className="shrink-0 flex flex-col items-center gap-0.5">
          <div className={cn(
            "flex h-12 w-12 items-center justify-center rounded-full border",
            prob >= 80 ? "border-success/30" : prob >= 50 ? "border-warning/30" : "border-destructive/30"
          )}>
            <span className={cn("text-sm font-mono font-medium", statusColor)}>
              {prob}%
            </span>
          </div>
          <span className="text-[9px] text-muted-foreground">on track</span>
        </div>

        {/* Details */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[13px] font-medium">{goal.name}</p>
              <p className="text-[11px] text-muted-foreground">
                Target {formatINR(goal.targetCorpus)} · {formatDate(goal.targetDate)}
                {monthsLeft > 0 && ` · ${Math.round(monthsLeft)}m left`}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] text-muted-foreground">Current</p>
              <p className="text-[13px] font-mono font-medium">{formatINR(goal.currentCorpus)}</p>
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-2 h-1 rounded-full bg-border">
            <div
              className={cn("h-full rounded-full", barColor)}
              style={{ width: `${prob}%` }}
            />
          </div>

          {/* AI narrative */}
          {goal.aiNarrative && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground line-clamp-1">
              {goal.aiNarrative}
            </p>
          )}
        </div>
      </div>

      {/* Required SIP callout */}
      {goal.requiredMonthlySip != null &&
       goal.monthlyContrib != null &&
       Number(goal.requiredMonthlySip) > Number(goal.monthlyContrib) * 1.1 && (
        <div className="mt-3 flex items-center justify-between rounded-md bg-warning/10 px-3 py-1.5">
          <p className="text-[11px] text-warning">
            Increase SIP by {formatINR(Number(goal.requiredMonthlySip) - Number(goal.monthlyContrib))}/month for 90% confidence
          </p>
          <button className="text-[11px] font-medium text-warning hover:underline">
            Adjust →
          </button>
        </div>
      )}
    </a>
  );
}
