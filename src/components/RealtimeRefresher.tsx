"use client";

import { useRealtimeInvalidation } from "@/core/realtime/use-realtime-invalidation";

/** Renders nothing — just wires a Server Component page up to
 * useRealtimeInvalidation, since hooks need a Client Component. */
export function RealtimeRefresher({ table, filter }: { table: string; filter: string | null }) {
  useRealtimeInvalidation(table, filter);
  return null;
}
