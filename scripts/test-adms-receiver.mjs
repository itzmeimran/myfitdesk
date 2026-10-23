// eSSL ADMS push receiver: protocol helpers, biometric filter, punch mapping and
// the /iclock request handler (with a fake database). Request shapes are the ones a real eSSL device sent on 2026-10-21.
// Run: npm run test:adms
import assert from "node:assert/strict";
import {
  admsCommandReply,
  admsEndpoint,
  admsHandshakeReply,
  admsReply,
  classifyAdmsRequest,
  describeUploadLines,
  extractFacePhotos,
  firmwareFromInfo,
  isBiometricLine,
  operLogIds,
  parseAttlog,
  parseDeviceCmdResults,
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
  const calls = { checkin: [], ingest: [], claim: [], complete: [], noteIds: [], photos: [] };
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
    async claimCommand(serial) {
      calls.claim.push(serial);
      return overrides.claim ? overrides.claim(serial) : null;
    },
    async completeCommand(serial, id, code, detail) {
      calls.complete.push({ serial, id, code, detail });
      if (overrides.complete) await overrides.complete(serial, id, code, detail);
    },
    async noteIds(serial, pins, source = "discovered") {
      calls.noteIds.push({ serial, pins, source });
      if (overrides.note) await overrides.note(serial, pins);
    },
    async saveFacePhoto(integrationId, pin, jpeg) {
      calls.photos.push({ integrationId, pin, bytes: jpeg.length, magic: jpeg.subarray(0, 3).toString("hex") });
      if (overrides.photo) return overrides.photo(integrationId, pin, jpeg);
      return "saved";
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

await test("a command reply has the form C:<id>:<command> and one line", () => {
  assert.equal(admsCommandReply(12, "INFO"), "C:12:INFO\n");
  assert.equal(admsCommandReply(7, "ENROLL_BIO TYPE=9\tNO=0\tPIN=1001"), "C:7:ENROLL_BIO TYPE=9\tNO=0\tPIN=1001\n");
});

await test("devicecmd bodies parse into id, return code and the line; junk is skipped", () => {
  const results = parseDeviceCmdResults("ID=12&Return=0&CMD=ENROLL_BIO\nID=13&Return=-1&CMD=INFO\nID=x&Return=0\nID=14\nnonsense\n");
  assert.deepEqual(results, [
    { deviceCmdId: 12, returnCode: 0, detail: "ID=12&Return=0&CMD=ENROLL_BIO" },
    { deviceCmdId: 13, returnCode: -1, detail: "ID=13&Return=-1&CMD=INFO" },
  ]);
});

await test("handler: a poll from a linked, active device carries its queued command", async () => {
  const db = fakeDb({ claim: async () => ({ deviceCmdId: 7, command: "INFO" }) });
  const { result, lines } = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(await result.text(), "C:7:INFO\n");
  assert.deepEqual(db.calls.claim, [SN]);
  assert.equal(logEntry(lines).commandSent, true);
  assert.equal(lines.length, 1);
});

await test("handler: a poll with nothing queued is a plain OK", async () => {
  const { result } = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), fakeDb());
  assert.equal(await result.text(), "OK");
});

