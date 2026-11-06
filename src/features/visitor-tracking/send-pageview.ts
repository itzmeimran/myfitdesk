import { TRACK_ENDPOINT } from "./constants";

export type PageviewPayload = { eventId: string; gymId: string; path: string };

export type SendDeps = {
  sendBeacon?: (url: string, data: Blob) => boolean;
  fetch?: typeof fetch;
  /** Delay before a retry. Injected so tests don't wait. */
  wait?: (ms: number) => Promise<void>;
};

const RETRIES = 2;

/**
 * Sends one page view. The same eventId is used for every attempt, so the
 * server's primary key on event_id turns retries into no-ops.
 *
 * sendBeacon is tried first because it survives the page unloading. It only
 * reports whether the browser QUEUED the request, never whether it succeeded,
 * so retrying happens on the fetch path (used when sendBeacon declines).
 */
export async function sendPageview(payload: PageviewPayload, deps: SendDeps = {}): Promise<boolean> {
  const body = JSON.stringify(payload);
  const beacon = deps.sendBeacon ?? (typeof navigator !== "undefined" ? navigator.sendBeacon?.bind(navigator) : undefined);
  try {
    if (beacon?.(TRACK_ENDPOINT, new Blob([body], { type: "application/json" }))) return true;
  } catch {
    // fall through to fetch
  }

  const doFetch = deps.fetch ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await doFetch(TRACK_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
        credentials: "same-origin",
      });
      if (res.ok) return true;
      // A 4xx will not improve by asking again; only retry server errors.
      if (res.status < 500) return false;
    } catch {
      // network failure: retry
    }
    if (attempt < RETRIES) await wait(500 * 2 ** attempt);
  }
  return false;
}
