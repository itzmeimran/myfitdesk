// No real database, delivery or account operations. Exercise the actual
// password policy, OTP verifier, bearer context and mobile route adapters.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { registerHooks } from "node:module";
import "./test-server-hooks.mjs";

const phone = "+919876543210", otp = "012345";
const tokens = { access_token: "fixture-access", refresh_token: "fixture-refresh" };
const fixture = globalThis.__mobileLoginFixture = { passwordError: null, row: null, consumed: true, activated: 0, failures: 0, cookiesUsed: 0, verifyError: null, gate: null, passwordCalls: [] };
fixture.native = { auth: {
  async signInWithPassword(input) { fixture.passwordCalls.push(input); return { data: { session: fixture.passwordError ? null : tokens }, error: fixture.passwordError }; },
  async getSession() { return { data: { session: tokens } }; },
  async verifyOtp(input) { fixture.redeemed = input; return { data: { session: tokens }, error: fixture.verifyError }; },
} };
fixture.cookie = { auth: {
  async getClaims(token = currentBearerToken()) { return { data: { claims: token === "fixture-access" ? { sub: "user" } : null }, error: null }; },
  async verifyOtp(input) { fixture.cookiesUsed++; return fixture.native.auth.verifyOtp(input); },
} };
fixture.service = {
  from(table) {
    let update = false;
    const query = { select() { return this; }, eq() { return this; }, is() { return this; }, lt() { return this; }, order() { return this; }, limit() { return this; },
      update() { update = true; if (table === "staff_memberships") fixture.activated++; return this; },
      async maybeSingle() { return { data: update ? fixture.consumed ? { id: "otp" } : null : fixture.row }; },
    };
    return query;
  },
  async rpc() { fixture.failures++; },
  auth: { admin: {
    async getUserById() { return { data: { user: { email: "staff@example.com" } }, error: null }; },
    async generateLink() { return { data: { properties: { hashed_token: "hash" } }, error: null }; },
  } },
};
const stubs = {
  "@/core/db/server-client": `export async function createClient() { return globalThis.__mobileLoginFixture.cookie; }`,
  "@/core/db/service-client": `export function createServiceClient() { return globalThis.__mobileLoginFixture.service; }`,
  "@/core/db/mobile-auth-client": `export function createMobileAuthClient() { return globalThis.__mobileLoginFixture.native; }`,
  "@/core/config/server": `export const serverEnv = { AUTH_OTP_PEPPER: "fixture-pepper" };`,
  "@/core/config/public": `export const publicEnv = { NEXT_PUBLIC_SUPABASE_URL: "https://fixture.supabase.co" };`,
  "@/core/rate-limit": `export async function checkRateLimit() { return true; }`,
  "@/features/whatsapp/system-messaging": `export async function sendLoginOtp() { throw new Error("Delivery forbidden in unit tests"); }`,
  "@/core/perf/api-monitor": `export const withApiMonitoring = fn => fn; export function noteApiOrganization() {}`,
  "@/app/signup/actions": `export async function signUpForGym() {} export async function resendConfirmationEmail() {}`,
  "@/app/forgot-password/actions": `export async function requestPasswordReset() {}`,
  "@/core/auth/get-session-context": `export async function getSessionContext() { return globalThis.__mobileLoginFixture.resolve(); }`,
  "@/core/auth/workspaces": `export async function listWorkspaces() { return [{ organization_id: "gym", role: "staff", organization: { name: "Gym" } }]; }`,
  "next/server": `export class NextResponse extends Response { static json(body, init) { return new NextResponse(JSON.stringify(body), { ...init, headers: { "Content-Type": "application/json", ...init?.headers } }); } }`,
  "next/navigation": `export function redirect(path) { throw globalThis.__mobileLoginFixture.redirect(path); }`,
  "@supabase/supabase-js": `export function isAuthRetryableFetchError() { return false; }`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return { url: "mobile-test:" + specifier, shortCircuit: true };
    if (specifier.startsWith("next/dist/") && !specifier.endsWith(".js")) return next(specifier + ".js", context);
    if (specifier === "next/navigation") return next("next/navigation.js", context);
    return next(specifier, context);
  },
  load(url, context, next) { return url.startsWith("mobile-test:") ? { format: "module", source: stubs[url.slice(12)], shortCircuit: true } : next(url, context); },
});
const { authenticatePassword } = await import("../src/core/auth/password-sign-in.ts");
const { verifyWhatsAppOtp } = await import("../src/core/auth/whatsapp-otp.ts");
const { currentBearerToken, currentBearerWorkspace, runWithBearerToken } = await import("../src/core/auth/bearer-session.ts");
const { responseForThrown } = await import("../src/core/http/mobile-api.ts");
const { POST } = await import("../src/app/api/mobile/auth/[flow]/route.ts");
const { GET } = await import("../src/app/api/mobile/session/route.ts");
const { getSessionContext } = await import("../src/core/auth/get-session-context.ts");
const { getRedirectError } = await import("next/dist/client/components/redirect.js");
fixture.redirect = path => getRedirectError(path, "replace", 307);
const request = (flow, body) => POST(new Request("https://fixture/mobile", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ flow }) });

