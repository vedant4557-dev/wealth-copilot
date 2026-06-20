import { Suspense } from "react";
import { WealthSummary }     from "@/components/portfolio/wealth-summary";
import { InsightsFeed }      from "@/components/portfolio/insights-feed";
import { GoalProgressRail }  from "@/components/goals/goal-progress-rail";
import { MorningBriefing }   from "@/components/portfolio/morning-briefing";
import { SkeletonCard }      from "@/components/ui/skeleton-card";

export const metadata = { title: "Home" };

export default function DashboardPage() {
  return (
    <div className="space-y-6">
      {/* Morning briefing — the "so what" summary */}
      <Suspense fallback={<SkeletonCard className="h-28" />}>
        <MorningBriefing />
      </Suspense>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left col: wealth + goals */}
        <div className="space-y-6 lg:col-span-2">
          <Suspense fallback={<SkeletonCard className="h-48" />}>
            <WealthSummary />
          </Suspense>

          <Suspense fallback={<SkeletonCard className="h-64" />}>
            <GoalProgressRail />
          </Suspense>
        </div>

        {/* Right col: intelligence feed */}
        <div>
          <Suspense fallback={<SkeletonCard className="h-96" />}>
            <InsightsFeed />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
