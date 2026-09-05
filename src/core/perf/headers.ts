/**
 * Constants only, in their own module so proxy.ts (which runs in the edge
 * runtime) can stamp these headers without importing server-context.ts and
 * dragging `next/headers` in with it.
 */
export const PERF_REQUEST_ID_HEADER = "x-perf-request-id";
export const PERF_ROUTE_HEADER = "x-perf-route";
