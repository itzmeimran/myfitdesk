// Visitor tracking: cookie decision, /api/track handler, client sender, stats window,
// and the real migration (0164) running on PGlite.
//   npm run test:visitor-tracking
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PGlite } from '@electric-sql/pglite';
import {
  PLATFORM_GYM_ID, TRACKED_PUBLIC_PATHS, VISITOR_COOKIE, isUuid,
} from '../src/features/visitor-tracking/constants.ts';
import { visitorCookieFor } from '../src/features/visitor-tracking/visitor-cookie.ts';
import { handleTrackRequest } from '../src/features/visitor-tracking/track-handler.ts';
import { sendPageview } from '../src/features/visitor-tracking/send-pageview.ts';
import { getVisitorStats, resolveStatsWindow } from '../src/features/visitor-tracking/stats.ts';

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ok  ${name}`); };

const uuid = () => crypto.randomUUID();

// ── real database: migration 0164 on PGlite ────────────────────────────────
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema app;
  -- Stand-ins for the platform's real helpers, driven by a setting.
  create function app.is_service_role() returns boolean language sql as
    $$ select coalesce(current_setting('test.role', true), '') = 'service_role' $$;
  create function app.is_platform_admin() returns boolean language sql as
    $$ select coalesce(current_setting('test.role', true), '') = 'admin' $$;
  grant usage on schema public, app to anon, authenticated, service_role;
`);
await db.exec(readFileSync(new URL('../supabase/migrations/0164_visitor_tracking.sql', import.meta.url), 'utf8'));
const asRole = (role) => db.exec(`set test.role = '${role}'`);
await asRole('service_role');

const track = async (event, visitor, gym, path = '/') =>
  (await db.query('select * from public.track_pageview($1,$2,$3,$4)', [event, visitor, gym, path])).rows[0];
const count = async (table, where = '') => Number((await db.query(`select count(*) c from public.${table} ${where}`)).rows[0].c);
const stats = async (gym, from = '2000-01-01', to = '2100-01-01') =>
  (await db.query('select * from public.visitor_stats($1,$2,$3)', [gym, from, to])).rows[0];

console.log('database');
await test('same eventId sent twice records only one pageview', async () => {
  const gym = uuid(), visitor = uuid(), event = uuid();
  const first = await track(event, visitor, gym, '/pricing');
  const second = await track(event, visitor, gym, '/pricing');
  assert.deepEqual(first, { recorded: true, is_new: true });
  assert.deepEqual(second, { recorded: false, is_new: false });
  assert.equal(await count('pageviews', `where event_id='${event}'`), 1);
});

await test('a replay does not touch last_seen_at', async () => {
  const gym = uuid(), visitor = uuid(), event = uuid();
  await track(event, visitor, gym);
  await db.query(`update public.visitors set last_seen_at = '2020-01-01' where visitor_id=$1`, [visitor]);
  await track(event, visitor, gym);
  const { rows } = await db.query('select last_seen_at from public.visitors where visitor_id=$1', [visitor]);
  assert.equal(new Date(rows[0].last_seen_at).getUTCFullYear(), 2020);
});

await test('first visit is new, later visits are returning', async () => {
  const gym = uuid(), visitor = uuid();
  assert.equal((await track(uuid(), visitor, gym)).is_new, true);
  assert.equal((await track(uuid(), visitor, gym)).is_new, false);
  assert.equal((await track(uuid(), visitor, gym)).is_new, false);
  const { rows } = await db.query('select is_new from public.pageviews where gym_id=$1 order by created_at, event_id', [gym]);
  assert.equal(rows.filter((r) => r.is_new).length, 1);
});

await test('the same person is new once per gym, not once overall', async () => {
  const visitor = uuid(), gymA = uuid(), gymB = uuid();
  assert.equal((await track(uuid(), visitor, gymA)).is_new, true);
  assert.equal((await track(uuid(), visitor, gymB)).is_new, true);
  assert.equal((await track(uuid(), visitor, gymA)).is_new, false);
});

