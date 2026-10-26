import assert from "node:assert/strict";
import { deviceNetworkAllowed, readAdmsBody, signRelayRequest, verifyRelayRequest, ADMS_MAX_BODY_BYTES } from "../src/features/smart-access/adms-security.ts";
import { handleTrustedAdmsRequest } from "../src/features/smart-access/adms-gateway.ts";

let checks = 0;
async function test(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }
const secret = "independent-test-secret-at-least-32-characters";
const url = "https://dev.myfitdesk.app/iclock/getrequest?SN=DEVICE1";
async function signed({ target = url, method = "GET", body = "", pin = "", now = Date.now(), key = secret } = {}) {
  const headers = await signRelayRequest(target, method, body, key, pin, now);
  return new Request(target, { method, headers, ...(method === "POST" ? { body } : {}) });
}
function database() {
  const seen = new Set();
  const calls = [];
  return {
    calls,
    async acceptRelayRequest(serial, nonce) { calls.push("admit"); if (seen.has(nonce)) return "replay"; seen.add(nonce); return "accepted"; },
    async authorizeHandback(serial, pin, type, no) { calls.push("authorize:" + serial + ":" + pin + ":" + type + ":" + no); return pin === "7" ? { commandId: "command-id", deviceCmdId: 2000000000 } : null; },
    async validateHandback(serial, id) { calls.push("validate"); return id === 2000000000; },
    async invalidateInventory() {}, async noteUserCount() {}, async stageInventory() { return true; },
    async checkin() { calls.push("checkin"); return { linked: true, active: true, integrationId: "integration", timezone: "Asia/Kolkata" }; },
    async claimCommand() { calls.push("claim"); return null; },
    async ingest() { calls.push("ingest"); return { accepted: 0, failed: 0, duplicates: 0 }; },
    async completeCommand() { calls.push("complete"); }, async noteDialect() {}, async noteIds() {}, async saveFacePhoto() { return "skipped"; },
  };
}

