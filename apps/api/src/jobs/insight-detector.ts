/**
 * Insight Detector
 * Analyses portfolio state and produces typed, actionable insights.
 * Called by the nightly monitoring job for every active user.
 *
 * Each insight = headline + detail + optional action button payload.
 * Severity levels: INFO → WARNING → CRITICAL
 */

import type { Goal, InsightType, Severity } from "@prisma/client";

export interface HoldingState {
  fundIsin:  string;
  fundName:  string;
  category:  string;
  value:     number;
  invested:  number;
  weightPct: number;
  xirr:      number | null;
}

export interface PreviousScore {
  healthScore:   number | null;
  totalValue:    number | null;
  overlapMatrix: unknown;
}

export interface DetectInsightsInput {
  userId:       string;
  portfolioId:  string;
  holdings:     HoldingState[];
  healthScore:  number;
  previousScore: PreviousScore | null;
  goals:        Goal[];
  totalValue:   number;
  portfolioXirr: number | null;
}

export interface InsightPayload {
  userId:          string;
  insightType:     InsightType;
  severity:        Severity;
  headline:        string;
  detail:          string;
  actionType?:     string;
  actionPayload?:  object;
  affectedIsins:   string[];
  affectedGoalIds: string[];
  expiresAt?:      Date;
}

// ─── Overlap computation (Jaccard similarity on stock holdings) ──
// In production this queries fund_holdings from DB.
// Here we estimate from category for cases where holding data isn't yet loaded.
function estimateOverlap(catA: string, catB: string): number {
  if (catA === catB) return 0.55; // same category → typical overlap
  if (
    (catA.includes("Large") && catB.includes("Flexi")) ||
    (catB.includes("Large") && catA.includes("Flexi"))
  )
    return 0.45;
  return 0.15; // different categories → low overlap
}

