// ── Enums ─────────────────────────────────────────────────────
export type Plan      = "FREE" | "PLUS" | "PRO" | "ELITE";
export type RiskLevel = "CONSERVATIVE" | "MODERATE" | "MODERATELY_HIGH" | "AGGRESSIVE" | "VERY_AGGRESSIVE";
export type GoalType  = "RETIREMENT" | "EDUCATION" | "HOUSE" | "CAR" | "EMERGENCY" | "VACATION" | "WEALTH" | "CUSTOM";
export type Severity  = "INFO" | "WARNING" | "CRITICAL";

export type InsightType =
  | "OVERLAP" | "GOAL_DRIFT" | "SIP_HEALTH" | "REBALANCE"
  | "MARKET"  | "TAX" | "EXPENSE_RATIO" | "MANAGER_CHANGE"
  | "CONCENTRATION" | "DRAWDOWN" | "GOAL_ACHIEVED" | "GOAL_AT_RISK"
  | "UNDERPERFORMANCE";

// ── Models ────────────────────────────────────────────────────
export interface User {
  id:          string;
  email:       string;
  name:        string;
  plan:        Plan;
  riskProfile: RiskLevel;
  createdAt:   string;
}

export interface Portfolio {
  id:         string;
  userId:     string;
  name:       string;
  isPrimary:  boolean;
  casImported: boolean;
  createdAt:  string;
}

export interface HoldingDetail {
  fundIsin:       string;
  fundName:       string;
  category:       string;
  amc:            string;
  units:          number;
  nav:            number;
  currentValue:   number;
  investedAmount: number;
  weightPct:      number;
  pnl:            number;
  pnlPct:         number;
  sipAmount:      number;
  sipActive:      boolean;
  expenseRatio:   number | null;
}

export interface PortfolioAnalytics {
  portfolioId:    string;
  totalValue:     number;
  totalInvested:  number;
  pnl:            number;
  pnlPct:         number;
  xirr:           number | null;
  healthScore:    number | null;
  diversityScore: number | null;
  sharpe:         number | null;
  sortino:        number | null;
  maxDrawdown:    number | null;
  beta:           number | null;
  sectorExposure: Record<string, number> | null;
  overlapMatrix:  Record<string, Record<string, number>> | null;
  holdings:       HoldingDetail[];
  lastUpdated:    string | null;
  cached:         boolean;
}

export interface Goal {
  id:                 string;
  userId:             string;
  name:               string;
  goalType:           GoalType;
  targetCorpus:       number;
  targetDate:         string;
  currentCorpus:      number;
  monthlyContrib:     number;
  expectedReturn:     number;
  riskTolerance:      RiskLevel;
  probabilityScore:   number | null;
  corpusGap:          number | null;
  requiredMonthlySip: number | null;
  scenarioResults:    MonteCarloResult | null;
  aiNarrative:        string | null;
  isActive:           boolean;
}

export interface MonteCarloResult {
  probability:     number;
  medianCorpus:    number;
  p10Corpus:       number;
  p90Corpus:       number;
  targetCorpus:    number;
  monthsRemaining: number;
  requiredSip:     number;
  shortfall:       number;
  simulations:     number;
}

export interface Insight {
  id:              string;
  userId:          string;
  insightType:     InsightType;
  severity:        Severity;
  headline:        string;
  detail:          string | null;
  actionType:      string | null;
  actionPayload:   Record<string, unknown> | null;
  affectedIsins:   string[];
  affectedGoalIds: string[];
  dismissed:       boolean;
  actedOn:         boolean;
  expiresAt:       string | null;
  createdAt:       string;
}

export interface InsightCounts {
  CRITICAL: number;
  WARNING:  number;
  INFO:     number;
  total:    number;
}

export interface WealthSnapshot {
  id:            string;
  snapshotDate:  string;
  totalInvested: number;
  totalValue:    number;
  pnl:           number;
  pnlPct:        number;
  xirr:          number | null;
}

export interface Fund {
  isin:         string;
  name:         string;
  amc:          string;
  category:     string;
  expenseRatio: number | null;
  aumCr:        number | null;
  managerName:  string | null;
  riskOMeter:   string | null;
  latestNav:    number | null;
  intelligence: FundIntelligence | null;
}

export interface FundIntelligence {
  dnaScore:          number | null;
  consistencyScore:  number | null;
  costEfficiency:    number | null;
  managerQuality:    number | null;
  overlapUniqueness: number | null;
  riskAdjustedRank:  number | null;
  aiNarrative:       string | null;
}
