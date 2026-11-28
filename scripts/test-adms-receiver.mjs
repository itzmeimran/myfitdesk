// eSSL ADMS push receiver: protocol helpers, biometric filter, punch mapping and
// the /iclock request handler (with a fake database). Request shapes are the ones a real eSSL device sent on 2026-10-21.
// Run: npm run test:adms
import assert from "node:assert/strict";
import {
  RELAY_COMMAND_ID_BASE,
  accessOutcome,
  admsCommandReply,
  bioHandbackCommand,
  isBioDataUpload,
  isRelayCommandId,
  parseBioDataUpload,
  relayCommandId,
  withoutTemplate,
  admsEndpoint,
  admsHandshakeReply,
  admsReply,
  admsTable,
  classifyAdmsRequest,
  describeUploadLines,
  eventCounts,
  eventShapes,
  extractFacePhotos,
  firmwareFromInfo,
  deviceUserCount,
  hasUserMutation,
  grantedPunches,
  isBiometricLine,
  operLogIds,
  parseAttlog,
  parseDeviceCmdResults,
  parseRtlog,
  queryRowPins,
  registryCodeFor,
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
  assert.equal(classifyAdmsRequest("POST", "cdata", "EnrollInfoData"), "biometric-upload", "RFID card numbers are never logged as ordinary uploads");
  assert.equal(classifyAdmsRequest("POST", "cdata", null, "EnrollInfoData"), "biometric-upload");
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
  const calls = { checkin: [], ingest: [], claim: [], complete: [], noteIds: [], photos: [], dialect: [], stages: [], counts: [], invalidations: [] };
  return {
    calls,
    async noteDialect(serial, dialect) {
      calls.dialect.push({ serial, dialect });
      if (overrides.dialect) await overrides.dialect(serial, dialect);
    },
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
    async stageInventory(serial, pins, deviceCmdId) {
      calls.stages.push({ serial, pins, deviceCmdId });
      if (overrides.stage) return overrides.stage(serial, pins, deviceCmdId);
      if (overrides.note) await overrides.note(serial, pins);
      return true;
    },
    async noteUserCount(serial, count) { calls.counts.push({ serial, count }); },
    async invalidateInventory(serial) { calls.invalidations.push(serial); },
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

await test("handler: a combined claim is answered as one reply, lines in order", async () => {
  const db = fakeDb({
    claim: async () => ({
      deviceCmdId: 21,
      command: "DATA UPDATE user Pin=GS1A",
      batch: [
        { deviceCmdId: 22, command: "DATA UPDATE userauthorize Pin=GS1A" },
        { deviceCmdId: 23, command: "ENROLL_BIO TYPE=1\tNO=0\tPIN=GS1A" },
      ],
    }),
  });
  const { result, lines } = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), db);
  assert.equal(await result.text(),
    "C:21:DATA UPDATE user Pin=GS1A\nC:22:DATA UPDATE userauthorize Pin=GS1A\nC:23:ENROLL_BIO TYPE=1\tNO=0\tPIN=GS1A\n");
  assert.equal(logEntry(lines).batched, 3);
  const single = await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`), fakeDb({ claim: async () => ({ deviceCmdId: 7, command: "INFO", batch: [] }) }));
  assert.equal(await single.result.text(), "C:7:INFO\n", "an empty batch is the plain single reply");
  assert.equal(logEntry(single.lines).batched, undefined);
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

await test("handler: a multiline T&A INFO result saves firmware and an exact zero-user inventory count", async () => {
  const db = fakeDb();
  const body = [
    "ID=17&Return=0&CMD=INFO",
    "~SerialNumber=X990-PRIVATE",
    "FWVersion=Ver 6.60 Apr 13 2022",
    "~UserCount=0,~FPCount=0,~MaxUserCount=10000",
    "",
  ].join("\n");
  const { lines } = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body }), db);
  assert.deepEqual(db.calls.counts, [{ serial: SN, count: 0 }]);
  assert.deepEqual(db.calls.checkin, [{ serial: SN, firmware: "Ver 6.60 Apr 13 2022", advance: false }]);
  assert.equal(db.calls.complete[0].detail, "ID=17&Return=0&CMD=INFO");
  assert.ok(!lines.join(" ").includes("X990-PRIVATE"), "INFO continuation fields stay out of logs");
});

await test("handler: firmware is ignored outside a successful INFO result", async () => {
  const db = fakeDb();
  const body = "ID=17&Return=-2&CMD=INFO\nFWVersion=FailedVersion\nID=18&Return=0&CMD=DATA\nFWVersion=UnrelatedVersion";
  const { result } = await run(new Request(BASE + "/iclock/devicecmd.aspx?SN=" + SN, { method: "POST", body }), db);
  assert.equal(await result.text(), "OK");
  assert.deepEqual(db.calls.checkin, []);
});

await test("handler: INFO capacity without UserCount is never treated as inventory size", async () => {
  const db = fakeDb();
  const body = "ID=18&Return=0&CMD=INFO\n~MaxUserCount=10000\n";
  await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body }), db);
  assert.deepEqual(db.calls.counts, []);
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

await test("handler: full user lists are staged in batches; persistence failures request retry", async () => {
  const lines = Array.from({ length: 1203 }, (_, i) => `USER PIN=${i + 1}\tName=P${i + 1}\tPri=0`).join("\n");
  const db = fakeDb();
  const { result, lines: logs } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: lines }), db);
  assert.equal(result.status, 200);
  assert.equal(db.calls.stages.length, 3, "500 + 500 + 203");
  assert.ok(db.calls.stages.every((c) => c.pins.length <= 500));
  assert.equal(db.calls.stages.reduce((n, c) => n + c.pins.length, 0), 1203);
  assert.equal(logEntry(logs).syncedIds, 1203);
  const failing = fakeDb({ note: async () => { throw new Error("db down"); } });
  const second = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: "USER PIN=1\tName=A" }), failing);
  assert.equal(second.result.status, 503);
  assert.equal(logEntry(second.lines).outcome, "error");
});

await test("handler: user mutations invalidate inventory and record discovery; failures request retry", async () => {
  const body = "OPLOG 30\t0\t2026-10-22 10:24:45\t137\t0\t0\t0\nOPLOG 4\t0\t2026-10-22 10:24:50\t0\t0\t0\t0\n";
  const db = fakeDb();
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body }), db);
  assert.equal(await result.text(), "OK: 2");
  assert.deepEqual(db.calls.noteIds, [{ serial: SN, pins: ["137"], source: "discovered" }]);
  assert.equal(logEntry(lines).discoveredIds, 1);
  const failing = fakeDb({ note: async () => { throw new Error("db down"); } });
  const second = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body }), failing);
  assert.equal(second.result.status, 503);
  assert.equal(logEntry(second.lines).outcome, "error");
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

await test("handler: the log never holds a template, a photo or a card, and records a failed command's code", async () => {
  const db = fakeDb();
  const body = photoLine("137") + `USER PIN=137\tName=Asha\tCard=998877\tTMP=${TEMPLATE_B64}\n`;
  const { lines } = await run(emptyTableUpload(body), db);
  const text = lines.join(" ");
  assert.ok(!text.includes(JPEG_B64.slice(0, 40)) && !text.includes(TEMPLATE_B64.slice(0, 40)) && !text.includes("998877"));
  const results = await run(new Request(`${BASE}/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=7&Return=-9&CMD=ENROLL_BIO\n" }), fakeDb());
  assert.deepEqual(logEntry(results.lines).resultCodes, [-9], "a failed command's code is in the log");
});

