// eSSL ADMS push receiver: protocol helpers, biometric filter, punch mapping and
// the /iclock request handler (with a fake database). Request shapes are the ones a real eSSL device sent on 2026-10-21.
// Run: npm run test:adms
import assert from "node:assert/strict";
import {
  admsEndpoint,
  admsHandshakeReply,
  admsReply,
  classifyAdmsRequest,
  firmwareFromInfo,
  isBiometricLine,
  parseAttlog,
  stripBiometricLines,
} from "@/features/smart-access/adms-protocol";
import { inBatches, punchesToEvents, punchType } from "@/features/smart-access/adms-ingest";
import { handleAdmsRequest } from "@/features/smart-access/adms-receiver";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const SN = "NYU7252101091";
const BASE = "https://www.myfitdesk.app";
const ATTLOG = "9001\t2026-10-21 18:37:21\t255\t15\t0\t0\t0\t0\t0\t0\t\n9001\t2026-10-21 18:38:02\t255\t15\t0\t0\t0\t0\t0\t0\t\n";

async function captureLogs(run) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    return { result: await run(), lines };
  } finally {
    console.log = original;
  }
}

await test("endpoints are recognised with and without .aspx, any case", () => {
  assert.equal(admsEndpoint("/iclock/cdata"), "cdata");
  assert.equal(admsEndpoint("/iclock/cdata.aspx"), "cdata");
  assert.equal(admsEndpoint("/iclock/GetRequest.aspx/"), "getrequest");
  assert.equal(admsEndpoint("/iclock/a/b"), null);
  assert.equal(admsEndpoint("/api/iclock/cdata"), null);
});

await test("requests are classified like the device uses them", () => {
  assert.equal(classifyAdmsRequest("GET", "cdata", null), "handshake");
  assert.equal(classifyAdmsRequest("POST", "cdata", "ATTLOG"), "upload");
  assert.equal(classifyAdmsRequest("POST", "cdata", "OPERLOG"), "upload");
  assert.equal(classifyAdmsRequest("POST", "cdata", "biodata"), "biometric-upload");
  assert.equal(classifyAdmsRequest("POST", "fdata", "USERPIC"), "biometric-upload");
  assert.equal(classifyAdmsRequest("GET", "getrequest", null), "command-poll");
  assert.equal(classifyAdmsRequest("POST", "devicecmd", null), "command-result");
});

await test("handshake asks for logs only, real time, a 60s poll, and never sets the clock", () => {
  const reply = admsHandshakeReply(SN);
  assert.ok(reply.startsWith(`GET OPTION FROM: ${SN}\n`));
  assert.match(reply, /\nTransFlag=TransData AttLog OpLog\n/);
  assert.match(reply, /\nRealtime=1\n/);
  assert.match(reply, /\nDelay=60\n/);
  assert.doesNotMatch(reply, /TimeZone|DateTime|Clock/i);
});

await test("ATTLOG lines parse into pin, local time, state and verify; junk is skipped", () => {
  const punches = parseAttlog(`${ATTLOG}garbage line\n\t2026-10-21 18:00:00\t255\t15\n`);
  assert.deepEqual(punches, [
    { pin: "9001", localTime: "2026-10-21 18:37:21", state: "255", verify: "15" },
    { pin: "9001", localTime: "2026-10-21 18:38:02", state: "255", verify: "15" },
  ]);
});

await test("replies: upload count, plain OK for polls, never a command", () => {
  assert.equal(admsReply("upload", SN, ATTLOG), "OK: 2");
  assert.equal(admsReply("command-poll", SN, ""), "OK");
  assert.equal(admsReply("biometric-upload", SN, "FACE PIN=1"), "OK");
});

await test("biometric lines are recognised by content, whatever table they came in", () => {
  for (const line of [
    "BIODATA Pin=9001\tNo=0\tIndex=0\tType=9\tTmp=/9j/4AAQ",
    "TYPE=9\tPIN=9001\tTMP=abc\tBIOPHOTO=/9j/xyz",
    "USERPIC PIN=9001\tContent=/9j/4AAQ",
    "FP PIN=9001\tFID=0\tSize=1480\tValid=1\tTMP=SkRk",
    "FACE PIN=9001\tFID=0\tTMP=abc",
    "ATTPHOTO PIN=9001\tCmdId=1\tContent=/9j",
  ]) {
    assert.equal(isBiometricLine(line), true, line);
  }
  for (const line of [
    "9001\t2026-10-21 18:37:21\t255\t15\t0\t0\t0\t0\t0\t0\t",
    "USER PIN=9001\tName=Imran\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000100000000",
    "OPLOG 4\t0\t2026-10-21 18:00:00\t0\t0\t0\t0",
  ]) {
    assert.equal(isBiometricLine(line), false, line);
  }
});

await test("stripBiometricLines keeps punches and drops templates", () => {
  const result = stripBiometricLines(`${ATTLOG}TYPE=9\tPIN=9001\tTMP=SECRET\tBIOPHOTO=SECRET2\n`);
  assert.equal(result.dropped, 1);
  assert.ok(!result.body.includes("SECRET"));
  assert.equal(parseAttlog(result.body).length, 2);
});

