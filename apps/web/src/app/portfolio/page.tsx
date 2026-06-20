import { Suspense }          from "react";
import { PortfolioHoldings } from "@/components/portfolio/portfolio-holdings";
import { OverlapMatrix }     from "@/components/portfolio/overlap-matrix";
import { ScoreHistory }      from "@/components/portfolio/score-history";
import { WealthSummary }     from "@/components/portfolio/wealth-summary";
import { SkeletonCard }      from "@/components/ui/skeleton-card";

export const metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-xl font-medium">Portfolio</h1>
        <p className="text-[13px] text-muted-foreground">
          Real-time analytics computed from your CAS data.
        </p>
      </div>

      <Suspense fallback={<SkeletonCard className="h-48" />}>
        <WealthSummary />
      </Suspense>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Suspense fallback={<SkeletonCard className="h-64" />}>
          <ScoreHistory />
        </Suspense>
        <Suspense fallback={<SkeletonCard className="h-64" />}>
          <OverlapMatrix />
        </Suspense>
      </div>

      <Suspense fallback={<SkeletonCard className="h-96" />}>
        <PortfolioHoldings />
      </Suspense>
    </div>
  );
}
