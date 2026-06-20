import useSWR        from "swr";
import useSWRMutation from "swr/mutation";
import { apiFetch }   from "@/lib/api";
import type { Insight, InsightCounts } from "@/types";

export function useInsights() {
  const { data, error, isLoading, mutate } = useSWR<{
    insights:   Insight[];
    nextCursor: string | null;
    total:      number;
  }>("insights", () => apiFetch("/api/insights"));

  const { data: counts } = useSWR<InsightCounts>(
    "insights/counts",
    () => apiFetch("/api/insights/counts")
  );

  async function dismiss(id: string) {
    // Optimistic update
    mutate(
      (prev) =>
        prev
          ? { ...prev, insights: prev.insights.filter((i) => i.id !== id) }
          : prev,
      false
    );
    await apiFetch(`/api/insights/${id}/dismiss`, { method: "PATCH" });
    mutate(); // revalidate
  }

  async function act(id: string) {
    await apiFetch(`/api/insights/${id}/act`, { method: "PATCH" });
    mutate();
  }

  async function dismissAll() {
    await apiFetch("/api/insights/dismiss-all", { method: "POST" });
    mutate();
  }

  return {
    insights:  data?.insights  ?? [],
    counts:    counts ?? { CRITICAL: 0, WARNING: 0, INFO: 0, total: 0 },
    nextCursor: data?.nextCursor ?? null,
    isLoading,
    error,
    dismiss,
    act,
    dismissAll,
  };
}
