"use client";

import {
  useRealtimeInvalidation,
  type RealtimeInvalidationSubscription,
} from "@/core/realtime/use-realtime-invalidation";

/** Renders nothing — just wires a Server Component page up to
 * useRealtimeInvalidation, since hooks need a Client Component. Accepts
 * either a single `table`/`filter` pair or a `subscriptions` array when a
 * page needs more than one — pass an array rather than rendering multiple
 * `RealtimeRefresher`s on the same page, so they share one channel (see
 * useRealtimeInvalidation's own comment for why that matters). */
export function RealtimeRefresher(
  props:
    | { table: string; filter: string | null; subscriptions?: never }
    | { subscriptions: RealtimeInvalidationSubscription[]; table?: never; filter?: never },
) {
  const subscriptions: RealtimeInvalidationSubscription[] =
    "subscriptions" in props && props.subscriptions
      ? props.subscriptions
      : "filter" in props && props.filter
        ? [{ table: props.table, filter: props.filter }]
        : [];
  useRealtimeInvalidation(subscriptions);
  return null;
}