// ─── Main detector ────────────────────────────────────────────
export async function detectInsights(
  input: DetectInsightsInput
): Promise<InsightPayload[]> {
  const insights: InsightPayload[] = [];
  const {
    userId,
    portfolioId,
    holdings,
    healthScore,
    previousScore,
    goals,
    totalValue,
    portfolioXirr,
  } = input;

  if (!holdings.length) return [];

  // ── 1. Health score drop ─────────────────────────────────────
  if (
    previousScore?.healthScore != null &&
    healthScore < previousScore.healthScore - 10
  ) {
    insights.push({
      userId,
      insightType:     "DRAWDOWN",
      severity:        healthScore < 50 ? "CRITICAL" : "WARNING",
      headline:        `Portfolio health dropped from ${previousScore.healthScore} to ${healthScore}`,
      detail:          `Your portfolio health score fell ${previousScore.healthScore - healthScore} points. Key drivers: concentration risk or recent underperformance. Review your fund allocation.`,
      actionType:      "REVIEW",
      actionPayload:   { portfolioId },
      affectedIsins:   holdings.map((h) => h.fundIsin),
      affectedGoalIds: [],
      expiresAt:       daysFromNow(7),
    });
  }

  // ── 2. Concentration risk ────────────────────────────────────
  const heavy = holdings.filter((h) => h.weightPct > 40);
  for (const h of heavy) {
    insights.push({
      userId,
      insightType:   "CONCENTRATION",
      severity:      h.weightPct > 60 ? "CRITICAL" : "WARNING",
      headline:      `${shortName(h.fundName)} is ${h.weightPct.toFixed(0)}% of your portfolio`,
      detail:        `A single fund exceeding 40% creates concentration risk. If this fund underperforms, your entire portfolio suffers. Consider rebalancing to cap any single fund at 30%.`,
      actionType:    "REBALANCE",
      actionPayload: { fromIsin: h.fundIsin, targetWeight: 30 },
      affectedIsins: [h.fundIsin],
      affectedGoalIds: [],
      expiresAt:     daysFromNow(14),
    });
  }

  // ── 3. Fund overlap detection ────────────────────────────────
  for (let i = 0; i < holdings.length; i++) {
    for (let j = i + 1; j < holdings.length; j++) {
      const a        = holdings[i];
      const b        = holdings[j];
      const overlap  = estimateOverlap(a.category, b.category);

      if (overlap > 0.4) {
        const pct = Math.round(overlap * 100);
        insights.push({
          userId,
          insightType:   "OVERLAP",
          severity:      overlap > 0.6 ? "WARNING" : "INFO",
          headline:      `${shortName(a.fundName)} and ${shortName(b.fundName)} share ~${pct}% holdings`,
          detail:        `Both funds hold many of the same stocks, meaning you're paying two expense ratios for nearly the same exposure. Consider switching one to a fund in a different category.`,
          actionType:    "SWITCH",
          actionPayload: { fromIsin: b.fundIsin, reason: "overlap" },
          affectedIsins: [a.fundIsin, b.fundIsin],
          affectedGoalIds: [],
          expiresAt:     daysFromNow(30),
        });
      }
    }
  }

  // ── 4. Underperformance (XIRR < 6% on equity fund) ──────────
  for (const h of holdings) {
    if (
      h.xirr !== null &&
      h.xirr < 0.06 &&
      (h.category.includes("Equity") || h.category.includes("Large") || h.category.includes("Mid"))
    ) {
      insights.push({
        userId,
        insightType:   "UNDERPERFORMANCE",
        severity:      h.xirr < 0 ? "CRITICAL" : "WARNING",
        headline:      `${shortName(h.fundName)} XIRR is ${(h.xirr * 100).toFixed(1)}% — below benchmark`,
        detail:        `This equity fund is significantly underperforming the expected 10-12% long-term return. Nifty 50 index funds delivered ~12% over the same period at 0.1% expense ratio. Consider reviewing or switching.`,
        actionType:    "REVIEW",
        actionPayload: { fundIsin: h.fundIsin, currentXirr: h.xirr },
        affectedIsins: [h.fundIsin],
        affectedGoalIds: [],
        expiresAt:     daysFromNow(14),
      });
    }
  }

  // ── 5. Goal at risk ──────────────────────────────────────────
  for (const goal of goals) {
    if (goal.probabilityScore !== null) {
      if (goal.probabilityScore < 50) {
        const gap = goal.corpusGap ? Number(goal.corpusGap) : 0;
        insights.push({
          userId,
          insightType:     "GOAL_AT_RISK",
          severity:        "CRITICAL",
          headline:        `${goal.name} is at risk — only ${goal.probabilityScore}% probability of success`,
          detail:          `At the current SIP rate, you're projected to be ₹${formatINR(gap)} short of your ${goal.name} goal. Increase monthly SIP by ₹${formatINR(Number(goal.requiredMonthlySip ?? 0) - Number(goal.monthlyContrib))} to get back on track.`,
          actionType:      "INCREASE_SIP",
          actionPayload:   {
            goalId:        goal.id,
            currentSip:    Number(goal.monthlyContrib),
            recommendedSip: Number(goal.requiredMonthlySip ?? 0),
          },
          affectedIsins:   [],
          affectedGoalIds: [goal.id],
          expiresAt:       daysFromNow(7),
        });
      } else if (goal.probabilityScore >= 95) {
        insights.push({
          userId,
          insightType:     "GOAL_ACHIEVED",
          severity:        "INFO",
          headline:        `${goal.name} is on track — ${goal.probabilityScore}% probability of success 🎯`,
          detail:          `Great news: your current SIPs and corpus put you in an excellent position for ${goal.name}. Keep your contributions running and review annually.`,
          actionType:      undefined,
          actionPayload:   undefined,
          affectedIsins:   [],
          affectedGoalIds: [goal.id],
          expiresAt:       daysFromNow(30),
        });
      }
    }
  }

  // ── 6. Portfolio XIRR insight (positive/negative) ────────────
  if (portfolioXirr !== null) {
    if (portfolioXirr > 0.18) {
      insights.push({
        userId,
        insightType:     "MARKET",
        severity:        "INFO",
        headline:        `Your portfolio XIRR is ${(portfolioXirr * 100).toFixed(1)}% — well above benchmark`,
        detail:          `Your portfolio is outperforming the Nifty 50 benchmark (≈12% CAGR). This is excellent performance. Ensure you're not taking excessive risk — review allocation if mid/small cap > 40%.`,
        actionType:      undefined,
        actionPayload:   undefined,
        affectedIsins:   holdings.map((h) => h.fundIsin),
        affectedGoalIds: [],
        expiresAt:       daysFromNow(7),
      });
    } else if (portfolioXirr < 0) {
      insights.push({
        userId,
        insightType:     "DRAWDOWN",
        severity:        "CRITICAL",
        headline:        `Portfolio is in loss — XIRR is ${(portfolioXirr * 100).toFixed(1)}%`,
        detail:          `Your portfolio is showing negative returns. This may be a short-term market event — equity investments should be viewed over 5+ year horizons. Review if you have upcoming liquidity needs that require de-risking.`,
        actionType:      "REVIEW",
        actionPayload:   { portfolioId },
        affectedIsins:   holdings.map((h) => h.fundIsin),
        affectedGoalIds: [],
        expiresAt:       daysFromNow(7),
      });
    }
  }

  // ── 7. SIP health — detect inactive SIPs ─────────────────────
  // (holdings with sipAmount set but no recent SIP transaction)
  // This requires transaction data — flagged as a placeholder for
  // when the SIP instruction model is added.

  // Deduplicate: keep highest severity per insightType
  return deduplicateInsights(insights);
}

// ─── Helpers ──────────────────────────────────────────────────
function daysFromNow(days: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

function shortName(name: string): string {
  return name.replace(/(Fund|Direct|Plan|Growth|Option)/gi, "").trim().slice(0, 35);
}

function formatINR(amount: number): string {
  if (amount >= 1e7) return `${(amount / 1e7).toFixed(1)}Cr`;
  if (amount >= 1e5) return `${(amount / 1e5).toFixed(1)}L`;
  return `${Math.round(amount).toLocaleString("en-IN")}`;
}

function deduplicateInsights(insights: InsightPayload[]): InsightPayload[] {
  const seen = new Map<string, InsightPayload>();

  for (const insight of insights) {
    const key = `${insight.insightType}:${insight.affectedIsins.sort().join(",")}:${insight.affectedGoalIds.sort().join(",")}`;
    const existing = seen.get(key);

    if (!existing) {
      seen.set(key, insight);
    } else {
      // Keep the one with higher severity
      const severityOrder: Record<Severity, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };
      if (severityOrder[insight.severity] > severityOrder[existing.severity]) {
        seen.set(key, insight);
      }
    }
  }

  return Array.from(seen.values());
}