let result = await authenticatePassword({ email: " Trainer.One ", password: "secret" }, async () => fixture.native);
assert.equal(result.signedIn, true);
assert.deepEqual(fixture.passwordCalls.at(-1), { email: "trainer.one@staff.myfitdesk.internal", password: "secret" });
const before = fixture.passwordCalls.length;
assert.equal((await authenticatePassword({ email: "", password: "" }, async () => fixture.native)).state.error, "Enter your email or username.");
assert.equal(fixture.passwordCalls.length, before);
for (const [code, expected] of [["over_request_rate_limit", "Too many sign-in attempts"], ["user_banned", "This account has been restricted"], ["bad", "That email or password"]]) {
  fixture.passwordError = { code }; result = await authenticatePassword({ email: "owner@example.com", password: "secret" }, async () => fixture.native); assert.equal(result.signedIn, false); assert.ok(result.state.error.startsWith(expected));
}
fixture.passwordError = { code: "email_not_confirmed" };
assert.equal((await authenticatePassword({ email: "owner@example.com", password: "secret" }, async () => fixture.native)).state.needsVerification, true);
assert.equal((await authenticatePassword({ email: "trainer", password: "secret" }, async () => fixture.native)).state.needsVerification, false);
fixture.passwordError = null;
let response = await request("sign-in", { email: "owner@example.com", password: "secret" });
assert.equal(response.headers.get("Cache-Control"), "no-store"); assert.equal(response.headers.get("set-cookie"), null);
assert.deepEqual((await response.json()).session, tokens);

const validRow = { id: "otp", user_id: "user", otp_hash: createHmac("sha256", "fixture-pepper").update(`${phone}:${otp}`).digest("hex"), expires_at: new Date(Date.now() + 60_000).toISOString(), attempt_count: 0, max_attempts: 5, consumed_at: null };
for (const row of [null, { ...validRow, expires_at: new Date(0).toISOString() }, { ...validRow, attempt_count: 5 }, { ...validRow, consumed_at: "used" }]) { fixture.row = row; assert.equal(await verifyWhatsAppOtp(phone, otp, fixture.native), false); }
fixture.row = validRow;
assert.equal(await verifyWhatsAppOtp(phone, "999999", fixture.native), false); assert.equal(fixture.failures, 1);
fixture.consumed = false; assert.equal(await verifyWhatsAppOtp(phone, otp, fixture.native), false);
fixture.consumed = true;
assert.equal(await verifyWhatsAppOtp(phone, otp, fixture.native), true); assert.equal(fixture.cookiesUsed, 0); assert.equal(fixture.activated, 1);
assert.deepEqual(fixture.redeemed, { token_hash: "hash", type: "magiclink" });
assert.equal(await verifyWhatsAppOtp(phone, otp), true); assert.equal(fixture.cookiesUsed, 1);
response = await request("whatsapp-verify", { phone, otp }); assert.deepEqual((await response.json()).session, tokens);
assert.equal(response.headers.get("Cache-Control"), "no-store"); assert.equal(response.headers.get("set-cookie"), null);
const invalid = await request("whatsapp-verify", { phone, otp: "123" }); assert.equal(invalid.status, 400);

