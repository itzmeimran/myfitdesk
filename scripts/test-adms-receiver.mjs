// eSSL ADMS push receiver: protocol helpers and the observation-only /iclock
// route. Request shapes are the ones a real eSSL device sent on 2026-10-21.
// Run: npm run test:adms
import assert from "node:assert/strict";
import {
  admsEndpoint,
  admsHandshakeReply,
  admsReply,
  classifyAdmsRequest,
  parseAttlog,
} from "@/features/smart-access/adms-protocol";
import { GET, POST } from "@/app/iclock/[...path]/route";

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

await test("route: handshake over .aspx returns the option block and logs one line", async () => {
  const { result, lines } = await captureLogs(() =>
    GET(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&options=all&language=69&pushver=2.4.1&DeviceType=att`)),
  );
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.ok((await result.text()).startsWith(`GET OPTION FROM: ${SN}`));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith("[essl-adms] "));
  const entry = JSON.parse(lines[0].slice("[essl-adms] ".length));
  assert.equal(entry.kind, "handshake");
  assert.equal(entry.pushver, "2.4.1");
});

await test("route: ATTLOG upload is acknowledged and the punches are logged", async () => {
  const { result, lines } = await captureLogs(() =>
    POST(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`, { method: "POST", body: ATTLOG })),
  );
  assert.equal(await result.text(), "OK: 2");
  const entry = JSON.parse(lines[0].slice("[essl-adms] ".length));
  assert.equal(entry.records, 2);
  assert.equal(entry.punches.length, 2);
  assert.equal(entry.punches[0].pin, "9001");
});

await test("route: face/photo payloads are acknowledged but never logged", async () => {
  const secret = "/9j/4AAQSkZJRgABAQ-SECRET";
  const { result, lines } = await captureLogs(() =>
    POST(new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=BIODATA`, { method: "POST", body: `BIODATA Pin=9001\tTmp=${secret}` })),
  );
  assert.equal(await result.text(), "OK");
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(secret));
  assert.equal(JSON.parse(lines[0].slice("[essl-adms] ".length)).kind, "biometric-upload");
});

await test("route: command poll answers OK with no command", async () => {
  const { result } = await captureLogs(() => GET(new Request(`${BASE}/iclock/getrequest.aspx?SN=${SN}`)));
  assert.equal(await result.text(), "OK");
});

await test("route: missing or malformed serial is refused and not logged", async () => {
  for (const query of ["", "?SN=", "?SN=bad%20serial", `?SN=${"x".repeat(65)}`]) {
    const { result, lines } = await captureLogs(() => GET(new Request(`${BASE}/iclock/cdata.aspx${query}`)));
    assert.equal(result.status, 400, query);
    assert.equal(lines.length, 0, query);
  }
});

await test("route: paths deeper than one segment are 404", async () => {
  const { result, lines } = await captureLogs(() => GET(new Request(`${BASE}/iclock/a/b?SN=${SN}`)));
  assert.equal(result.status, 404);
  assert.equal(lines.length, 0);
});

await test("route: an oversized declared body is refused before reading", async () => {
  const request = new Request(`${BASE}/iclock/cdata.aspx?SN=${SN}&table=ATTLOG`, {
    method: "POST",
    body: "x",
    headers: { "content-length": String(2 * 1024 * 1024) },
  });
  const { result } = await captureLogs(() => POST(request));
  assert.equal(result.status, 413);
});

console.log(`\n${checks} ADMS receiver checks passed`);
