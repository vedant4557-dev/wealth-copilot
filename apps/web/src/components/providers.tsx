"use client";

import { SWRConfig }     from "swr";
import { apiFetch }      from "@/lib/api";

const SWR_CONFIG = {
  fetcher:             apiFetch,
  revalidateOnFocus:   false,
  revalidateOnReconnect: true,
  dedupingInterval:    30_000,     // 30s dedup
  errorRetryCount:     3,
  errorRetryInterval:  5_000,
};

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={SWR_CONFIG}>
      {children}
    </SWRConfig>
  );
}