await test("handler: no command is ever claimed for an unlinked or inactive device, or on a handshake", async () => {
  const unlinked = fakeDb({ checkin: async () => ({ linked: false }), claim: async () => ({ deviceCmdId: 1, command: "INFO" }) });
  assert.equal(await (await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), unlinked)).result.text(), "OK");
  const inactive = fakeDb({ checkin: async () => ({ linked: true, integrationId: "i", timezone: "Asia/Kolkata", active: false }), claim: async () => ({ deviceCmdId: 1, command: "INFO" }) });
  assert.equal(await (await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), inactive)).result.text(), "OK");
  const handshake = fakeDb({ claim: async () => ({ deviceCmdId: 1, command: "INFO" }) });
  await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all`), handshake);
  assert.equal(unlinked.calls.claim.length + inactive.calls.claim.length + handshake.calls.claim.length, 0);
});

await test("handler: a failure while claiming a command never breaks the poll", async () => {
  const db = fakeDb({ claim: async () => { throw new Error("function does not exist"); } });
  const { result } = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "OK");
});

await test("handler: results the device reports are recorded, one per line", async () => {
  const db = fakeDb();
  const body = "ID=12&Return=0&CMD=ENROLL_BIO\nID=13&Return=-2&CMD=INFO\n";
  const { result, lines } = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body }), db);
  assert.equal(await result.text(), "OK");
  assert.deepEqual(db.calls.complete.map((c) => [c.serial, c.id, c.code]), [[SN, 12, 0], [SN, 13, -2]]);
  assert.equal(logEntry(lines).results, 2);
});

await test("handler: a biometric line inside a result is never recorded or logged", async () => {
  const db = fakeDb();
  const body = "ID=12&Return=0&CMD=DATA\nTYPE=9\tPIN=9001\tTMP=SECRETTEMPLATE\n";
  const { lines } = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body }), db);
  assert.equal(db.calls.complete.length, 1);
  assert.ok(!JSON.stringify(db.calls.complete).includes("SECRETTEMPLATE"));
  assert.ok(!lines[0].includes("SECRETTEMPLATE"));
});

await test("handler: a database failure while recording a result is a 503 so the device reports again", async () => {
  const db = fakeDb({ complete: async () => { throw new Error("db down"); } });
  const { result } = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=1&Return=0" }), db);
  assert.equal(result.status, 503);
});

await test("handler: after punches are stored, the IDs seen are noted once each; a failure there changes nothing", async () => {
  const db = fakeDb();
  await run(attlogRequest(ATTLOG), db);
  assert.deepEqual(db.calls.noteIds, [{ serial: SN, pins: ["9001"], source: "discovered" }]);
  const failing = fakeDb({ note: async () => { throw new Error("db down"); } });
  const { result, lines } = await run(attlogRequest(ATTLOG), failing);
  assert.equal(result.status, 200);
  assert.equal(await result.text(), "OK: 2");
  assert.equal(logEntry(lines).noteIdsError, true);
  const refused = fakeDb({ checkin: async () => ({ linked: false }) });
  await run(attlogRequest(ATTLOG), refused);
  assert.equal(refused.calls.noteIds.length, 0, "nothing is noted for a device that is not linked");
});

await test("describeUploadLines: shows record types and identifiers, never a card, password or template value", () => {
  const body = [
    "USER PIN=131\tName=Asha Rao\tPri=0\tPasswd=1234\tCard=987654\tGrp=1\tTZ=0000000100000000",
    "OPLOG 3\t0\t2026-10-22 09:00:00\t131\t0\t0\t0",
    "something odd",
  ].join("\n");
  const lines = describeUploadLines(body);
  assert.equal(lines[0], "USER PIN=131 Name=Asha Rao Pri=0 Passwd=<4> Card=<6> Grp=1 TZ=<16>");
  assert.equal(lines[1], "OPLOG 3 0 2026-10-22 09:00:00 131 0 0 0");
  assert.equal(lines[2], "something odd");
  assert.ok(!lines.join(" ").includes("1234") && !lines.join(" ").includes("987654"));
});

await test("describeUploadLines: bounded in lines, cells and length, and quiet for an empty body", () => {
  assert.deepEqual(describeUploadLines(""), []);
  assert.deepEqual(describeUploadLines("\n\n"), []);
  const many = describeUploadLines(Array.from({ length: 60 }, (_, i) => `USER PIN=${i}`).join("\n"));
  assert.equal(many.length, 26);
  assert.equal(many[25], "…");
  const wide = describeUploadLines(Array.from({ length: 30 }, (_, i) => `F${i}=x`).join("\t"))[0];
  assert.ok(wide.endsWith("…") && wide.length <= 240);
});

await test("handler: an OPERLOG upload logs a safe sample; a punch upload and a command result do not", async () => {
  const db = fakeDb();
  const body = "USER PIN=131\tName=Asha\tCard=555\nFP PIN=131\tFID=0\tTMP=SECRETTEMPLATE\n";
  const { lines } = await captureLogs(() => handleAdmsRequest(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body }), db));
  const entry = logEntry(lines);
  assert.deepEqual(entry.sample, ["USER PIN=131 Name=Asha Card=<3>"]);
  assert.equal(entry.biometricLinesDropped, 1);
  assert.ok(!lines.join(" ").includes("SECRETTEMPLATE") && !lines.join(" ").includes("555"));
  const punch = await captureLogs(() => handleAdmsRequest(attlogRequest(ATTLOG), fakeDb()));
  assert.equal(logEntry(punch.lines).sample, undefined);
  const result = await captureLogs(() => handleAdmsRequest(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=7&Return=0&CMD=DATA\n" }), fakeDb()));
  assert.equal(logEntry(result.lines).sample, undefined);
});

await test("operLogIds: reads the ID from the user operations seen on the device, not from menu, delete or unknown ones", () => {
  const line = (op, obj) => `OPLOG ${op}\t0\t2026-10-22 10:24:45\t${obj}\t0\t0\t0`;
  assert.deepEqual(operLogIds([line(30, 137), line(101, 137), line(68, 137), line(70, 138)].join("\n")), { discovered: ["137", "138"], synced: [] });
  assert.deepEqual(operLogIds(line(4, 0)), { discovered: [], synced: [] }, "entering the menu names nobody");
  assert.deepEqual(operLogIds(line(103, 9001)), { discovered: [], synced: [] }, "a deleted user is not noted as present");
  assert.deepEqual(operLogIds(line(25, 3)), { discovered: [], synced: [] }, "a code not seen yet is ignored, its first field may not be a user");
  assert.deepEqual(operLogIds(line(30, 0)), { discovered: [], synced: [] }, "ID 0 is the no-object value");
});

await test("operLogIds: a USER line is a user the device holds (synced), and nothing unsafe is accepted", () => {
  assert.deepEqual(operLogIds("USER PIN=131\tName=Asha\tPri=0\nUSER PIN=132\tName=Ravi"), { discovered: [], synced: ["131", "132"] });
  assert.deepEqual(operLogIds("USER PIN=bad id!\tName=x\nOPLOG 30\t0\tt\t../etc\t0"), { discovered: [], synced: [] });
  assert.deepEqual(operLogIds(`OPLOG 30\t0\tt\t${"9".repeat(40)}\t0`), { discovered: [], synced: [] }, "longer than 32 characters");
  assert.deepEqual(operLogIds(""), { discovered: [], synced: [] });
  assert.deepEqual(operLogIds("garbage\n\nOPLOG x\ty"), { discovered: [], synced: [] });
  const mixed = operLogIds("OPLOG 30\t0\tt\t7\t0\nUSER PIN=8\tName=n\nUSER PIN=0\tName=zero");
  assert.deepEqual(mixed, { discovered: ["7"], synced: ["8"] });
});

await test("handler: the user list from the device is recorded as synced, in batches, and a failure changes nothing", async () => {
  const lines = Array.from({ length: 1203 }, (_, i) => `USER PIN=${i + 1}\tName=P${i + 1}\tPri=0`).join("\n");
  const db = fakeDb();
  const { result, lines: logs } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: lines }), db);
  assert.equal(result.status, 200);
  assert.equal(db.calls.noteIds.length, 3, "500 + 500 + 203");
  assert.ok(db.calls.noteIds.every((c) => c.source === "synced" && c.pins.length <= 500));
  assert.equal(db.calls.noteIds.reduce((n, c) => n + c.pins.length, 0), 1203);
  assert.equal(logEntry(logs).syncedIds, 1203);
  const failing = fakeDb({ note: async () => { throw new Error("db down"); } });
  const second = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: "USER PIN=1\tName=A" }), failing);
  assert.equal(second.result.status, 200);
  assert.equal(logEntry(second.lines).noteIdsError, true);
});

await test("handler: an OPERLOG that names a new user records the ID without any punch; a failure there changes nothing", async () => {
  const body = "OPLOG 30\t0\t2026-10-22 10:24:45\t137\t0\t0\t0\nOPLOG 4\t0\t2026-10-22 10:24:50\t0\t0\t0\t0\n";
  const db = fakeDb();
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body }), db);
  assert.equal(await result.text(), "OK: 2");
  assert.deepEqual(db.calls.noteIds, [{ serial: SN, pins: ["137"], source: "discovered" }]);
  assert.deepEqual(logEntry(lines).userIds, ["137"]);
  const failing = fakeDb({ note: async () => { throw new Error("db down"); } });
  const second = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body }), failing);
  assert.equal(second.result.status, 200);
  assert.equal(logEntry(second.lines).noteIdsError, true);
  const quiet = fakeDb();
  await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: "OPLOG 4\t0\t2026-10-22 10:02:17\t0\t0\t0\t0\n" }), quiet);
  assert.equal(quiet.calls.noteIds.length, 0, "no ID, no database call");
});

await test("handler: the handshake uses the check-in interval the front desk names (1 to 30 s), and 60 s otherwise", async () => {
  const delayFor = async (value) => {
    const headers = value === null ? {} : { "x-essl-front-desk": value };
    const res = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all`, { headers }), fakeDb());
    return (await res.result.text()).match(/\nDelay=(\d+)\n/)[1];
  };
  assert.equal(await delayFor(null), "60");
  assert.equal(await delayFor("3"), "3");
  assert.equal(await delayFor("2"), "2");
  assert.equal(await delayFor("1"), "1");
  assert.equal(await delayFor("30"), "30");
  for (const bad of ["yes", "0", "31", "999", "-2", "2.5", ""]) assert.equal(await delayFor(bad), "60", `header ${JSON.stringify(bad)}`);
});