await test('reloads increase page_views but not visitors', async () => {
  const gym = uuid(), visitor = uuid();
  for (let i = 0; i < 5; i++) await track(uuid(), visitor, gym, '/');
  const s = await stats(gym);
  assert.equal(Number(s.visitors), 1);
  assert.equal(Number(s.new_visitors), 1);
  assert.equal(Number(s.page_views), 5);
});

await test('stats split new vs returning across two visitors and respect the window', async () => {
  const gym = uuid(), a = uuid(), b = uuid();
  await track(uuid(), a, gym); await track(uuid(), a, gym); await track(uuid(), b, gym);
  const all = await stats(gym);
  assert.deepEqual([Number(all.visitors), Number(all.new_visitors), Number(all.page_views)], [2, 2, 3]);
  // Backdate a's first visit: in today's window a is now a returning visitor.
  await db.query(`update public.pageviews set created_at = '2020-06-01' where visitor_id=$1 and is_new`, [a]);
  const today = await stats(gym, '2021-01-01', '2100-01-01');
  assert.deepEqual([Number(today.visitors), Number(today.new_visitors), Number(today.page_views)], [2, 1, 2]);
  const empty = await stats(uuid());
  assert.deepEqual([Number(empty.visitors), Number(empty.new_visitors), Number(empty.page_views)], [0, 0, 0]);
});

await test('paths over 300 characters are truncated by the function, not rejected', async () => {
  const gym = uuid(), visitor = uuid();
  const long = 'x'.repeat(500);
  await track(uuid(), visitor, gym, long);
  const { rows } = await db.query('select char_length(path) n from public.pageviews where visitor_id=$1', [visitor]);
  assert.equal(rows[0].n, 300);
});

await test('public roles cannot read or write the tables or call the functions', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query('select * from public.pageviews'), /permission denied/);
    await assert.rejects(db.query('select * from public.visitors'), /permission denied/);
    await assert.rejects(db.query(`insert into public.visitors(visitor_id,gym_id) values (gen_random_uuid(),gen_random_uuid())`), /permission denied/);
    await assert.rejects(db.query('select * from public.track_pageview($1,$2,$3,$4)', [uuid(), uuid(), uuid(), '/']), /permission denied/);
    await db.exec('reset role');
  }
  // anon may not call visitor_stats at all; an authenticated non-admin is refused inside it.
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.visitor_stats($1,now(),now())', [uuid()]), /permission denied/);
  await db.exec('reset role');
  await db.exec('set role authenticated');
  await asRole('nobody');
  await assert.rejects(db.query('select * from public.visitor_stats($1,now(),now())', [uuid()]), /not allowed/);
  await asRole('admin');
  await db.query('select * from public.visitor_stats($1,now(),now())', [uuid()]); // platform admin passes the gate
  await db.exec('reset role');
  await asRole('service_role');
});

console.log('proxy cookie');
const base = { pathname: '/', headers: new Headers(), hasCookie: false, newId: () => 'fixed-id' };
await test('a first, non-prefetch visit to a public page gets the cookie with the right attributes', async () => {
  assert.deepEqual(visitorCookieFor(base), {
    name: VISITOR_COOKIE, value: 'fixed-id', httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 31536000,
  });
  assert.equal(isUuid(visitorCookieFor({ ...base, newId: undefined }).value), true);
});
await test('prefetch requests do not set the cookie', async () => {
  assert.equal(visitorCookieFor({ ...base, headers: new Headers({ 'next-router-prefetch': '1' }) }), null);
  assert.equal(visitorCookieFor({ ...base, headers: new Headers({ purpose: 'prefetch' }) }), null);
  assert.equal(visitorCookieFor({ ...base, headers: new Headers({ 'sec-purpose': 'prefetch;prerender' }) }), null);
});
await test('an existing cookie is never replaced, and non-public paths never get one', async () => {
  assert.equal(visitorCookieFor({ ...base, hasCookie: true }), null);
  assert.equal(visitorCookieFor({ ...base, pathname: '/dashboard/members' }), null);
  assert.equal(visitorCookieFor({ ...base, pathname: '/api/track' }), null);
});
await test('every tracked public path is in the proxy matcher', async () => {
  globalThis.AsyncLocalStorage = AsyncLocalStorage;
  const { default: testing } = await import('next/experimental/testing/server.js');
  const source = readFileSync(new URL('../src/proxy.ts', import.meta.url), 'utf8');
  const file = ts.createSourceFile('proxy.ts', source, ts.ScriptTarget.Latest, true);
  const decl = file.statements.filter(ts.isVariableStatement).flatMap((s) => s.declarationList.declarations)
    .find((d) => d.name.getText(file) === 'config');
  const config = vm.runInNewContext(`(${decl.initializer.getText(file)})`);
  for (const url of TRACKED_PUBLIC_PATHS) {
    assert.equal(testing.unstable_doesMiddlewareMatch({ config, nextConfig: {}, url }), true, url);
  }
  assert.equal(testing.unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: '/api/track' }), false);
});

