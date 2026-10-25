// eSSL expiration-mode discovery test — the "user_ext sub-table" hypothesis
// (SMART-ACCESS.md). A user created from the server starts on expiration mode
// "None", so EndDatetime is ignored. This tests whether a SEPARATE push command
// to a `user_ext` table sets the per-user mode to "Expired Date", as suggested
// by a search-engine AI answer. The field/table names (`user_ext`, `ExpiredTime`,
// `UserExpiryType`) are NOT in eSSL's own SDK binaries, but the push firmware may
// accept names the SDK doesn't — only the device can say. So we ask it.
//
// For one throwaway PIN (default 9980) it:
//   1. INFO (counts before)
//   2. reads the PIN  (must NOT already exist, or it aborts)
//   3. creates it with the command that is known to work here:
//        DATA UPDATE USERINFO PIN=.. Name=.. .. StartDatetime=.. EndDatetime=..
//   4. sends the candidate expiry command:
//        DATA UPDATE user_ext Pin=.. ExpiredTime=<end 23:59:59> UserExpiryType=1
//      (also tries the real SDK column name `valid` on the real `user` table as a
//       second candidate on a second PIN, if two PINs are given)
//   5. reads the PIN back
//   6. INFO (counts after)
// The Return code of step 4 is the first signal (0 = accepted, -1004/-1 = rejected).
// Then the owner opens the PIN on the device and reads its expiration setting.
//
// Safety, same as the other expiry tools: ONE serial; only INFO,
// `DATA QUERY USERINFO`, `DATA UPDATE USERINFO` and `DATA UPDATE user_ext` /
// `DATA UPDATE user` for the listed PINs may be queued; NO DELETE of any kind;
// biometric lines (TMP=/BIOPHOTO=/Content=) are dropped; it aborts before any
// write if the PIN already exists. Delete the test user(s) on the device after.
//
//   node scripts/device-userext-expiry-test.mjs [--pin 9980] [--end 2026-12-31]
//        [--port 8082] [--serial NYU7252101091] [--log <file>]

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";

export function createCommand(pin, { start, end }) {
  return [
    `DATA UPDATE USERINFO PIN=${pin}`, `Name=MFD X${pin}`, "Pri=0", "Passwd=", "Card=",
    "Grp=1", "TZ=0000000100000000", "Verify=0", "ViceCard=",
    `StartDatetime=${start} 00:00:00`, `EndDatetime=${end} 00:00:00`,
  ].join(TAB);
}

// Candidate A: the AI's user_ext sub-table shape, verbatim.
export function userExtCommand(pin, { end }) {
  return [`DATA UPDATE user_ext Pin=${pin}`, `ExpiredTime=${end} 23:59:59`, "UserExpiryType=1"].join(TAB);
}

// Candidate B: the SDK's REAL table (`user`) + REAL column (`valid`) as a separate command.
export function userValidCommand(pin, { start, end }) {
  return [`DATA UPDATE user Pin=${pin}`, "valid=1", "ValidCount=0", `StartDatetime=${start} 00:00:00`, `EndDatetime=${end} 00:00:00`].join(TAB);
}

export function assertAllowed(command, pins) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (/(^|\t)(tmp|biophoto|content|template)=/i.test(command)) throw new Error("Refusing a command carrying a template");
  if (command === "INFO") return command;
  const m = /^DATA (?:QUERY USERINFO PIN=(\d+)$|UPDATE USERINFO PIN=(\d+)\t|UPDATE user_ext Pin=(\d+)\t|UPDATE user Pin=(\d+)\t)/.exec(command);
  if (m && pins.includes(Number(m[1] ?? m[2] ?? m[3] ?? m[4]))) return command;
  throw new Error(`Refusing a command outside the plan: ${command.slice(0, 70)}`);
}