// ── The access-control (AC Push) dialect, as the real device behaved on 2026-10-24 ──
const RTLOG =
  "time=2026-10-24 21:51:03\tpin=9988\tcardno=\teventaddr=1\tevent=23\tinoutstatus=0\tverifytype=15\tindex=1\n" +
  "time=2026-10-24 22:30:11\tpin=9988\tcardno=\teventaddr=1\tevent=3\tinoutstatus=0\tverifytype=15\tindex=2\n" +
  "time=2026-10-24 22:31:00\tpin=0\tcardno=\teventaddr=1\tevent=206\tinoutstatus=0\tverifytype=200\tindex=3\n" +
  "time=2026-10-24 22:32:09\tpin=9989\tcardno=\teventaddr=1\tevent=3\tinoutstatus=0\tverifytype=1\tindex=4\n";
const acRequest = (path, init) => new Request(`${BASE}/iclock/${path}${path.includes("?") ? "&" : "?"}SN=${SN}`, init);

await test("AC dialect: requests are classified, and a query answer's table comes from tablename", () => {
  assert.equal(classifyAdmsRequest("POST", "registry", null), "registry");
  assert.equal(classifyAdmsRequest("GET", "push", null), "session-options");
  assert.equal(classifyAdmsRequest("POST", "push", null), "session-options", "the device POSTs it (seen live 2026-10-25)");
  assert.equal(classifyAdmsRequest("POST", "querydata", "USER"), "query-result");
  assert.equal(classifyAdmsRequest("POST", "querydata", "TEMPLATEV10"), "biometric-upload");
  assert.equal(classifyAdmsRequest("POST", "rtlog", null), "access-event");
  assert.equal(classifyAdmsRequest("POST", "rtstate", null), "access-event");
  assert.equal(classifyAdmsRequest("GET", "registry", null), "unknown");
  assert.equal(admsTable(new URLSearchParams("tablename=user")), "USER");
  assert.equal(admsTable(new URLSearchParams("table=attlog&tablename=user")), "ATTLOG");
  assert.equal(admsTable(new URLSearchParams("tablename=a;b")), null);
});