// ── Face photo after a face enrollment becomes the profile picture ──
const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(6000, 7)]);
const JPEG_B64 = jpegBytes.toString("base64");
const TEMPLATE_B64 = Buffer.alloc(9000, 3).toString("base64");
const photoLine = (pin = "137", type = "9") => `TYPE=${type}	PIN=${pin}	TMP=${TEMPLATE_B64}	BIOPHOTO=${JPEG_B64}
`;
const emptyTableUpload = (body) => new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&Stamp=9999`, { method: "POST", body });

await test("face photo: the JPEG is found for its enrollment ID, the template next to it is never returned", () => {
  const photos = extractFacePhotos(photoLine("137"));
  assert.equal(photos.length, 1);
  assert.equal(photos[0].pin, "137");
  assert.deepEqual([...photos[0].jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.equal(photos[0].jpeg.length, jpegBytes.length);
  assert.equal(extractFacePhotos(`BIOPHOTO PIN=140	FileName=140.jpg	Type=9	Content=${JPEG_B64}
`)[0].pin, "140", "the record-name shape works too");
});

await test("face photo: anything that is not a face JPEG for a plain ID is ignored", () => {
  assert.deepEqual(extractFacePhotos(photoLine("137", "2")), [], "a fingerprint type");
  assert.deepEqual(extractFacePhotos(`TYPE=9	PIN=137	TMP=${TEMPLATE_B64}