console.log('/api/track handler');
// A fake backed by the real database function, so the handler tests exercise dedupe end to end.
const dbTrack = async ({ eventId, visitorId, gymId, path }) => track(eventId, visitorId, gymId, path);
const post = (body, { cookie = `${VISITOR_COOKIE}=${uuid()}`, ua = 'Mozilla/5.0 Chrome/120', raw } = {}) =>
  new Request('http://x/api/track', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': ua, ...(cookie ? { cookie } : {}) },
    body: raw ?? JSON.stringify(body),
  });
const good = () => ({ eventId: uuid(), gymId: PLATFORM_GYM_ID, path: '/login' });

await test('a valid request records, and the same eventId again does not', async () => {
  const cookie = `${VISITOR_COOKIE}=${uuid()}`;
  const body = good();
  const first = await (await handleTrackRequest(post(body, { cookie }), { track: dbTrack })).json();
  const again = await (await handleTrackRequest(post(body, { cookie }), { track: dbTrack })).json();
  assert.deepEqual(first, { ok: true, recorded: true, is_new: true });
  assert.deepEqual(again, { ok: true, recorded: false, is_new: false });
  assert.equal(await count('pageviews', `where event_id='${body.eventId}'`), 1);
});

await test('invalid UUIDs and bad input return 400', async () => {
  const deps = { track: async () => assert.fail('must not reach the database') };
  const status = async (req) => (await handleTrackRequest(req, deps)).status;
  assert.equal(await status(post({ ...good(), eventId: 'nope' })), 400);
  assert.equal(await status(post({ ...good(), gymId: '123' })), 400);
  assert.equal(await status(post({ ...good(), gymId: uuid() })), 400); // valid UUID, not a known gym
  assert.equal(await status(post({ ...good(), path: 42 })), 400);
  assert.equal(await status(post({ eventId: good().eventId, gymId: PLATFORM_GYM_ID })), 400); // no path
  assert.equal(await status(post(good(), { cookie: `${VISITOR_COOKIE}=not-a-uuid` })), 400);
  assert.equal(await status(post(good(), { cookie: null })), 400);
  assert.equal(await status(post(null, { raw: '{not json' })), 400);
  assert.equal(await status(post(null, { raw: '"a string"' })), 400);
  assert.equal(await status(post(null, { raw: 'x'.repeat(5000) })), 400);
});

await test('bot user agents are skipped without touching the database', async () => {
  const deps = { track: async () => assert.fail('bots must not be tracked') };
  for (const ua of ['Googlebot/2.1', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'facebookexternalhit/1.1', 'WhatsApp/2.23']) {
    const res = await handleTrackRequest(post(good(), { ua }), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, recorded: false, is_new: false });
  }
});

await test('path is truncated to 300 characters', async () => {
  let seen;
  await handleTrackRequest(post({ ...good(), path: '/' + 'a'.repeat(600) }), {
    track: async (args) => { seen = args; return { recorded: true, is_new: false }; },
  });
  assert.equal(seen.path.length, 300);
});

await test('database errors return 500 with no detail', async () => {
  const errors = [];
  const res = await handleTrackRequest(post(good()), {
    track: async () => { throw new Error('relation "pageviews" does not exist (secret detail)'); },
    onError: (e) => errors.push(e),
  });
  assert.equal(res.status, 500);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { ok: false, error: 'server_error' });
  assert.ok(!text.includes('pageviews'));
  assert.equal(errors.length, 1);
});