await test("AC dialect: the registry code is stable per device and differs between devices", () => {
  assert.match(registryCodeFor(SN), /^[0-9a-f]{16}$/);
  assert.equal(registryCodeFor(SN), registryCodeFor(SN));
  assert.notEqual(registryCodeFor(SN), registryCodeFor("OTHER00000001"));
  assert.equal(admsReply("registry", SN, ""), `RegistryCode=${registryCodeFor(SN)}`);
});

await test("AC dialect: session options ask for door transactions in real time, never the user table", () => {
  const options = admsReply("session-options", SN, "", 2);
  assert.match(options, /\nRequestDelay=2\n/);
  assert.match(options, /\nTransTables=Transaction\n/);
  assert.doesNotMatch(options, /TransTables=[^\n]*User/);
  assert.match(options, /\nRealtime=1\n/);
  assert.doesNotMatch(options, /TimeZone|DateTime/i);
});

await test("AC dialect: door events parse into time, person, code, door and verify type; junk is skipped", () => {
  const events = parseRtlog(`${RTLOG}garbage\ntime=bad\tevent=3\ntime=2026-10-24 22:00:00\tpin=1\tevent=x\n`);
  assert.equal(events.length, 4);
  assert.deepEqual(events[1], { time: "2026-10-24 22:30:11", pin: "9988", event: 3, door: "1", verifyType: "15" });
  assert.equal(events[2].pin, "", "pin 0 is nobody");
  assert.deepEqual(eventCounts(events), { 23: 1, 3: 2, 206: 1 });
  assert.equal(parseRtlog("time=2026-10-24 22:30:11,pin=7,event=3,eventaddr=1,verifytype=15")[0].pin, "7", "commas work too");
  for (const event of events) assert.ok(!("cardno" in event));
});

await test("AC dialect: only a verified event naming a person is attendance; refusals and sensor rows are not", () => {
  assert.equal(accessOutcome(3), "granted");
  for (const code of [23, 29, 48]) assert.equal(accessOutcome(code), "denied", String(code));
  assert.equal(accessOutcome(206), "other");
  const punches = grantedPunches(parseRtlog(RTLOG));
  assert.deepEqual(punches.map((p) => [p.pin, p.localTime, p.state, p.verify]), [
    ["9988", "2026-10-24 22:30:11", "255", "15"],
    ["9989", "2026-10-24 22:32:09", "255", "1"],
  ]);
});

