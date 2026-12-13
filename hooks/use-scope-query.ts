"use client";
import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import {classifyReadFailure,type ReadFailure} from "@/lib/read-failure";

/** Presentation loading state is bound to the applied query; never relabel old-scope data. */
export function useScopeQuery<T>(endpoint: string, query: string | null, validate: (value: unknown) => T, refresh = 0) {
  const key = query === null ? null : `${endpoint}?${query}`;
  const [stored, setStored] = useState<{ key: string; value: T } | null>(null);
  const [status, setStatus] = useState<{ key: string; pending: boolean; failure?: "restricted" | "unavailable"; diagnostic?:ReadFailure }>({ key: "", pending: true });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus({ key, pending: true });
      try {
        const value = validate(await apiFetch<unknown>(key, { signal: controller.signal }));
        if (!controller.signal.aborted) { setStored({ key, value }); setStatus({ key, pending: false }); }
      } catch (error) {
        if (!controller.signal.aborted) setStatus({ key, pending: false, failure: error instanceof ApiClientError && error.status === 403 ? "restricted" : "unavailable",diagnostic:classifyReadFailure(error) });
      }
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [key, validate, retry, refresh]);
  return { data: stored?.key === key ? stored.value : null, loading: key !== null && (status.key !== key || status.pending), failure: status.key === key ? status.failure : undefined, diagnostic:status.key===key?status.diagnostic:undefined, retry: () => setRetry(value => value + 1) };
}
