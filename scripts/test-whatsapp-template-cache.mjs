/** Exercise the installed Next Data Cache implementation with an isolated
 * memory backend and fake Meta/Supabase responses. No external requests.
 * Run: npm run test:whatsapp-template-cache
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

globalThis.AsyncLocalStorage = AsyncLocalStorage;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://cache-test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
process.env.WHATSAPP_MANAGED_PHONE_NUMBER_ID = "managed-phone";
process.env.WHATSAPP_MANAGED_WABA_ID = "managed-waba";
process.env.WHATSAPP_MANAGED_ACCESS_TOKEN = "managed-test-token";
process.env.WHATSAPP_SYSTEM_USER_TOKEN = "own-test-token";

const { unstable_cache } = await import("next/dist/server/web/spec-extension/unstable-cache.js");
const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
globalThis.__testUnstableCache = unstable_cache;
const { getLiveWhatsAppTemplateCatalog } = await import("@/features/whatsapp/live-templates");
const { templateCatalogCacheTag, TEMPLATE_CATALOG_REVALIDATE_SECONDS } = await import("@/features/whatsapp/template-catalog-cache");
const { serverEnv } = await import("@/core/config/server");

// Only the persistence backend is a stand-in. Next itself decides whether
// to hit the loader, return stale data, or revalidate in the background.
const entries = new Map();
let clock = Date.now();
const backend = {
  async generateSimpleCacheKey(key) {
    assert.ok(!key.includes("managed-test-token"));
    assert.ok(!key.includes("own-test-token"));
    return createHash("sha256").update(key).digest("hex");
  },
  async get(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    return { value: entry.value, isStale: clock - entry.savedAt >= entry.value.revalidate * 1000 };
  },
  async set(key, value, context) {
    assert.equal(value.revalidate, TEMPLATE_CATALOG_REVALIDATE_SECONDS);
    assert.ok(!value.data.body.includes("managed-test-token"));
    entries.set(key, { value, tags: context.tags, savedAt: clock });
  },
};

const client = createFakeSupabase({ whatsapp_integrations: [] });
let calls = 0;
let status = "APPROVED";
let failMeta = false;
let pendingMeta = null;
globalThis.fetch = async () => {
  calls += 1;
  if (pendingMeta) await pendingMeta;
  if (failMeta) throw new Error("Simulated Meta outage");
  return { ok: true, status: 200, json: async () => ({ data: [{
    id: "template-1", name: "gym_update", language: "en", status,
    category: "UTILITY", parameter_format: "NAMED",
    components: [{ type: "BODY", text: "Hello {{name}}" }],
  }] }) };
};

async function render(clientArg = client, org = "org-1", options = { cached: true }) {
  const store = { incrementalCache: backend, isStaticGeneration: false, isDraftMode: false };
  const catalog = await workAsyncStorage.run(store, () => getLiveWhatsAppTemplateCatalog(clientArg, org, options));
  return { catalog, flush: () => Promise.all(Object.values(store.pendingRevalidates ?? {})) };
}

const first = await render();
await first.flush();
assert.equal(first.catalog.ok, true);
assert.equal(calls, 1);
const repeated = await render();
assert.deepEqual(repeated.catalog, first.catalog);
assert.equal(calls, 1, "another page render must reuse the stored catalog");
await render(client, "org-2");
assert.equal(calls, 1, "gyms with the same authorized managed sender may reuse its catalog");

const ownClient = createFakeSupabase({
  whatsapp_integrations: [{ organization_id: "own-org", status: "connected", phone_number_id: "own-phone", waba_id: "own-waba" }],
  whatsapp_secrets: [{ organization_id: "own-org", access_token_encrypted: null }],
});
const own = await render(ownClient, "own-org");
await own.flush();
assert.equal(own.catalog.senderMode, "own_waba");
assert.equal(calls, 2, "a different account must not receive the managed sender's cache");

serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN = "rotated-test-token";
const rotated = await render();
await rotated.flush();
assert.equal(calls, 3, "credential rotation must fetch a new catalog");
serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN = "managed-test-token";
const tag = templateCatalogCacheTag("managed-waba", "managed-test-token");
assert.ok(!tag.includes("managed-test-token"));
serverEnv.META_GRAPH_API_VERSION = "v99.0";
assert.notEqual(templateCatalogCacheTag("managed-waba", "managed-test-token"), tag);
delete serverEnv.META_GRAPH_API_VERSION;

status = "PAUSED";
const live = await render(client, "org-1", {});
assert.equal(live.catalog.templates[0].status, "PAUSED");
assert.equal(live.catalog.templates[0].sendableByMyFitDesk, false);
await render(client, "org-1", {});
assert.equal(calls, 5, "send/schedule callers still fetch live on every check");
assert.equal((await render()).catalog.templates[0].status, "APPROVED", "live checks must not rewrite display data");

clock += (TEMPLATE_CATALOG_REVALIDATE_SECONDS + 1) * 1000;
let finishMeta;
pendingMeta = new Promise((resolve) => { finishMeta = resolve; });
// If page rendering accidentally waits for Meta, fail promptly instead of
// hanging until Graph's timeout; the next line must return the old catalog.
let deadline;
const stale = await Promise.race([
  render(),
  new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error("stale page blocked on Meta")), 1000); }),
]);
clearTimeout(deadline);
assert.equal(stale.catalog.templates[0].status, "APPROVED");
finishMeta();
pendingMeta = null;
await stale.flush();
assert.equal((await render()).catalog.templates[0].status, "PAUSED");

clock += (TEMPLATE_CATALOG_REVALIDATE_SECONDS + 1) * 1000;
failMeta = true;
const consoleError = console.error;
const refreshErrors = [];
console.error = (...args) => refreshErrors.push(args);
try {
  const outage = await render();
  assert.equal(outage.catalog.ok, true);
  await outage.flush();
  assert.equal(refreshErrors.length, 1);
  assert.ok([...entries.values()].some((entry) => entry.value.data.body.includes('"PAUSED"')));
} finally { console.error = consoleError; }

entries.clear();
const coldFailure = await render();
assert.equal(coldFailure.catalog.ok, false);
assert.equal(entries.size, 0, "a failed first fetch must not be cached");
failMeta = false;
status = "APPROVED";
const recovered = await render();
await recovered.flush();
assert.equal(recovered.catalog.ok, true);

// The refresh action expires exactly this sender's tag. Model that backend
// invalidation and confirm the next page fetches fresh before returning.
for (const [key, entry] of entries) if (entry.tags.includes(tag)) entries.delete(key);
status = "REJECTED";
const forced = await render();
await forced.flush();
assert.equal(forced.catalog.templates[0].status, "REJECTED");

// Check the action's gates/invalidation using the same real cache loader.
// The caller's session and RLS client are controlled; no auth/DB requests.
globalThis.__templateCacheActionContext = { role: "owner", organization: { id: "org-1" } };
globalThis.__templateCacheActionClient = client;
const actionStubs = {
  "stub:template-cache-session": "export async function getSessionContext() { return globalThis.__templateCacheActionContext; }",
  "stub:template-cache-client": "export async function createClient() { return globalThis.__templateCacheActionClient; }",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/core/auth/get-session-context") return { url: "stub:template-cache-session", shortCircuit: true };
    if (specifier === "@/core/db/server-client") return { url: "stub:template-cache-client", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in actionStubs) return { format: "module", source: actionStubs[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { refreshWhatsAppMessageTemplates } = await import("@/features/whatsapp/template-catalog-actions");
const expiredTags = [];
let routerRefreshes = 0;
globalThis.__testRouterRefresh = () => { routerRefreshes += 1; };
globalThis.__testUpdateTag = (expiredTag) => {
  expiredTags.push(expiredTag);
  for (const [key, entry] of entries) if (entry.tags.includes(expiredTag)) entries.delete(key);
};
const callsBeforeAction = calls;
globalThis.__templateCacheActionContext.role = "staff";
assert.match((await refreshWhatsAppMessageTemplates()).error, /Only an owner/);
assert.equal(calls, callsBeforeAction);
assert.equal(expiredTags.length, 0);
globalThis.__templateCacheActionContext.role = "owner";
globalThis.__testRateLimitAllow = false;
assert.match((await refreshWhatsAppMessageTemplates()).error, /Wait a minute/);
assert.equal(expiredTags.length, 0);
globalThis.__testRateLimitAllow = true;
status = "APPROVED";
assert.equal((await refreshWhatsAppMessageTemplates()).error, null);
assert.deepEqual(expiredTags, [tag]);
assert.equal(routerRefreshes, 1);
assert.equal(calls, callsBeforeAction, "the action must leave fetching to the refreshed page, not fetch twice");
const afterAction = await render();
await afterAction.flush();
assert.equal(afterAction.catalog.templates[0].status, "APPROVED");
assert.equal(calls, callsBeforeAction + 1);
await render();
assert.equal(calls, callsBeforeAction + 1, "the refreshed page must populate subsequent pages' cache");
failMeta = true;
assert.equal((await refreshWhatsAppMessageTemplates()).error, null);
assert.equal((await render()).catalog.ok, false, "failed forced refresh must show the page's error rather than fake success");
console.log("PASS: persistent reuse, account/credential isolation, live send checks, background refresh, outage recovery, forced refresh and owner/rate-limit gates");