await test("firmware comes from the first INFO field only", () => {
  assert.equal(firmwareFromInfo("ZAM70-NF24HA-Ver3.3.11,138,141,0,1,192.168.29.83"), "ZAM70-NF24HA-Ver3.3.11");
  assert.equal(firmwareFromInfo(null), null);
  assert.equal(firmwareFromInfo("<script>"), null);
});

await test("punch types: 0 check in, 1 check out, everything else unknown", () => {
  assert.equal(punchType("0"), "check_in");
  assert.equal(punchType("1"), "check_out");
  assert.equal(punchType("255"), "unknown");
  assert.equal(punchType("4"), "unknown");
  assert.equal(punchType(""), "unknown");
});

await test("device wall-clock time is read in the branch timezone, seconds kept", () => {
  const punches = parseAttlog(ATTLOG);
  const ist = punchesToEvents(punches, SN, "Asia/Kolkata");
  assert.equal(ist[0].timestamp, "2026-10-21T13:07:21.000Z");
  assert.equal(ist[1].timestamp, "2026-10-21T13:08:02.000Z");
  assert.deepEqual({ ...ist[0], timestamp: "" }, { enrollment_id: "9001", timestamp: "", type: "unknown", device_id: SN });
  const dubai = punchesToEvents(punches, SN, "Asia/Dubai");
  assert.equal(dubai[0].timestamp, "2026-10-21T14:37:21.000Z");
});

await test("batches never exceed 1000 events", () => {
  assert.deepEqual(inBatches(Array.from({ length: 2500 }, (_, i) => i)).map((b) => b.length), [1000, 1000, 500]);
  assert.deepEqual(inBatches([]), []);
});

// ── The request handler, with a fake database ──
function fakeDb(overrides = {}) {
  const calls = { checkin: [], ingest: [] };
  return {
    calls,
    async checkin(serial, firmware, advance) {
      calls.checkin.push({ serial, firmware, advance });
      if (overrides.checkin) return overrides.checkin(serial, firmware, advance);
      return { linked: true, integrationId: "int-1", timezone: "Asia/Kolkata", active: true };
    },
    async ingest(integrationId, events) {
      calls.ingest.push({ integrationId, events });
      if (overrides.ingest) return overrides.ingest(integrationId, events);
      return { accepted: events.length, duplicates: 0, failed: 0 };
    },
  };
}
const run = (request, db) => captureLogs(() => handleAdmsRequest(request, db));
const attlogRequest = (body) =>
  new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`, { method: "POST", body });
const logEntry = (lines) => JSON.parse(lines[0].slice("[essl-adms] ".length));

await test("handler: handshake returns the option block, checks in without advancing coverage", async () => {
  const db = fakeDb();
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all&pushver=2.4.1&DeviceType=att`), db);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.ok((await result.text()).startsWith(`GET OPTION FROM: ${SN}`));
  assert.deepEqual(db.calls.checkin, [{ serial: SN, firmware: null, advance: false }]);
  assert.equal(lines.length, 1);
  assert.equal(logEntry(lines).kind, "handshake");
});

await test("handler: a poll advances coverage and passes the firmware from INFO", async () => {
  const db = fakeDb();
  const { result } = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}&INFO=ZAM70-NF24HA-Ver3.3.11,138,141`), db);
  assert.equal(await result.text(), "OK");
  assert.deepEqual(db.calls.checkin, [{ serial: SN, firmware: "ZAM70-NF24HA-Ver3.3.11", advance: true }]);
});

await test("handler: handshakes and polls from an unlinked device are still answered normally", async () => {
  const db = fakeDb({ checkin: async () => ({ linked: false }) });
  const handshake = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all`), db);
  assert.ok((await handshake.result.text()).startsWith("GET OPTION FROM:"));
  const poll = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(await poll.result.text(), "OK");
});

