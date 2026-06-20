"use client";

import useSWR          from "swr";
import { apiFetch }    from "@/lib/api";
import { formatINR, formatMonths } from "@/lib/format";
import { cn }          from "@/lib/utils";
import type { Goal }   from "@/types";

export function GoalProgressRail() {
  const { data: goals, isLoading } = useSWR<Goal[]>(
    "goals",
    () => apiFetch("/api/goals")
  );

  if (isLoading) return <div className="skeleton h-36 rounded-lg" />;

  if (!goals?.length) {
    return (
      <div className="card flex items-center justify-between">
        <div>
          <p className="text-sm font-medium">No goals yet</p>
          <p className="text-[13px] text-muted-foreground">
            Set a goal and get your retirement probability score.
          </p>
        </div>
        <a
          href="/goals/new"
          className="rounded-md border border-gold/30 bg-gold/5 px-3 py-1.5 text-sm text-gold-foreground hover:bg-gold/10"
        >
          + Add goal
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Goals</h2>
        <a href="/goals" className="text-[12px] text-muted-foreground hover:text-foreground">
          View all →
        </a>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {goals.slice(0, 6).map((goal) => (
          <GoalCard key={goal.id} goal={goal} />
        ))}
      </div>
    </div>
  );
}

function GoalCard({ goal }: { goal: Goal }) {
  const probability = goal.probabilityScore ?? 0;
  const monthsLeft  = Math.max(
    0,
    (new Date(goal.targetDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24 * 30)
  );

  const barColor =
    probability >= 80 ? "bg-success" :
    probability >= 50 ? "bg-warning" :
    "bg-destructive";

  const statusText =
    probability >= 90 ? "On track" :
    probability >= 70 ? "At risk" :
    probability >= 50 ? "Needs attention" :
    "Off track";

  const statusColor =
    probability >= 90 ? "text-success" :
    probability >= 70 ? "text-warning" :
    probability >= 50 ? "text-warning" :
    "text-destructive";

  return (
    <a href={`/goals/${goal.id}`} className="card-hover block">
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <p className="truncate text-[13px] font-medium">{goal.name}</p>
          <p className="text-[11px] text-muted-foreground">
            {formatINR(goal.targetCorpus)} · {formatMonths(Math.round(monthsLeft))} left
          </p>
        </div>
        <div className="ml-2 text-right shrink-0">
          <p className="text-lg font-mono font-medium">{probability}%</p>
          <p className={cn("text-[10px] font-medium", statusColor)}>{statusText}</p>
        </div>
      </div>

      {/* Progress bar */}
      <div className="mt-3 h-1.5 rounded-full bg-border">
        <div
          className={cn("h-full rounded-full transition-all", barColor)}
          style={{ width: `${probability}%` }}
        />
      </div>

      {/* AI narrative */}
      {goal.aiNarrative && (
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground line-clamp-2">
          {goal.aiNarrative}
        </p>
      )}
    </a>
  );
}
