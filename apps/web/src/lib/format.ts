// ── Indian number formatting ───────────────────────────────────

export function formatINR(amount: number, compact = true): string {
  if (compact) {
    const abs = Math.abs(amount);
    const sign = amount < 0 ? "-" : "";
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
    return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
  }
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

export function formatPct(fraction: number, decimals = 1): string {
  return `${(fraction * 100).toFixed(decimals)}%`;
}

export function formatXirr(xirr: number): string {
  return `${(xirr * 100).toFixed(2)}% p.a.`;
}

export function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-IN", {
    day:   "numeric",
    month: "short",
    year:  "numeric",
  });
}

export function formatRelative(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const hours = diff / 36e5;
  if (hours < 1)   return "Just now";
  if (hours < 24)  return `${Math.floor(hours)}h ago`;
  const days = diff / 864e5;
  if (days < 7)    return `${Math.floor(days)}d ago`;
  return formatDate(dateStr);
}

export function formatMonths(months: number): string {
  if (months < 12)  return `${months} months`;
  const years = Math.floor(months / 12);
  const rem   = months % 12;
  return rem > 0 ? `${years}y ${rem}m` : `${years} years`;
}

export function pnlColor(value: number): string {
  if (value > 0) return "text-success";
  if (value < 0) return "text-destructive";
  return "text-muted-foreground";
}