await test("HMAC binds the body, method, full path/query, timestamp, nonce and hand-back PIN", async () => {
  const request = await signed({ target: url + "&x=1", method: "POST", body: "payload", pin: "7" });
  assert.ok(await verifyRelayRequest(request, "payload", secret));
  assert.ok(await verifyRelayRequest(request, "payload", secret + "\r\n"), "CLI-added whitespace is normalized on both sides");
  assert.equal(await verifyRelayRequest(request, "changed", secret), null);
  for (const [target, method, header, value] of [
    [url, "POST"], [request.url, "GET"], [request.url, "POST", "x-essl-relay-time", String(Date.now() + 1)],
    [request.url, "POST", "x-essl-relay-nonce", crypto.randomUUID()], [request.url, "POST", "x-essl-handback-pin", "8"],
  ]) {
    const headers = new Headers(request.headers); if (header) headers.set(header, value);
    assert.equal(await verifyRelayRequest(new Request(target, { method, headers }), "payload", secret), null);
  }
  assert.equal(await verifyRelayRequest(request, "payload", secret + "wrong"), null);
});
await test("old and future signatures, malformed envelopes and missing secrets are refused", async () => {
  for (const offset of [-61_000, 61_000]) assert.equal(await verifyRelayRequest(await signed({ now: Date.now() + offset }), "", secret), null);
  assert.equal(await verifyRelayRequest(new Request(url), "", secret), null);
  await assert.rejects(signRelayRequest(url, "GET", "", "short"));
});
await test("network admission is exact, has no wildcard or first-request learning, and rejects missing/invalid config", () => {
  const config = JSON.stringify({ DEVICE1: ["203.0.113.7", "2001:db8::1"] });
  assert.equal(deviceNetworkAllowed(config, "DEVICE1", "203.0.113.7"), true);
  assert.equal(deviceNetworkAllowed(config, "DEVICE1", "2001:0db8:0:0:0:0:0:1"), true);
  for (const [c, sn, ip] of [[config,"DEVICE2","203.0.113.7"],[config,"DEVICE1","203.0.113.8"],[config,"DEVICE1",null],["{}","DEVICE1","203.0.113.7"],["bad","DEVICE1","203.0.113.7"],[undefined,"DEVICE1","203.0.113.7"],[config,"DEVICE1","203.0.113.7, 1.2.3.4"]]) {
    assert.equal(deviceNetworkAllowed(c, sn, ip), false);
  }
});
await test("body limit is enforced without Content-Length, in bytes, before buffering excess", async () => {
  const request = new Request(url, { method: "POST", body: "é".repeat(ADMS_MAX_BODY_BYTES / 2 + 1) });
  await assert.rejects(readAdmsBody(request), (e) => e.status === 413);
  assert.equal(await readAdmsBody(new Request(url, { method: "POST", body: "é" })), "é");
});
await test("unsigned device requests never construct a service client for any public endpoint", async () => {
  let created = 0;
  for (const path of ["cdata?table=ATTLOG", "getrequest?x=1", "devicecmd?x=1", "registry?x=1", "cdata?type=BioData"]) {
    const res = await handleTrustedAdmsRequest(new Request(`https://dev.myfitdesk.app/iclock/${path}&SN=DEVICE1`), secret, () => { created++; return database(); });
    assert.equal(res.status, 403);
  }
  assert.equal(created, 0);
  assert.equal((await handleTrustedAdmsRequest(await signed(), undefined, () => { throw Error("unreachable"); })).status, 503);
});
await test("valid requests reach the receiver once; replay never claims another command", async () => {
  const db = database(); const request = await signed();
  const replay = request.clone();
  assert.equal((await handleTrustedAdmsRequest(request, secret, () => db)).status, 200);
  assert.equal((await handleTrustedAdmsRequest(replay, secret, () => db)).status, 403);
  assert.equal(db.calls.filter((c) => c === "claim").length, 1);
});
await test("database admission failures, inactive devices and rate limits stop all receiver effects", async () => {
  for (const status of ["inactive", "rate_limited", "stale"]) {
    const db = database(); db.acceptRelayRequest = async () => status;
    assert.equal((await handleTrustedAdmsRequest(await signed(), secret, () => db)).status, status === "rate_limited" ? 429 : 403);
    assert.deepEqual(db.calls, []);
  }
  const db = database(); db.acceptRelayRequest = async () => { throw Error("offline"); };
  assert.equal((await handleTrustedAdmsRequest(await signed(), secret, () => db)).status, 503);
});
await test("hand-back is authorized only on BioData for an exact outstanding PIN, never on another endpoint", async () => {
  for (const pin of ["7", "8"]) {
    const db = database();
    const request = await signed({ target: "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&type=BioData", method: "POST", body: `pin=${pin}\ttype=9\tno=0`, pin });
    const res = await handleTrustedAdmsRequest(request, secret, () => db);
    assert.equal(res.status, pin === "7" ? 200 : 403);
    assert.equal(res.headers.get("x-essl-handback-authorized"), pin === "7" ? pin : null);
  }
  const db = database();
  assert.equal((await handleTrustedAdmsRequest(await signed({ pin: "7" }), secret, () => db)).status, 403);
  assert.ok(!db.calls.some((c) => c.startsWith("authorize:")));
});
await test("fingerprint hand-back binds the signed PIN and modality", async () => {
  const db = database();
  const target = "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&type=BioData";
  const response = await handleTrustedAdmsRequest(await signed({ target, method: "POST", body: "pin=7\ttype=1\tno=6", pin: "7" }), secret, () => db);
  assert.equal(response.status, 200);
  assert.ok(db.calls.includes("authorize:DEVICE1:7:1:6"));
  const mismatch = await handleTrustedAdmsRequest(await signed({ target, method: "POST", body: "pin=8\ttype=1\tno=6", pin: "7" }), secret, () => database());
  assert.equal(mismatch.status, 403);
});
await test("held installation check is signed and checks the exact attempt without claiming a queue command", async () => {
  const db=database();
  const res=await handleTrustedAdmsRequest(await signed({target:url+"&mfd_handback_check=2000000000"}),secret,()=>db);
  assert.equal(res.status,200);assert.equal(res.headers.get("x-essl-handback-command"),"2000000000");
  assert.deepEqual(db.calls,["admit","validate"]);
  const refused=await handleTrustedAdmsRequest(await signed({target:url+"&mfd_handback_check=2000000001"}),secret,()=>db);
  assert.equal(refused.status,403);
});
console.log(`\n${checks} ADMS security checks passed`);
