/**
 * The API request monitor's recording rules (src/core/perf/api-monitor-utils.ts).
 *
 * Run: `npm run test:api-monitor`
 *
 * Every branch here decides what lands in a telemetry table that a platform
 * admin reads, so a miss is invisible to tsc/eslint/next build and costly:
 *  * a concrete URL recorded instead of its pattern explodes the endpoint
 *    table AND writes gym ids and invoice ids into telemetry;
 *  * an error message recorded raw can carry a token, an email, a phone
 *    number or an OTP.
 */
import assert from "node:assert/strict";
import {
  classifyError,
  formatRequestId,
  isUuid,
  resolveEnvironment,
  routePattern,
  scrubMessage,
} from "@/core/perf/api-monitor-utils";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

const ORG = "8f1c2d3e-4a5b-4c6d-8e7f-90a1b2c3d4e5";

test("route pattern replaces dynamic values with their [name]", () => {
  assert.equal(
    routePattern(`/api/webhooks/payments/razorpay/${ORG}`, { provider: "razorpay", organizationId: ORG }),
    "/api/webhooks/payments/[provider]/[organizationId]",
  );
  assert.equal(routePattern("/api/mobile/actions/addMember", { action: "addMember" }), "/api/mobile/actions/[action]");
});

test("route pattern leaves static routes and unrelated segments alone", () => {
  assert.equal(routePattern("/api/cron/reminders", undefined), "/api/cron/reminders");
  // A param value equal to a *substring* of a literal segment must not clobber it.
  assert.equal(routePattern("/api/mobile/reports/export", { action: "port" }), "/api/mobile/reports/export");
});

test("route pattern handles url-encoded values and catch-all arrays", () => {
  assert.equal(routePattern("/api/x/a%20b", { name: "a b" }), "/api/x/[name]");
  assert.equal(routePattern("/api/files/a/b/c", { path: ["a", "b", "c"] }), "/api/files/[path]");
});

test("scrub removes JWTs, bearer tokens and key=value credentials", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.ok(!scrubMessage(`bad token ${jwt}`).includes("eyJ"));
  assert.ok(!scrubMessage("Authorization: Bearer abc.def.ghi").includes("abc.def"));
  assert.ok(!scrubMessage("password=hunter2 failed").includes("hunter2"));
  assert.ok(!scrubMessage("otp: 483920").includes("483920"));
  assert.ok(!scrubMessage("key rzp_live_AbCdEf123456 rejected").includes("AbCdEf"));
});

test("scrub removes emails, phone numbers and long opaque strings", () => {
  assert.ok(!scrubMessage("no user for someone@example.com").includes("someone@example.com"));
  assert.ok(!scrubMessage("send failed to +91 98123 45678").includes("98123"));
  assert.ok(!scrubMessage(`bad id ${"a1b2c3d4".repeat(6)}`).includes("a1b2c3d4a1b2"));
});

test("scrub keeps an ordinary message readable, and bounds its length", () => {
  assert.equal(scrubMessage("Cannot read properties of undefined"), "Cannot read properties of undefined");
  assert.ok(scrubMessage("x ".repeat(400)).length <= 300);
  assert.equal(scrubMessage(""), null);
  assert.equal(scrubMessage(null), null);
});

test("error classification: thrown wins, then 5xx, then 4xx, then none", () => {
  assert.deepEqual(classifyError(500, new TypeError("boom")), { type: "TypeError", message: "boom" });
  assert.equal(classifyError(502, undefined).type, "http_5xx");
  assert.equal(classifyError(404, undefined).type, "http_4xx");
  assert.deepEqual(classifyError(200, undefined), { type: null, message: null });
  // A 5xx that was not thrown has no message to record — nothing is invented.
  assert.equal(classifyError(500, undefined).message, null);
});

test("a thrown error's message is scrubbed before it is recorded", () => {
  const { message } = classifyError(500, new Error("lookup failed for someone@example.com"));
  assert.ok(!message.includes("someone@example.com"));
});

test("request ids: uuid detection and the req_ display form", () => {
  assert.equal(isUuid(ORG), true);
  assert.equal(isUuid("nope"), false);
  assert.equal(isUuid(null), false);
  assert.equal(formatRequestId(ORG), "req_8f1c2d3e4a5b");
});

test("environment: Vercel's own value wins, else NODE_ENV, never 'production' by accident", () => {
  assert.equal(resolveEnvironment("preview", "production"), "preview");
  assert.equal(resolveEnvironment(undefined, "production"), "production");
  assert.equal(resolveEnvironment(undefined, "development"), "development");
  assert.equal(resolveEnvironment(undefined, undefined), "development");
});

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`\n✗ ${name}\n  ${error.message}`);
  }
  console.error(`\n${passed}/${passed + failures.length} api-monitor tests passed`);
  process.exit(1);
}
console.log(`\n${passed}/${passed} api-monitor tests passed`);