export function createUserExtServer({ serial, tests, start, end, logFile, quiet = false, graceMs = 3500, onDone }) {
  const pins = tests.map((t) => t.pin);
  const steps = [{ phase: "info", label: "counts before", command: "INFO" }];
  for (const t of tests) steps.push({ phase: "read", pin: t.pin, label: `does ${t.pin} exist?` });
  for (const t of tests) {
    steps.push({ phase: "create", pin: t.pin, label: `create ${t.pin}` });
    steps.push({ phase: "expiry", pin: t.pin, label: `${t.pin}: ${t.kind}` });
  }
  for (const t of tests) steps.push({ phase: "readback", pin: t.pin, label: `read ${t.pin} back` });
  steps.push({ phase: "info", label: "counts after", command: "INFO" });
  steps.forEach((s, i) => (s.id = 9700 + i));

  let cursor = 0, inFlight = null, aborted = null, finished = false;
  const before = new Map(), after = new Map(), codes = new Map();
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const summary = () => ({ aborted, tests: tests.map((t) => ({ ...t, createCode: codes.get(`c${t.pin}`), expiryCode: codes.get(`e${t.pin}`), after: after.get(t.pin) })) });
  const abort = (r) => { aborted = r; say(`\nABORT: ${r}`); log({ kind: "abort", reason: r }); onDone?.(summary()); return null; };

  function nextCommand() {
    if (aborted || finished) return null;
    if (inFlight) return Date.now() - inFlight.sentAt < 90_000 ? null : abort(`No answer to "${inFlight.step.label}".`);
    const step = steps[cursor];
    if (!step) return null;
    let command = step.command;
    try {
      const t = tests.find((x) => x.pin === step.pin);
      if (step.phase === "read" || step.phase === "readback") command = `DATA QUERY USERINFO PIN=${step.pin}`;
      if (step.phase === "create") {
        if (before.has(step.pin)) return abort(`User ${step.pin} already exists — pick another PIN. Nothing written.`);
        command = createCommand(step.pin, { start, end });
      }
      if (step.phase === "expiry") command = t.kind === "user_ext" ? userExtCommand(step.pin, { end }) : userValidCommand(step.pin, { start, end });
      assertAllowed(command, pins);
    } catch (e) { return abort(String(e.message ?? e)); }
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, command });
    return `C:${step.id}:${command}`;
  }

  function finishIfDone() {
    if (aborted || finished || cursor < steps.length || inFlight) return;
    finished = true;
    log({ kind: "done" });
    onDone?.(summary());
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://uext.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    if ((url.searchParams.get("SN") ?? url.searchParams.get("sn")) !== serial) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply = "OK";
    if (route === "/iclock/getrequest") {
      const cmd = nextCommand();
      reply = cmd ? `${cmd}\n` : "OK";
    } else if (route === "/iclock/devicecmd") {
      for (const line of body.split(/\r?\n/)) {
        const q = new URLSearchParams(line.trim());
        const id = Number(q.get("ID"));
        if (!id) continue;
        const code = q.get("Return");
        const step = steps.find((s) => s.id === id);
        log({ kind: "result", id, code, phase: step?.phase });
        say(`     result ${id} [${step?.phase}]: Return=${code}`);
        if (step?.phase === "create") codes.set(`c${step.pin}`, code);
        if (step?.phase === "expiry") codes.set(`e${step.pin}`, code);
        if (inFlight?.step.id === id) setTimeout(() => { if (inFlight?.step.id === id) inFlight = null; finishIfDone(); }, graceMs);
      }
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l);
        const pin = Number(f.PIN);
        if (!pins.includes(pin) || inFlight?.step.pin !== pin) continue;
        if (inFlight.step.phase === "read") before.set(pin, f);
        else if (inFlight.step.phase === "readback") after.set(pin, f);
        else continue;
        log({ kind: "user-line", phase: inFlight.step.phase, pin, fields: f });
        say(`     user ${pin}: ${JSON.stringify(f)}`);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
    finishIfDone();
  });
  return { server, steps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, pin: 9980, end: "2026-12-31", start: "2026-10-23", log: null, both: false };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--pin") o.pin = Number(argv[++i]);
    else if (a === "--end") o.end = argv[++i];
    else if (a === "--start") o.start = argv[++i];
    else if (a === "--both") o.both = true; // also test the real `user`.`valid` shape on pin+1
    else if (a === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(o.pin)) throw new Error("--pin must be a whole number");
  const tests = [{ pin: o.pin, kind: "user_ext" }];
  if (o.both) tests.push({ pin: o.pin + 1, kind: "user_valid" });
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-userext-${Date.now()}.jsonl`);
  const { server, steps } = createUserExtServer({
    serial: o.serial, tests, start: o.start, end: o.end, logFile,
    onDone: (s) => {
      console.log("\n================ RESULT ================");
      if (s.aborted) console.log(`Aborted: ${s.aborted}`);
      for (const t of s.tests) {
        console.log(`\n${t.pin} (${t.kind}):`);
        console.log(`  create (USERINFO) Return=${t.createCode ?? "?"}`);
        console.log(`  expiry command Return=${t.expiryCode ?? "?"}  <- 0 = accepted, -1004/-1 = rejected`);
        if (t.after) console.log(`  read back: ${JSON.stringify(t.after)}`);
      }
      console.log("\nNow open each test PIN on the device (User Mgt) and read its EXPIRATION setting:");
      console.log("  'Expired Date' => the push expiry command WORKED. 'None' => it was ignored.");
      console.log("Then DELETE the test user(s) on the device (menu), not over push.");
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`user_ext expiry test, ${steps.length} steps, PIN ${o.pin}${o.both ? ` + ${o.pin + 1}` : ""}, end ${o.end}. Device Cloud Server: 192.168.29.53, port ${o.port}.\n`);
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}