`), [], "a template alone");
  assert.deepEqual(extractFacePhotos(`TYPE=9	PIN=137	BIOPHOTO=${Buffer.alloc(6000, 9).toString("base64")}
`), [], "not a JPEG");
  assert.deepEqual(extractFacePhotos(photoLine("bad pin!")), [], "an ID that is not a plain ID");
  assert.deepEqual(extractFacePhotos(`TYPE=9	PIN=137	BIOPHOTO=${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(100)]).toString("base64")}
`), [], "too small to be a photo");
  assert.deepEqual(extractFacePhotos(`${ATTLOG}`), [], "a punch");
  assert.equal(extractFacePhotos(photoLine("1") + photoLine("2") + photoLine("3") + photoLine("4")).length, 3, "never more than three a request");
});

await test("handler: a face photo is handed over once, the device is answered as always, and the log holds no photo or template", async () => {
  const db = fakeDb();
  const { result, lines } = await run(emptyTableUpload(photoLine("137")), db);
  assert.equal(result.status, 200);
  assert.match(await result.text(), /^OK/);
  assert.deepEqual(db.calls.photos, [{ integrationId: "int-1", pin: "137", bytes: jpegBytes.length, magic: "ffd8ff" }]);
  const entry = logEntry(lines);
  assert.equal(entry.facePhotos, 1);
  assert.equal(entry.facePhotosSaved, 1);
  assert.equal(entry.biometricLinesDropped, 1, "the line is still dropped from everything else");
  assert.ok(!lines.join(" ").includes(JPEG_B64.slice(0, 40)), "no photo in the log");
  assert.ok(!lines.join(" ").includes(TEMPLATE_B64.slice(0, 40)), "no template in the log");
});

await test("handler: nothing is saved for an unlinked or inactive device, and a failure never changes the reply", async () => {
  const unlinked = fakeDb({ checkin: async () => ({ linked: false }) });
  await run(emptyTableUpload(photoLine("137")), unlinked);
  assert.equal(unlinked.calls.photos.length, 0);
  const inactive = fakeDb({ checkin: async () => ({ linked: true, integrationId: "int-1", timezone: "Asia/Kolkata", active: false }) });
  await run(emptyTableUpload(photoLine("137")), inactive);
  assert.equal(inactive.calls.photos.length, 0);

  const broken = fakeDb({ photo: async () => { throw new Error("storage is down"); } });
  const { result, lines } = await run(emptyTableUpload(photoLine("137")), broken);
  assert.equal(result.status, 200, "the device still gets its normal answer");
  assert.equal(logEntry(lines).facePhotoError, "storage is down");

  const skipped = fakeDb({ photo: async () => "skipped" });
  const second = await run(emptyTableUpload(photoLine("137")), skipped);
  assert.equal(logEntry(second.lines).facePhotosSaved, 0);
});

await test("handler: ordinary uploads, punches and templates alone never reach the photo path", async () => {
  const db = fakeDb();
  await run(attlogRequest(ATTLOG), db);
  await run(emptyTableUpload(`TYPE=9	PIN=137	TMP=${TEMPLATE_B64}