await test("AC dialect: a fingerprint success reported as code 1 is attendance when it names a person (prod 2026-11-02)", () => {
  assert.equal(accessOutcome(1), "granted");
  const rows = [
    "time=2026-11-02 18:14:53\tpin=TA90324A\tcardno=0\teventaddr=1\tevent=1\tinoutstatus=0\tverifytype=1\tindex=5",
    "time=2026-11-02 18:08:36\tpin=TA90324A\tcardno=0\teventaddr=1\tevent=29\tinoutstatus=0\tverifytype=1\tindex=4",
    "time=2026-11-02 18:06:40\tpin=0\tcardno=0\teventaddr=1\tevent=1\tinoutstatus=0\tverifytype=0\tindex=3",
  ].join("\n") + "\n";
  const events = parseRtlog(rows);
  assert.deepEqual(grantedPunches(events).map((p) => [p.pin, p.localTime]), [["TA90324A", "2026-11-02 18:14:53"]],
    "the denied row and the row naming nobody are not punches");
  assert.deepEqual(eventShapes(events), { "1/v1/pin": 1, "29/v1/pin": 1, "1/v0/-": 1 });
  assert.ok(!JSON.stringify(eventShapes(events)).includes("TA90324A"), "no enrollment ID in the log shape");
});

await test("AC dialect: user-table answers give the IDs and nothing else from the row", () => {
  const pins = queryRowPins("uid=1 cardno= pin=9988 password=hunter2 group=1 starttime=0 endtime=0 name=MFD privilege=0 disable=0 verify=0\nuid=2\tpin=9989\tgroup=1\nuid=3 pin=0\nnopin=5\n");
  assert.deepEqual(pins, ["9988", "9989"]);
});

await test("handler (AC): registration and session options answer without touching the database", async () => {
  const db = fakeDb();
  const registry = await run(acRequest("registry.aspx", { method: "POST", body: "DeviceType=acc,LockCount=1,ReaderCount=2,BioPhotoFun=1" }), db);
  assert.equal(await registry.result.text(), `RegistryCode=${registryCodeFor(SN)}`);
  const push = await run(acRequest("push?PushOptionsFlag=1", { method: "GET" }), db);
  assert.match(await push.result.text(), /\nTransTables=Transaction\n/);
  const posted = await run(acRequest("push.aspx", { method: "POST", headers: { "content-type": "application/push;charset=UTF-8" } }), db);
  assert.match(await posted.result.text(), /\nSessionID=[0-9a-f]{16}\n/);
  assert.deepEqual(db.calls.checkin, []);
  assert.equal(logEntry(registry.lines).kind, "registry");
  assert.equal(logEntry(push.lines).kind, "session-options");
});

await test("handler (AC): the handshake log notes the dialect the device announced", async () => {
  const { lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all&pushver=3.1.2&DeviceType=acc`), fakeDb());
  assert.equal(logEntry(lines).deviceType, "acc");
});

await test("handler (AC): a door log ingests verified events as attendance and logs counts only", async () => {
  const db = fakeDb();
  const { result, lines } = await run(acRequest("rtlog", { method: "POST", body: RTLOG }), db);
  assert.equal(await result.text(), "OK");
  assert.equal(db.calls.ingest.length, 1);
  assert.deepEqual(db.calls.ingest[0].events.map((e) => [e.enrollment_id, e.timestamp, e.type, e.device_id]), [
    ["9988", "2026-10-24T17:00:11.000Z", "unknown", SN],
    ["9989", "2026-10-24T17:02:09.000Z", "unknown", SN],
  ]);
  const entry = logEntry(lines);
  assert.equal(entry.kind, "access-event");
  assert.deepEqual(entry.byEvent, { 23: 1, 3: 2, 206: 1 });
  assert.equal(entry.granted, 2);
  assert.equal(entry.accepted, 2);
  assert.ok(!lines.join(" ").includes("9988"), "no enrollment ID in the log");
});

await test("handler (AC): a door log arriving as a cdata RTLOG upload is treated the same, with the count reply", async () => {
  const db = fakeDb();
  const { result } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=rtlog&Stamp=1`, { method: "POST", body: RTLOG }), db);
  assert.equal(await result.text(), "OK: 4");
  assert.equal(db.calls.ingest.length, 1);
});