await Promise.all([runWithBearerToken("one", async () => { await Promise.resolve(); assert.equal(currentBearerToken(), "one"); assert.equal(currentBearerWorkspace(), "gym-one"); }, "gym-one"), runWithBearerToken("two", async () => { assert.equal(currentBearerToken(), "two"); assert.equal(currentBearerWorkspace(), "gym-two"); }, "gym-two")]);
assert.equal(currentBearerToken(), undefined);
fixture.resolve = async () => {
  assert.equal(currentBearerToken(), "fixture-access"); assert.equal(currentBearerWorkspace(), "gym");
  if (fixture.gate) throw getRedirectError(fixture.gate, "replace", 307);
  return { email: "staff@example.com", role: "staff", organization: { id: "gym" }, branches: [], billing: {} };
};
const sessionRequest = () => GET(new Request("https://fixture/mobile", { headers: { Authorization: "Bearer fixture-access", "X-MyFitDesk-Workspace": "gym", Cookie: "myfitdesk-workspace=other" } }));
assert.equal((await GET(new Request("https://fixture/mobile"))).status, 401);
assert.equal((await (await sessionRequest()).json()).result.status, "ready");
fixture.gate = "/select-workspace"; assert.equal((await (await sessionRequest()).json()).result.workspaces[0].id, "gym");
for (const [path, code] of [["/access-disabled", "access_disabled"], ["/select-workspace", "select_workspace"], ["/onboarding/set-password", "must_change_password"], ["/account-deactivated", "deactivated"], ["/onboarding/finish", "no_membership"]]) {
  response = responseForThrown(getRedirectError(path, "replace", 307), "test"); assert.equal(response.status, 403); assert.equal((await response.json()).code, code);
}
// Exercise the real resolver as well: a forged workspace never bypasses
// active-membership validation, and the browser cookie cannot supply scope.
fixture.cookie.from = table => {
  const query = { select() { return this; }, eq() { return this; }, order() { return this; },
    async maybeSingle() { return fixture.db[table]; },
    then(resolve, reject) { return Promise.resolve(fixture.db[table]).then(resolve, reject); },
  }; return query;
};
const membership = (id, access = "active") => ({ organization_id: id, access_status: access, role: "staff", organization: { id, name: id }, must_change_password: false });
fixture.db = { staff_memberships: { data: [membership("gym-one"), membership("gym-two")], error: null }, branches: { data: [], error: null }, organization_subscriptions: { data: [], error: null }, user_preferences: { data: null, error: null } };
assert.equal((await runWithBearerToken("fixture-access", () => getSessionContext(), "gym-two")).organization.id, "gym-two");
await assert.rejects(runWithBearerToken("fixture-access", () => getSessionContext(), "forged"), error => error.digest.includes("/select-workspace"));
fixture.db.staff_memberships.data = [membership("gym-one", "disabled")];
await assert.rejects(runWithBearerToken("fixture-access", () => getSessionContext(), "gym-one"), error => error.digest.includes("/access-disabled"));
fixture.db.staff_memberships.data = [membership("gym-one", "invite_pending")];
await assert.rejects(runWithBearerToken("fixture-access", () => getSessionContext()), error => error.digest.includes("/access-disabled"));
fixture.db.staff_memberships.data = [{ ...membership("gym-one"), must_change_password: true }];
await assert.rejects(runWithBearerToken("fixture-access", () => getSessionContext()), error => error.digest.includes("/onboarding/set-password"));
fixture.db.staff_memberships.data = [{ ...membership("gym-one"), deletion_requested_at: "requested" }];
await assert.rejects(runWithBearerToken("fixture-access", () => getSessionContext()), error => error.digest.includes("/account-deactivated"));
console.log("Mobile login: shared password policy, cookie/native OTP, invalid/expired/consumed codes, token transport, bearer isolation and all account gates PASS");
