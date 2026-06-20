"use client";

import { usePortfolio } from "@/hooks/use-portfolio";
import { cn }           from "@/lib/utils";

export function OverlapMatrix() {
  const { analytics, isLoading } = usePortfolio();

  if (isLoading) return <div className="skeleton h-64 rounded-lg" />;

  const matrix = analytics?.overlapMatrix as Record<string, Record<string, number>> | null;

  if (!matrix) {
    return (
      <div className="card flex items-center justify-center h-64">
        <p className="text-[13px] text-muted-foreground">
          Overlap matrix computed nightly after CAS import.
        </p>
      </div>
    );
  }

  const funds = Object.keys(matrix);
  if (funds.length < 2) return null;

  // Short labels for the matrix
  const shortLabel = (isin: string) => {
    const holding = analytics?.holdings.find((h) => h.fundIsin === isin);
    return holding?.fundName.split(" ").slice(0, 2).join(" ") ?? isin.slice(0, 8);
  };

  const overlapColor = (val: number) => {
    if (val >= 0.6) return "bg-destructive/70 text-destructive-foreground";
    if (val >= 0.4) return "bg-warning/50 text-warning-foreground";
    if (val >= 0.2) return "bg-success/20 text-success";
    return "bg-background-subtle text-muted-foreground";
  };

  return (
    <div className="card">
      <div className="mb-3 flex items-start justify-between">
        <div>
          <h2 className="text-sm font-medium">Fund Overlap</h2>
          <p className="text-[11px] text-muted-foreground">Stock-level overlap between your funds</p>
        </div>
        <div className="flex gap-2 text-[10px]">
          <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-sm bg-destructive/70" /> &gt;60%</span>
          <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-sm bg-warning/50" /> 40–60%</span>
          <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-sm bg-success/20" /> &lt;40%</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="text-[11px]">
          <thead>
            <tr>
              <th className="w-24 pb-2" />
              {funds.map((f) => (
                <th key={f} className="pb-2 px-1 text-left font-medium text-muted-foreground max-w-[80px]">
                  <span className="block truncate">{shortLabel(f)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {funds.map((rowFund) => (
              <tr key={rowFund}>
                <td className="pr-2 py-1 text-muted-foreground truncate max-w-[96px] font-medium">
                  {shortLabel(rowFund)}
                </td>
                {funds.map((colFund) => {
                  const val = rowFund === colFund ? 1 : (matrix[rowFund]?.[colFund] ?? 0);
                  return (
                    <td key={colFund} className="p-0.5">
                      <div
                        className={cn(
                          "flex h-8 w-16 items-center justify-center rounded text-[11px] font-mono font-medium",
                          rowFund === colFund
                            ? "bg-border text-muted-foreground"
                            : overlapColor(val)
                        )}
                        title={`${shortLabel(rowFund)} ↔ ${shortLabel(colFund)}: ${Math.round(val * 100)}%`}
                      >
                        {rowFund === colFund ? "—" : `${Math.round(val * 100)}%`}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