await test("handler (AC): door events from an unlinked or inactive device are acknowledged and not stored", async () => {
  for (const checkin of [() => ({ linked: false }), () => ({ linked: true, integrationId: "int-1", timezone: "Asia/Kolkata", active: false })]) {
    const db = fakeDb({ checkin });
    const { result, lines } = await run(acRequest("rtlog", { method: "POST", body: RTLOG }), db);
    assert.equal(result.status, 200);
    assert.equal(db.calls.ingest.length, 0);
    assert.match(logEntry(lines).outcome, /^device-(un|in)/);
  }
});

await test("handler (AC): the exact rows the device sent live on 2026-10-25 parse, and door state is counted without a sample", async () => {
  const live = "time=2026-10-25 08:12:03\tpin=0\tcardno=\teventaddr=1\tevent=206\tinoutstatus=2\tverifytype=200\tindex=85\tsitecode=0\tlinkid=0\tmaskflag=0\ttemperature=0\tconvtemperature=0\n";
  assert.deepEqual(parseRtlog(live), [{ time: "2026-10-25 08:12:03", pin: "", event: 206, door: "1", verifyType: "200" }]);
  const db = fakeDb();
  const state = "time=2026-10-25 08:11:59\tsensor=01\trelay=00\talarm=0000000000000000\tdoor=00\n";
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=rtstate`, { method: "POST", body: state }), db);
  assert.equal(await result.text(), "OK: 1");
  assert.equal(logEntry(lines).sample, undefined);
  assert.deepEqual(db.calls.checkin, []);
});

await test("handler (AC): refusals and sensor rows alone never reach the database", async () => {
  const db = fakeDb();
  const body = "time=2026-10-24 21:51:03\tpin=9988\teventaddr=1\tevent=23\tverifytype=15\ntime=2026-10-24 21:52:00\tpin=0\teventaddr=1\tevent=206\tverifytype=200\n";
  const { result } = await run(acRequest("rtstate", { method: "POST", body }), db);
  assert.equal(result.status, 200);
  assert.deepEqual(db.calls.checkin, []);
  assert.deepEqual(db.calls.ingest, []);
});

await test("handler (AC): an unreachable database on a verified event is a 503, so the device can resend", async () => {
  const db = fakeDb({ checkin: () => { throw new Error("db down"); } });
  const { result } = await run(acRequest("rtlog", { method: "POST", body: RTLOG }), db);
  assert.equal(result.status, 503);
});

await test("handler (AC): a user-table answer teaches the ID ledger; other tables and biometric ones do not", async () => {
  const db = fakeDb();
  const rows = "uid=1 cardno= pin=9988 password=hunter2 group=1 name=MFD\nuid=2 pin=9989 group=1\n";
  const { result, lines } = await run(acRequest("querydata?type=tabledata&cmdid=9&tablename=user&count=2", { method: "POST", body: rows }), db);
  assert.equal(await result.text(), "OK");
  assert.deepEqual(db.calls.stages, [{ serial: SN, pins: ["9988", "9989"], deviceCmdId: 9 }]);
  assert.equal(logEntry(lines).syncedIds, 2);
  assert.ok(!lines.join(" ").includes("hunter2") && !lines.join(" ").includes("9988"));
  const other = fakeDb();
  await run(acRequest("querydata?type=tabledata&cmdid=9&tablename=userauthorize&count=2", { method: "POST", body: rows }), other);
  await run(acRequest("querydata?type=tabledata&cmdid=9&tablename=templatev10&count=1", { method: "POST", body: "pin=9988\ttemplate=SECRETTEMPLATE" }), other);
  assert.deepEqual(other.calls.noteIds, []);
});

await test("handler (AC): a database failure while teaching the ledger returns 503 to request retry", async () => {
  const db = fakeDb({ note: () => { throw new Error("db down"); } });
  const { result, lines } = await run(acRequest("querydata?type=tabledata&cmdid=9&tablename=user&count=1", { method: "POST", body: "pin=9988" }), db);
  assert.equal(result.status, 503);
  assert.equal(logEntry(lines).outcome, "error");
});

await test("handler (dialect): the handshake tells the queue which language the device speaks", async () => {
  const handshake = (type) => new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all&pushver=3.1.2&DeviceType=${type}`);
  const door = fakeDb();
  await run(handshake("acc"), door);
  assert.deepEqual(door.calls.dialect, [{ serial: SN, dialect: "acc" }]);
  const attendance = fakeDb();
  await run(handshake("att"), attendance);
  assert.deepEqual(attendance.calls.dialect, [{ serial: SN, dialect: "tna" }]);
  const unknown = fakeDb();
  await run(handshake("zzz"), unknown);
  await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all&pushver=2.4.1`), unknown);
  assert.deepEqual(unknown.calls.dialect, [], "something else, or nothing, leaves it as recorded");
});

await test("handler (dialect): only a handshake from a linked device records it; polls and strangers do not; a failure never breaks the reply", async () => {
  const stranger = fakeDb({ checkin: () => ({ linked: false }) });
  await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&DeviceType=acc`), stranger);
  assert.deepEqual(stranger.calls.dialect, []);
  const poll = fakeDb();
  await run(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}&DeviceType=acc`), poll);
  assert.deepEqual(poll.calls.dialect, []);
  const failing = fakeDb({ dialect: () => { throw new Error("db down"); } });
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&DeviceType=acc`), failing);
  assert.equal(result.status, 200);
  assert.ok((await result.text()).startsWith("GET OPTION FROM"));
  assert.equal(logEntry(lines).dialectError, true);
});