await test("handler: a database outage never breaks a handshake or a poll", async () => {
  const db = fakeDb({ checkin: async () => { throw new Error("connection refused"); } });
  const handshake = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all`), db);
  assert.equal(handshake.result.status, 200);
  const poll = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(await poll.result.text(), "OK");
  assert.ok(logEntry(poll.lines).checkinError);
});

await test("handler: punches from a linked, active device are ingested, acknowledged, and logged without identities", async () => {
  const db = fakeDb();
  const { result, lines } = await run(attlogRequest(ATTLOG), db);
  assert.equal(await result.text(), "OK: 2");
  assert.equal(db.calls.ingest.length, 1);
  assert.equal(db.calls.ingest[0].integrationId, "int-1");
  assert.equal(db.calls.ingest[0].events.length, 2);
  assert.equal(db.calls.ingest[0].events[0].timestamp, "2026-10-21T13:07:21.000Z");
  assert.equal(db.calls.ingest[0].events[0].device_id, SN);
  assert.deepEqual(db.calls.checkin, [{ serial: SN, firmware: null, advance: false }]);
  const entry = logEntry(lines);
  assert.equal(entry.outcome, "ingested");
  assert.equal(entry.accepted, 2);
  assert.ok(!lines[0].includes("9001"), "no enrollment ID in the log");
});

await test("handler: punches from an unlinked device are refused (503) so the device keeps them", async () => {
  const db = fakeDb({ checkin: async () => ({ linked: false }) });
  const { result, lines } = await run(attlogRequest(ATTLOG), db);
  assert.equal(result.status, 503);
  assert.equal(db.calls.ingest.length, 0);
  assert.equal(logEntry(lines).outcome, "device-unlinked");
});

await test("handler: punches from a linked but inactive device are refused (503) and not ingested", async () => {
  const db = fakeDb({ checkin: async () => ({ linked: true, integrationId: "int-1", timezone: "Asia/Kolkata", active: false }) });
  const { result, lines } = await run(attlogRequest(ATTLOG), db);
  assert.equal(result.status, 503);
  assert.equal(db.calls.ingest.length, 0);
  assert.equal(logEntry(lines).outcome, "device-inactive");
});

await test("handler: a database failure while ingesting is a 503, not an acknowledgement", async () => {
  const failingIngest = fakeDb({ ingest: async () => { throw new Error("db down"); } });
  assert.equal((await run(attlogRequest(ATTLOG), failingIngest)).result.status, 503);
  const failingCheckin = fakeDb({ checkin: async () => { throw new Error("db down"); } });
  assert.equal((await run(attlogRequest(ATTLOG), failingCheckin)).result.status, 503);
});

await test("handler: more than 1000 punches go in several ingest calls", async () => {
  const body = Array.from({ length: 1500 }, (_, i) => `${1000 + i}\t2026-10-21 18:${String(i % 60).padStart(2, "0")}:00\t255\t15\t0`).join("\n");
  const db = fakeDb();
  const { result } = await run(attlogRequest(body), db);
  assert.equal(await result.text(), "OK: 1500");
  assert.deepEqual(db.calls.ingest.map((c) => c.events.length), [1000, 500]);
});

await test("handler: a biometric line mixed into ATTLOG is dropped, never ingested or logged", async () => {
  const secret = "SECRETTEMPLATE";
  const db = fakeDb();
  const { result, lines } = await run(attlogRequest(`${ATTLOG}TYPE=9\tPIN=7777\tTMP=${secret}\tBIOPHOTO=${secret}\n`), db);
  assert.equal(result.status, 200);
  assert.equal(db.calls.ingest[0].events.length, 2);
  assert.ok(!JSON.stringify(db.calls.ingest).includes(secret));
  assert.ok(!lines[0].includes(secret));
  assert.equal(logEntry(lines).biometricLinesDropped, 1);
});

await test("handler: a template posted with an empty table is acknowledged, touches no database and is never logged", async () => {
  const secret = "/9j/4AAQSkZJRgABAQ-SECRET";
  const db = fakeDb();
  const { result, lines } = await run(
    new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}`, { method: "POST", body: `TYPE=9\tPIN=9001\tTMP=${secret}\tBIOPHOTO=${secret}` }),
    db,
  );
  assert.equal(result.status, 200);
  assert.equal(db.calls.checkin.length + db.calls.ingest.length, 0);
  assert.ok(!lines[0].includes(secret));
});

await test("handler: biometric table uploads and OPERLOG are acknowledged without touching the database", async () => {
  const db = fakeDb();
  const bio = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=BIODATA`, { method: "POST", body: "BIODATA Pin=9001\tTmp=SECRET" }), db);
  assert.equal(await bio.result.text(), "OK");
  assert.ok(!bio.lines[0].includes("SECRET"));
  const oper = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: "OPLOG 4\t0\t2026-10-21 18:00:00\n" }), db);
  assert.equal(await oper.result.text(), "OK: 1");
  assert.equal(db.calls.checkin.length + db.calls.ingest.length, 0);
});

await test("handler: missing or malformed serial is refused and not logged", async () => {
  for (const query of ["", "?SN=", "?SN=bad%20serial", `?SN=${"x".repeat(65)}`]) {
    const db = fakeDb();
    const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx${query}`), db);
    assert.equal(result.status, 400, query);
    assert.equal(lines.length, 0, query);
    assert.equal(db.calls.checkin.length, 0);
  }
});

await test("handler: paths deeper than one segment are 404", async () => {
  const { result, lines } = await run(new Request(`${BASE}/iclock/a/b?SN=${SN}`), fakeDb());
  assert.equal(result.status, 404);
  assert.equal(lines.length, 0);
});

await test("handler: an oversized declared body is refused before reading", async () => {
  const request = new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=ATTLOG`, {
    method: "POST",
    body: "x",
    headers: { "content-length": String(2 * 1024 * 1024) },
  });
  const db = fakeDb();
  const { result } = await run(request, db);
  assert.equal(result.status, 413);
  assert.equal(db.calls.checkin.length, 0);
});

console.log(`\n${checks} ADMS receiver checks passed`);
