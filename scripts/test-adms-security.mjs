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
    async reportOffline(serial) { calls.push("offline:" + serial); },
    async discover(serial) { calls.push("discover:" + serial); return serial === "LINKED1"; },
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
await test("the relay's offline report is signed, admitted once, recorded, and answers OK without touching the device queue", async () => {
  const db = database();
  const request = await signed({ target: url + "&mfd_presence=offline" });
  const res = await handleTrustedAdmsRequest(request, secret, () => db);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "OK");
  assert.deepEqual(db.calls, ["admit", "offline:DEVICE1"], "no check-in, no command claim");
  const replay = await handleTrustedAdmsRequest(request, secret, () => db);
  assert.equal(replay.status, 403, "the same signed report cannot be replayed");
  assert.equal(db.calls.filter((c) => c.startsWith("offline")).length, 1);
});
await test("the relay's registry question is signed and admitted once, says linked or not, and touches nothing else", async () => {
  const db = database();
  const unlinked = await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_discover=1" }), secret, () => db);
  assert.equal(unlinked.status, 200);
  assert.equal(unlinked.headers.get("x-essl-known"), "0");
  const linked = await handleTrustedAdmsRequest(await signed({ target: "https://dev.myfitdesk.app/iclock/getrequest?SN=LINKED1&mfd_discover=1" }), secret, () => db);
  assert.equal(linked.headers.get("x-essl-known"), "1");
  assert.deepEqual(db.calls, ["admit", "discover:DEVICE1", "admit", "discover:LINKED1"], "no check-in, no command claim, no ingest");
  const replayed = await signed({ target: url + "&mfd_discover=1" });
  assert.equal((await handleTrustedAdmsRequest(replayed, secret, () => db)).status, 200);
  assert.equal((await handleTrustedAdmsRequest(replayed, secret, () => db)).status, 403, "the same signed question cannot be replayed");
});
await test("the registry question is refused unless it is a plain signed GET to getrequest with the flag exactly '1'", async () => {
  const db = database();
  for (const query of ["&mfd_discover=", "&mfd_discover=2", "&mfd_discover=1&mfd_presence=offline", "&mfd_discover=1&mfd_mirror=1", "&mfd_discover=1&mfd_handback_check=2000000000"]) {
    assert.equal((await handleTrustedAdmsRequest(await signed({ target: url + query }), secret, () => db)).status, 403, query);
  }
  assert.equal((await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_discover=1", method: "POST", body: "x" }), secret, () => db)).status, 403);
  assert.equal((await handleTrustedAdmsRequest(await signed({ target: "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&mfd_discover=1" }), secret, () => db)).status, 403);
  assert.equal((await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_discover=1", pin: "7" }), secret, () => db)).status, 403);
  assert.equal((await handleTrustedAdmsRequest(new Request(url + "&mfd_discover=1"), secret, () => db)).status, 403, "unsigned");
  assert.ok(!db.calls.some((c) => c.startsWith("discover")), "none of those reached the database");
});
await test("an offline report is refused unless it is a signed GET to getrequest saying exactly 'offline'", async () => {
  const db = database();
  for (const query of ["&mfd_presence=online", "&mfd_presence=", "&mfd_presence=OFFLINE"]) {
    const res = await handleTrustedAdmsRequest(await signed({ target: url + query }), secret, () => db);
    assert.equal(res.status, 403, query);
  }
  const post = await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_presence=offline", method: "POST", body: "x" }), secret, () => db);
  assert.equal(post.status, 403);
  const wrongEndpoint = await handleTrustedAdmsRequest(await signed({ target: "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&mfd_presence=offline" }), secret, () => db);
  assert.equal(wrongEndpoint.status, 403);
  const unsigned = await handleTrustedAdmsRequest(new Request(url + "&mfd_presence=offline"), secret, () => db);
  assert.equal(unsigned.status, 403);
  const tampered = new Request(url + "&mfd_presence=offline", { headers: (await signed({ target: url + "&mfd_presence=offline" })).headers });
  const swapped = new Request(url + "&mfd_presence=offline&SN=OTHER", { headers: tampered.headers });
  assert.equal((await handleTrustedAdmsRequest(swapped, secret, () => db)).status, 403, "a signature for one URL does not cover another");
  assert.ok(!db.calls.some((c) => c.startsWith("offline")), "none of those reached the database");
});
await test("a mirrored copy is recorded but never gets a command, completes one, touches the ID ledger or takes a face", async () => {
  const calls = [];
  const db = { ...database(),
    async claimCommand() { calls.push("claim"); return { deviceCmdId: 1, command: "x" }; },
    async completeCommand() { calls.push("complete"); },
    async noteIds() { calls.push("noteIds"); }, async stageInventory() { calls.push("stage"); return true; },
    async invalidateInventory() { calls.push("invalidate"); },
    async checkin() { calls.push("checkin"); return { linked: true, active: true, integrationId: "integration", timezone: "Asia/Kolkata" }; },
    async ingest() { calls.push("ingest"); return { accepted: 1, failed: 0, duplicates: 0 }; } };
  const poll = await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_mirror=1" }), secret, () => db);
  assert.equal(poll.status, 200);
  assert.ok(!(await poll.text()).startsWith("C:"), "no command is handed out");
  const punch = await handleTrustedAdmsRequest(await signed({ target: "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&table=ATTLOG&mfd_mirror=1", method: "POST", body: "9001\t2026-10-21 18:37:21\t255\t15\t0\t0\t0\t0\t0\t0\t\n" }), secret, () => db);
  assert.equal(punch.status, 200);
  const result = await handleTrustedAdmsRequest(await signed({ target: "https://dev.myfitdesk.app/iclock/devicecmd?SN=DEVICE1&mfd_mirror=1", method: "POST", body: "ID=5&Return=0&CMD=DATA\n" }), secret, () => db);
  assert.equal(result.status, 200);
  for (const never of ["claim", "complete", "noteIds", "stage", "invalidate"]) assert.ok(!calls.includes(never), never + " must not run for a mirror");
  assert.ok(calls.includes("checkin") && calls.includes("ingest"), "online state and punches are recorded");
});
await test("the mirror flag has one valid value and cannot carry a hand-back or an installation check", async () => {
  const db = database();
  for (const flag of ["0", "", "true"]) {
    assert.equal((await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_mirror=" + flag }), secret, () => db)).status, 403);
  }
  assert.equal((await handleTrustedAdmsRequest(await signed({ target: url + "&mfd_mirror=1&mfd_handback_check=2000000000" }), secret, () => db)).status, 403);
  const bio = "https://dev.myfitdesk.app/iclock/cdata?SN=DEVICE1&table=BIODATA&mfd_mirror=1";
  assert.equal((await handleTrustedAdmsRequest(await signed({ target: bio, method: "POST", body: "BIODATA Pin=7\tNo=0\tType=9\tTmp=AAAA\n", pin: "7" }), secret, () => db)).status, 403);
  assert.ok(!db.calls.some((c) => c.startsWith("authorize")), "no authorization for a mirror");
});
console.log(`\n${checks} ADMS security checks passed`);