// ── Remote face enrolment in AC mode: the device uploads the capture and expects it handed back ──
const TMP756 = Buffer.alloc(567, 5).toString("base64"); // not the photo's filler byte, or the photo would contain it
const bioBody = (pin = "9993", extra = {}) =>
  ["type=9", `pin=${pin}`, "no=0", `major_ver=${extra.major ?? "40"}`, "minor_ver=1", `tmp=${extra.tmp ?? TMP756}`, `biophoto=${JPEG_B64}`].join("\t");

await test("BioData: only a POST to cdata with type=BioData is a face upload, and it is classed biometric", () => {
  assert.equal(isBioDataUpload("POST", "cdata", "BioData"), true);
  assert.equal(isBioDataUpload("POST", "cdata", "biodata"), true);
  assert.equal(isBioDataUpload("GET", "cdata", "BioData"), false);
  assert.equal(isBioDataUpload("POST", "cdata", null), false);
  assert.equal(isBioDataUpload("POST", "getrequest", "BioData"), false);
  assert.equal(classifyAdmsRequest("POST", "cdata", null, "BioData"), "biometric-upload");
  assert.equal(classifyAdmsRequest("POST", "cdata", "ATTLOG", null), "upload");
});

await test("BioData: the template and what is needed to hand it back are read; anything implausible is refused", () => {
  assert.deepEqual(parseBioDataUpload(bioBody()), { pin: "9993", no: "0", type: "9", major: "40", minor: "1", tmp: TMP756 });
  assert.deepEqual(parseBioDataUpload(bioBody("9993").replace("type=9", "type=1").replace("no=0", "no=6")), { pin: "9993", no: "6", type: "1", major: "40", minor: "1", tmp: TMP756 });
  assert.deepEqual(parseBioDataUpload(`type=1\tno=0\tpin=149\ttmp=${TMP756}`), { pin: "149", no: "0", type: "1", major: "0", minor: "0", tmp: TMP756 }, "real AC fingerprint uploads omit face version fields");
  assert.equal(parseBioDataUpload(bioBody("9993").replace("type=9", "type=1").replace("no=0", "no=10")), null, "finger numbers stop at 9");
  assert.equal(parseBioDataUpload(bioBody("0")), null, "pin 0 is nobody");
  assert.equal(parseBioDataUpload(bioBody("bad pin!")), null);
  assert.equal(parseBioDataUpload(bioBody("9993", { tmp: "short" })), null, "too short to be a template");
  assert.equal(parseBioDataUpload(bioBody("9993", { tmp: "!".repeat(200) })), null, "not base64");
  assert.equal(parseBioDataUpload(bioBody("9993", { tmp: "A".repeat(9000) })), null, "too large");
  assert.equal(parseBioDataUpload(bioBody("9993", { major: "x" })), null);
  assert.equal(parseBioDataUpload(""), null);
});

