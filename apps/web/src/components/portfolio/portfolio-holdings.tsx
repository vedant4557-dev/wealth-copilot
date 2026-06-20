"use client";

import { usePortfolio }                from "@/hooks/use-portfolio";
import { formatINR, formatPct, pnlColor } from "@/lib/format";
import { cn }                          from "@/lib/utils";

export function PortfolioHoldings() {
  const { analytics, isLoading } = usePortfolio();

  if (isLoading) return <div className="skeleton h-80 rounded-lg" />;
  if (!analytics?.holdings.length) return null;

  const sorted = [...analytics.holdings].sort((a, b) => b.currentValue - a.currentValue);

  return (
    <div className="card">
      <h2 className="mb-4 text-sm font-medium">Holdings</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-border">
              {["Fund", "Category", "Value", "Invested", "P&L", "Weight", "Expense"].map((h) => (
                <th
                  key={h}
                  className="pb-2 text-left font-medium text-[11px] uppercase tracking-wider text-muted-foreground"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sorted.map((h) => (
              <tr key={h.fundIsin} className="group hover:bg-background-subtle transition-colors">
                <td className="py-3 pr-4">
                  <div>
                    <p className="font-medium leading-snug line-clamp-1">{h.fundName}</p>
                    <p className="text-[11px] text-muted-foreground font-mono">{h.fundIsin}</p>
                  </div>
                </td>
                <td className="py-3 pr-4">
                  <span className="rounded-full bg-background px-2 py-0.5 text-[11px] border border-border">
                    {h.category.replace("Equity - ", "").replace("Debt - ", "")}
                  </span>
                </td>
                <td className="py-3 pr-4 font-mono">{formatINR(h.currentValue)}</td>
                <td className="py-3 pr-4 font-mono text-muted-foreground">{formatINR(h.investedAmount)}</td>
                <td className={cn("py-3 pr-4 font-mono", pnlColor(h.pnl))}>
                  {h.pnl >= 0 ? "+" : ""}{formatINR(h.pnl)}
                  <span className="ml-1 text-[11px]">({formatPct(h.pnlPct)})</span>
                </td>
                <td className="py-3 pr-4">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-16 rounded-full bg-border">
                      <div
                        className="h-full rounded-full bg-gold/60"
                        style={{ width: `${Math.min(h.weightPct, 100)}%` }}
                      />
                    </div>
                    <span className="font-mono text-[12px]">{h.weightPct.toFixed(1)}%</span>
                  </div>
                </td>
                <td className="py-3 text-muted-foreground font-mono">
                  {h.expenseRatio != null ? `${h.expenseRatio.toFixed(2)}%` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