`), db);
  await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(db.calls.photos.length, 0);
});

await test("handler: the log shows the field names and sizes of a biometric upload, never a value", async () => {
  const db = fakeDb();
  const body = photoLine("137") + `USER PIN=137\tName=Asha\tCard=998877\tTMP=${TEMPLATE_B64}\n`;
  const { lines } = await run(emptyTableUpload(body), db);
  const entry = logEntry(lines);
  assert.equal(entry.biometricShapes.length, 2);
  assert.match(entry.biometricShapes[0], /^TYPE=9 PIN=137 TMP=<template 12000 chars> BIOPHOTO=<JPEG image \d+ bytes>$/);
  assert.match(entry.biometricShapes[1], /^USER PIN=137 Name=Asha Card=<set> TMP=<template 12000 chars>$/);
  assert.deepEqual(entry.queryKeys, ["SN", "Stamp"]);
  const text = lines.join(" ");
  assert.ok(!text.includes(JPEG_B64.slice(0, 40)) && !text.includes(TEMPLATE_B64.slice(0, 40)) && !text.includes("998877"));
  const results = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=7&Return=-9&CMD=ENROLL_BIO\n" }), fakeDb());
  assert.deepEqual(logEntry(results.lines).resultCodes, [-9], "a failed command's code is in the log");
});

console.log(`\n${checks} ADMS receiver checks passed`);
