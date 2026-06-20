import useSWR from "swr";
import { apiFetch } from "@/lib/api";
import type { Portfolio, PortfolioAnalytics } from "@/types";

export function usePortfolio() {
  const { data: portfolios, isLoading: portfoliosLoading } = useSWR<Portfolio[]>(
    "portfolios",
    () => apiFetch("/api/portfolios")
  );

  const primary = portfolios?.find((p) => p.isPrimary) ?? portfolios?.[0];

  const { data: analytics, isLoading: analyticsLoading, mutate } = useSWR<PortfolioAnalytics>(
    primary?.id ? `portfolios/${primary.id}/analytics` : null,
    () => apiFetch(`/api/portfolios/${primary!.id}/analytics`)
  );

  return {
    portfolios:          portfolios ?? [],
    primaryPortfolio:    primary ?? null,
    primaryPortfolioId:  primary?.id ?? null,
    analytics:           analytics ?? null,
    isLoading:           portfoliosLoading || analyticsLoading,
    refresh:             () => mutate(),
  };
}

export function useWealthTimeline(days = 365) {
  return useSWR(
    `wealth-timeline?days=${days}`,
    () => apiFetch(`/api/portfolios/wealth-timeline?days=${days}`)
  );
}

export function useScoreHistory(portfolioId: string | null, days = 90) {
  return useSWR(
    portfolioId ? `portfolio-score-history:${portfolioId}:${days}` : null,
    () => apiFetch(`/api/portfolios/${portfolioId}/score-history?days=${days}`)
  );
}