console.log('client sender');
const payload = { eventId: uuid(), gymId: PLATFORM_GYM_ID, path: '/' };
const okRes = { ok: true, status: 200 };
await test('sendBeacon is used first, with a JSON blob', async () => {
  const calls = [];
  const sent = await sendPageview(payload, {
    sendBeacon: (url, blob) => { calls.push([url, blob]); return true; },
    fetch: async () => assert.fail('fetch must not run when the beacon was queued'),
  });
  assert.equal(sent, true);
  assert.equal(calls[0][0], '/api/track');
  assert.deepEqual(JSON.parse(await calls[0][1].text()), payload);
});
await test('if sendBeacon declines, fetch with keepalive carries the same body', async () => {
  const seen = [];
  const sent = await sendPageview(payload, {
    sendBeacon: () => false,
    fetch: async (url, init) => { seen.push(init); return okRes; },
  });
  assert.equal(sent, true);
  assert.equal(seen[0].keepalive, true);
  assert.deepEqual(JSON.parse(seen[0].body), payload);
});
await test('failures retry twice with the SAME eventId, then stop', async () => {
  const bodies = [];
  const sent = await sendPageview(payload, {
    sendBeacon: () => false,
    wait: async () => {},
    fetch: async (url, init) => { bodies.push(init.body); throw new TypeError('network'); },
  });
  assert.equal(sent, false);
  assert.equal(bodies.length, 3); // first try + 2 retries
  assert.equal(new Set(bodies).size, 1);
});
await test('a retry that succeeds stops retrying; a 4xx is not retried', async () => {
  let n = 0;
  assert.equal(await sendPageview(payload, {
    sendBeacon: () => false, wait: async () => {},
    fetch: async () => (++n < 2 ? { ok: false, status: 503 } : okRes),
  }), true);
  assert.equal(n, 2);
  let m = 0;
  assert.equal(await sendPageview(payload, {
    sendBeacon: () => false, wait: async () => {},
    fetch: async () => { m++; return { ok: false, status: 400 }; },
  }), false);
  assert.equal(m, 1);
});

console.log('stats window');
await test('"today" and the range use the gym timezone (default Asia/Kolkata), not UTC', async () => {
  // 20:00 UTC on 4 Nov is already 5 Nov 01:30 in Kolkata.
  const now = new Date('2026-11-04T20:00:00Z');
  const w = resolveStatsWindow({ now });
  assert.equal(w.timezone, 'Asia/Kolkata');
  assert.equal(w.fromDate, '2026-11-05');
  assert.equal(w.fromIso, '2026-11-04T18:30:00.000Z');
  assert.equal(w.toIso, '2026-11-05T18:30:00.000Z');
  const utc = resolveStatsWindow({ now, timezone: 'UTC' });
  assert.equal(utc.fromDate, '2026-11-04');
  const range = resolveStatsWindow({ fromDate: '2026-11-03', toDate: '2026-11-01', timezone: 'UTC' });
  assert.deepEqual([range.fromDate, range.toDate, range.toIso], ['2026-11-01', '2026-11-03', '2026-11-04T00:00:00.000Z']);
  assert.throws(() => resolveStatsWindow({ timezone: 'Mars/Base' }), /timezone/);
  assert.throws(() => resolveStatsWindow({ fromDate: '5 Nov' }), /YYYY-MM-DD/);
});
await test('getVisitorStats maps the rpc row and derives returning visitors', async () => {
  let args;
  const client = { rpc: async (name, a) => { args = { name, ...a }; return { data: [{ visitors: '10', new_visitors: '4', page_views: '37' }], error: null }; } };
  const s = await getVisitorStats(client, { gymId: PLATFORM_GYM_ID, fromDate: '2026-11-05', now: new Date('2026-11-05T00:00:00Z') });
  assert.equal(args.name, 'visitor_stats');
  assert.deepEqual([s.visitors, s.new_visitors, s.returning_visitors, s.page_views], [10, 4, 6, 37]);
  await assert.rejects(getVisitorStats({ rpc: async () => ({ data: null, error: { code: 'XX', message: 'db secret' } }) }), (e) => !/secret/.test(e.message));
});

console.log(`\nVisitor tracking: ${passed} passed.`);
process.exit(0);
