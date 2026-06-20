import { Suspense }         from "react";
import { GoalList }         from "@/components/goals/goal-list";
import { GoalSimulator }    from "@/components/goals/goal-simulator";
import { SkeletonCard }     from "@/components/ui/skeleton-card";

export const metadata = { title: "Goals" };

export default function GoalsPage() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-serif text-xl font-medium">Goal Planning</h1>
          <p className="text-[13px] text-muted-foreground">
            Every rupee mapped to a goal. Updated nightly with new NAVs.
          </p>
        </div>
        <a
          href="/goals/new"
          className="rounded-md border border-gold/30 bg-gold/5 px-3 py-1.5 text-sm text-gold-foreground hover:bg-gold/10"
        >
          + New goal
        </a>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Suspense fallback={<SkeletonCard className="h-64" />}>
            <GoalList />
          </Suspense>
        </div>
        <div>
          <Suspense fallback={<SkeletonCard className="h-64" />}>
            <GoalSimulator />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
