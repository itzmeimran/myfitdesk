import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The Android app (FitDeskAndroid) can't send Supabase's session cookies —
 * it holds its own session and sends the access token as
 * `Authorization: Bearer …` to `/api/mobile/*`. Those routes run the
 * existing server action inside `runWithBearerToken`, and `createClient()`
 * (core/db/server-client.ts) picks the token up from here instead of
 * reading cookies — so the action, its RLS and its checks are exactly the
 * web's, with no second copy of any of it.
 *
 * AsyncLocalStorage rather than reading a request header inside
 * createClient: only code the mobile routes explicitly wrap can ever be
 * authenticated by a bearer token. Every page and server action the browser
 * reaches keeps using cookies exactly as before, whatever headers a request
 * carries. Next's `after()` snapshots async context, so work an action
 * schedules with it still sees the token.
 */
const bearerTokenStore = new AsyncLocalStorage<{ token: string; workspace?: string }>();

export function runWithBearerToken<T>(token: string, fn: () => Promise<T>, workspace?: string): Promise<T> {
  return bearerTokenStore.run({ token, workspace }, fn);
}

export function currentBearerToken(): string | undefined {
  return bearerTokenStore.getStore()?.token;
}

/** Untrusted preference; getSessionContext validates it against active memberships. */
export function currentBearerWorkspace(): string | undefined {
  return bearerTokenStore.getStore()?.workspace;
}