await test("BioData: the hand-back command is exactly the one the real device accepted", () => {
  const command = bioHandbackCommand(parseBioDataUpload(bioBody()));
  assert.equal(command, `DATA UPDATE biodata Pin=9993\tNo=0\tIndex=0\tValid=1\tDuress=0\tType=9\tMajorVer=40\tMinorVer=1\tFormat=0\tTmp=${TMP756}`);
  assert.ok(!/[\r\n]/.test(command), "one line");
  assert.equal(bioHandbackCommand(parseBioDataUpload(bioBody().replace("type=9", "type=1").replace("no=0", "no=6"))),
    `DATA UPDATE templatev10 Pin=9993\tFingerID=6\tValid=1\tTemplate=${TMP756}`);
});

await test("BioData: the template is cut out of what travels on, the photo and the rest stay", () => {
  const stripped = withoutTemplate(bioBody());
  assert.ok(!stripped.includes(TMP756) && !/(^|\t)tmp=/i.test(stripped));
  assert.ok(stripped.includes(`biophoto=${JPEG_B64}`) && stripped.includes("pin=9993") && stripped.includes("type=9"));
  assert.equal(extractFacePhotos(stripped).length, 1, "the app can still use the photo");
  assert.equal(withoutTemplate("a=1\ttmpdata=SECRET\tb=2\nTEMPLATE=X\tc=3"), "a=1\tb=2\nc=3");
});

await test("relay command ids are in their own range, apart from the app's queue", () => {
  assert.equal(isRelayCommandId(RELAY_COMMAND_ID_BASE), true);
  assert.equal(isRelayCommandId(relayCommandId(Date.now())), true);
  assert.equal(isRelayCommandId(9800), false);
  assert.equal(isRelayCommandId(1_999_999_999), false);
  assert.ok(relayCommandId(1_800_000_000_000) < 2_147_483_647);
});

await test("handler (BioData): the app acknowledges a face upload, saves the photo, and neither logs nor stores the template", async () => {
  const db = fakeDb();
  const { result, lines } = await run(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&type=BioData`, { method: "POST", body: withoutTemplate(bioBody("9993")) }), db);
  assert.equal(await result.text(), "OK");
  assert.equal(logEntry(lines).kind, "biometric-upload");
  assert.ok(!lines.join(" ").includes(TMP756) && !lines.join(" ").includes(JPEG_B64.slice(0, 40)));
  assert.equal(db.calls.ingest.length, 0);
});



await test("inventory metadata: exact count, never capacity; deletions invalidate", () => {
  assert.equal(deviceUserCount("firmware,12,9,0"), 12);
  assert.equal(deviceUserCount(null, "ID=1&Return=0&CMD=INFO&~UserCount=12&MaxUserCount=9999"), 12);
  assert.equal(deviceUserCount(null, "ID=1&MaxUserCount=9999"), null);
  assert.equal(hasUserMutation("OPLOG 103\t0\tt\t17"), true);
});
await test("inventory metadata: handshake invalidates; unsolicited AC IDs are only discovery", async () => {
  const db = fakeDb();
  await run(new Request(`${BASE}/iclock/cdata?SN=${SN}&INFO=firmware,12,0`), db);
  assert.deepEqual(db.calls.invalidations, [SN]);
  assert.deepEqual(db.calls.counts, [{serial:SN,count:12}]);
  await run(acRequest("querydata?tablename=user", {method:"POST",body:"pin=42"}), db);
  assert.equal(db.calls.stages.length,0);
  assert.equal(db.calls.noteIds[0].source,"discovered");
});

console.log(`\n${checks} ADMS receiver checks passed`);
