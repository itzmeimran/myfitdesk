# Visitor tracking

Counts **visitors**, **page views** and **new vs returning visitors** for the public pages, with no
duplicate records. Migration `0164`. Added 2026-11-06.

## Status

| Item | State |
| --- | --- |
| App code (proxy cookie, `/api/track`, tracker, stats) | Built, on `dev` |
| Migration `0164` | **Applied to dev and Prod on 2026-11-06**, verified 14/14 PASS on each (`0164_verify.sql` plus the admin function's privileges). A rolled-back test on each database confirmed: first visit new, duplicate event not recorded, reload adds a view but no visitor. Both tables were empty afterwards |
| Admin UI | Built in `itzmeimran/admin_myfitdesk` at `/admin/visitors` (see "Admin UI"). Needs admin migration `1041` |
| Verified | 23/23 `npm run test:visitor-tracking` (DB cases on PGlite), `tsc`, `eslint` |
| Not verified | `next build`; a browser pass against a real database; the live `app.is_platform_admin()` gate |

Applied through the Supabase tools (the SQL, minus its comments). To re-check any environment, run
`supabase/apply/0164_verify.sql` (13 checks, all should read PASS).

## What gets counted

Only the **public pages**: `/`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/terms`,
`/privacy`, `/data-deletion` (`TRACKED_PUBLIC_PATHS` in `constants.ts`). Dashboard pages are never
tracked.

**There is no per-gym data yet.** No public page in this app belongs to a gym (no gym slug route, no
subdomain), so every record is stored against the platform id
`00000000-0000-0000-0000-000000000000` (`PLATFORM_GYM_ID`). The schema is per-gym already; it fills in
once public gym pages exist. `/api/track` rejects any other `gymId` until then, so nobody can write
rows against a real gym's id. When gym pages arrive, replace that check with a database existence check
and add an FK on `gym_id`.

## How it works

```
browser                          proxy.ts                      /api/track                 Postgres
  |  GET /login  ---------------> sets mf_vid cookie (if none,
  |                               not a prefetch)
  |  <-- page + Set-Cookie
  |  PageTracker: new eventId per navigation
  |  POST {eventId,gymId,path} -------------------------------> validate, skip bots ----> track_pageview()
  |  <-- {ok,recorded,is_new}  <---------------------------------------------------------
```

1. **Cookie (`src/proxy.ts`, `visitor-cookie.ts`).** A request with no `mf_vid` cookie, for a tracked
   public path, that is not a prefetch (`purpose: prefetch`, `sec-purpose`, or `next-router-prefetch`),
   gets a random UUID. `httpOnly`, `secure`, `sameSite=lax`, path `/`, one year. Redirects do not carry
   it; the page they land on does. The repo uses `proxy.ts` (Next 16's name for middleware); do not add
   a `middleware.ts`.
2. **Matcher.** Kept as an allowlist (a CPU audit removed the "run on everything" pattern). Added
   `/forgot-password`, `/reset-password`, `/terms`, `/privacy`, `/data-deletion`. Those five skip the
   Supabase auth work and only issue the cookie (`PUBLIC_COOKIE_ONLY_PATHS`).
3. **Client (`PageTracker.tsx`, `send-pageview.ts`).** Rendered once in the root layout (there is no
   separate public layout; the component ignores non-tracked paths). On each pathname change it makes a
   `crypto.randomUUID()` event id and sends `navigator.sendBeacon`. If the browser declines, it falls
   back to `fetch` with `keepalive`, retrying up to 2 times on network errors and 5xx, always with the
   **same event id**. A ref guards React StrictMode's double effect run. `sendBeacon` can only say the
   request was queued, so a failed beacon is not retried.
4. **Endpoint (`track-handler.ts`, `app/api/track/route.ts`).** Reads the visitor id from the cookie;
   requires visitor id, `eventId` and `gymId` to be UUIDs and `path` a string (truncated to 300);
   body capped at 4 KB. Invalid input returns 400. Bot user agents (`bots.ts`) get
   `{ok:true, recorded:false}` and are not stored. Database errors return a generic 500 and log only
   the error code. Writes use the service-role client.
5. **Database (`0164_visitor_tracking.sql`).**
   - `visitors (visitor_id, gym_id, first_seen_at, last_seen_at)`, primary key `(visitor_id, gym_id)`.
   - `pageviews (event_id pk, visitor_id, gym_id, path, is_new, created_at)`, composite FK to
     `visitors`, indexes on `(gym_id, created_at)` and `(gym_id, visitor_id)`.
   - RLS enabled **and forced**, no policies, and all table privileges revoked from `anon` and
     `authenticated`. Only the service role reaches the tables.
   - `track_pageview(p_event, p_visitor, p_gym, p_path)` returns `(recorded, is_new)`. It returns early
     for a known event id (a replay does not touch `last_seen_at`), upserts the visitor and reads
     `returning (xmax = 0)` to detect a brand-new visitor, then inserts the page view with
     `on conflict (event_id) do nothing` and reports `recorded` from `get diagnostics`. Executable by
     `service_role` only.
   - `visitor_stats(p_gym, p_from, p_to)` returns `visitors`, `new_visitors`, `page_views` for
     `[p_from, p_to)`. SECURITY DEFINER; allows only the service role or `app.is_platform_admin()`
     (defined by the admin app). Executable by `authenticated` and `service_role`, but non-admins are
     refused inside with `42501`.

### How "no duplicates" holds

- The same event id twice: second call returns `recorded:false`, no new row (primary key).
- A reload is a **new** event id: page views go up, visitors do not.
- Two tabs opening for a brand-new visitor at once: exactly one gets `is_new = true`.
- `new_visitors` in a window = distinct visitors whose first-ever visit to that gym fell in the window.
  `returning_visitors` (in code) = `visitors - new_visitors`.

## Reading the numbers

`getVisitorStats(supabase, { gymId, fromDate, toDate, timezone })` in `stats.ts`. Dates are inclusive
`YYYY-MM-DD` **calendar days in the gym's timezone** (default `Asia/Kolkata`), converted to UTC
instants before the query; a bare date would be read as UTC midnight and push 5½ hours of IST traffic
into the wrong day. Both dates default to today in that timezone. Returns
`{ gymId, fromDate, toDate, timezone, visitors, new_visitors, returning_visitors, page_views }`.

`GET /api/admin/visitors?gymId=&from=&to=&timezone=` wraps it. It needs
`Authorization: Bearer <platform admin access token>`; 401 without a valid session, 403 for a
non-admin, 400 for a bad gym id, date or timezone. `gymId` defaults to the platform id.

## Admin UI

Built in the admin repo (`itzmeimran/admin_myfitdesk`) at **`/admin/visitors`** ("Visitors" in the sidebar).
It shares this Supabase project and calls one admin function directly; this app's `/api/admin/visitors`
route is not used by it.

- **Apply order:** this repo's `0164`, then admin `1041_admin_visitor_analytics.sql`. Both are applied
  to dev and Prod. Where either is missing the screen shows a plain "not set up in this environment"
  notice.
- **`admin_visitor_analytics(p_gym, p_from date, p_to date, p_tz, p_top)`** returns one JSON object:
  `kpis` (distinct visitors, new visitors, page views over the whole window), `series` (one row per
  local day, zeros included, so the chart axis is constant) and `top_paths`. Days are calendar days in
  `p_tz` (default `Asia/Kolkata`), inclusive, at most 366. Gated on the admin permission
  `api_performance.view`, not on a new role; change it in the migration and in
  `src/app/admin/visitors/layout.tsx` together.
- **Screen:** period picker (Today, 7/30/90 days, custom, kept in the URL), Visitors / New / Returning /
  Page views / Pages per visitor tiles, a daily column chart with a metric switch, and a Top pages list.
- **Still platform-only.** Data is stored against the platform id, so there is no per-gym view until
  public gym pages exist.

## Tests

`npm run test:visitor-tracking` covers: duplicate event id, new vs returning, reloads, replay does not
touch `last_seen_at`, per-gym newness, window filtering, 300-char truncation, table and function
privileges for `anon`/`authenticated`, cookie attributes, prefetch headers, matcher coverage, every 400
case, bot skip, generic 500s, beacon-then-fetch fallback, retries reusing one event id, and the
timezone window maths. `npm run test:whatsapp-dispatch` also runs the proxy matcher test, which was
already failing before this change (it still listed `/` as excluded) and was corrected.

## Known gaps

- No rate limiting on `/api/track`.
- The bot list is a short regex, not fraud detection. `curl` is deliberately not on it so the endpoint
  can be exercised by hand.
- `Secure` cookies are not stored by Safari on `http://localhost`; test local runs in Chrome or Firefox.
- `visitors`/`pageviews` have no retention job; add one if volume grows.

## Manual test

1. Incognito, open `/login`: `mf_vid` cookie appears (HttpOnly, Secure); `POST /api/track` returns
   `recorded:true, is_new:true`.
2. Reload three times: `recorded:true, is_new:false`, same cookie value.
3. Hover links on `/` in a fresh window: prefetch requests do not set `mf_vid`.
4. Copy the track request as cURL, add `-A "Mozilla/5.0"`, run it twice: second returns `recorded:false`.
5. Change `eventId` to `abc` or drop the cookie: 400.
6. `select count(*) from pageviews` matches the distinct events sent; `visitors` has one row per
   incognito session.
