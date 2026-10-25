// eSSL device test: does `DATA DELETE USERINFO PIN=<n>` remove ONLY that user?
//
// MyFitDesk wants to remove a member from the door device when the member is archived
// (migration 0130). Until now nothing in this project ever sent a delete, because its scope
// was unproven (SMART-ACCESS.md: "Never send DATA DELETE USERINFO until it is proven scoped
// on a test device"). eSSL's own Web API manual lists a DeleteUser call for the same job, but
// that is eTimeTrackLite talking to the device in its own way, so this is tested on the real
// device before the migration goes anywhere near production.
//
// It runs on a laptop in place of the cloud server (the device's Cloud Server Setting must
// point at this machine, port 8082), like device-expiry-field-test.mjs. It uses two
// throwaway users (default 9950 and 9951) and proves the delete is scoped by comparing the
// device's WHOLE user list before and after:
//
//   1. read every user the device holds            (DATA QUERY USERINFO)
//   2. create A and B                              (DATA UPDATE USERINFO, the shape MyFitDesk uses)
//   3. read the list: it must be the original plus A and B
//   4. delete A only                               (DATA DELETE USERINFO PIN=A)
//   5. read the list: it must be the original plus B, nothing else gone
//   6. only if 5 passed: delete B, read the list: it must be the original again
//
// Safety: ONE serial; the only commands it can queue are the five above, and a DELETE is
// refused for any PIN that is not one of the two test PINs (which must be 9900 or higher);
// it aborts before writing anything if either test PIN already exists; biometric lines
// (TMP=, BIOPHOTO=, Content=) are never logged. The user list it prints is PINs only.
//
//   node scripts/device-delete-user-test.mjs [--port 8082] [--serial NYU7252101091]
//        [--pin 9950] [--log <file>]
//
// It is not part of the app and touches no database.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";
export const MIN_TEST_PIN = 9900;

export function createCommand(pin) {
  return [
    `DATA UPDATE USERINFO PIN=${pin}`, `Name=MFD DEL${pin}`, "Pri=0", "Passwd=", "Card=",
    "Grp=1", "TZ=0000000100000000", "Verify=0", "ViceCard=", "StartDatetime=0", "EndDatetime=0",
  ].join(TAB);
}

export const deleteCommand = (pin) => `DATA DELETE USERINFO PIN=${pin}`;

/** The only commands this tool may ever queue. Throws on anything else. */
export function assertAllowed(command, pins) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (/(^|\t)(tmp|biophoto|content|template)=/i.test(command)) throw new Error("Refusing a command carrying a template");
  if (command === "DATA QUERY USERINFO") return command;
  let m = /^DATA QUERY USERINFO PIN=(\d+)$/.exec(command);
  if (m && pins.includes(Number(m[1]))) return command;
  m = /^DATA UPDATE USERINFO PIN=(\d+)\t/.exec(command);
  if (m && pins.includes(Number(m[1]))) return command;
  m = /^DATA DELETE USERINFO PIN=(\d+)$/.exec(command);
  if (m && pins.includes(Number(m[1])) && Number(m[1]) >= MIN_TEST_PIN) return command;
  throw new Error(`Refusing a command outside the plan: ${command.slice(0, 70)}`);
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const fmt = (set) => [...set].sort((x, y) => x - y);

/** What the device's lists say about the delete. Pure, for the self-test. */
export function judge({ original, mid, afterDeleteA, afterDeleteB, a, b, deleteACode, deleteBCode }) {
  const withBoth = new Set([...original, a, b]);
  const withB = new Set([...original, b]);
  const problems = [];
  if (!sameSet(mid, withBoth)) problems.push("after creating A and B the list was not the original plus A and B");
  if (deleteACode !== "0") problems.push(`the delete of A answered Return=${deleteACode ?? "?"} (0 is success)`);
  if (afterDeleteA.has(a)) problems.push("A is still on the device after its delete");
  const lost = [...withB].filter((x) => !afterDeleteA.has(x));
  if (lost.length) problems.push(`the delete also removed: ${fmt(new Set(lost)).join(", ")}`);
  const extra = [...afterDeleteA].filter((x) => !withB.has(x));
  if (extra.length) problems.push(`unexpected users appeared: ${fmt(new Set(extra)).join(", ")}`);
  const scoped = problems.length === 0;
  let cleaned = null;
  if (scoped && afterDeleteB) {
    cleaned = sameSet(afterDeleteB, original) && deleteBCode === "0";
    if (!cleaned) problems.push("the cleanup delete of B did not leave the original list");
  }
  return { scoped, cleaned, problems };
}

export function createServer({ serial, a, b, logFile, quiet = false, graceMs = 3500, onDone }) {
  const pins = [a, b];
  const steps = [
    { phase: "list-before", label: "read every user on the device" },
    { phase: "create", pin: a, label: `create ${a}` },
    { phase: "create", pin: b, label: `create ${b}` },
    { phase: "list-mid", label: "read the list with both test users" },
    { phase: "delete-a", pin: a, label: `DELETE ${a} only` },
    { phase: "list-after-a", label: "read the list after the delete" },
    { phase: "delete-b", pin: b, label: `cleanup: DELETE ${b}`, onlyIfScoped: true },
    { phase: "list-after-b", label: "read the list after the cleanup", onlyIfScoped: true },
  ];
  steps.forEach((s, i) => (s.id = 9800 + i));

  let cursor = 0, inFlight = null, aborted = null, finished = false;
  const lists = {}; // phase -> Set of PINs
  const codes = {}; // phase -> Return code
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const verdict = () => {
    if (!lists["list-after-a"]) return null;
    return judge({
      original: lists["list-before"], mid: lists["list-mid"] ?? new Set(), afterDeleteA: lists["list-after-a"],
      afterDeleteB: lists["list-after-b"] ?? null, a, b, deleteACode: codes["delete-a"], deleteBCode: codes["delete-b"],
    });
  };
  const summary = () => ({ aborted, lists, codes, verdict: verdict() });
  const abort = (r) => { aborted = r; say(`\nABORT: ${r}`); log({ kind: "abort", reason: r }); onDone?.(summary()); return null; };

  function nextCommand() {
    if (aborted || finished) return null;
    if (inFlight) return Date.now() - inFlight.sentAt < 120_000 ? null : abort(`No answer to "${inFlight.step.label}".`);
    let step = steps[cursor];
    // The cleanup only runs when the first delete was proven scoped.
    while (step?.onlyIfScoped && !verdict()?.scoped) { cursor += 1; step = steps[cursor]; }
    if (!step) { finishIfDone(true); return null; }
    let command;
    try {
      if (step.phase.startsWith("list")) command = "DATA QUERY USERINFO";
      if (step.phase === "create") {
        const original = lists["list-before"];
        // Both PINs are checked before the first write, so nothing is created if either is taken.
        const taken = pins.find((p) => original.has(p));
        if (taken !== undefined) return abort(`User ${taken} already exists on the device: pick another --pin. Nothing was written.`);
        command = createCommand(step.pin);
      }
      if (step.phase.startsWith("delete")) command = deleteCommand(step.pin);
      assertAllowed(command, pins);
    } catch (e) { return abort(String(e.message ?? e)); }
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    lists[step.phase] = step.phase.startsWith("list") ? new Set() : lists[step.phase];
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, command });
    return `C:${step.id}:${command}`;
  }

  function finishIfDone(force = false) {
    if (aborted || finished) return;
    if (!force && (cursor < steps.length || inFlight)) return;
    if (inFlight) return;
    finished = true;
    log({ kind: "done" });
    onDone?.(summary());
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://delete.local");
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
        if (step) codes[step.phase] = code;
        if (inFlight?.step.id === id) {
          // The users arrive in uploads BEFORE the result; the pause lets a late chunk land.
          setTimeout(() => { if (inFlight?.step.id === id) { inFlight = null; finishIfDone(); } }, graceMs);
        }
      }
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const pin = Number(parseUserLine(l).PIN);
        if (!Number.isFinite(pin) || !inFlight?.step.phase.startsWith("list")) continue;
        lists[inFlight.step.phase].add(pin);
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
  const o = { port: 8082, serial: DEFAULT_SERIAL, pin: 9950, log: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--port") o.port = Number(argv[++i]);
    else if (arg === "--serial") o.serial = argv[++i];
    else if (arg === "--pin") o.pin = Number(argv[++i]);
    else if (arg === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(o.pin) || o.pin < MIN_TEST_PIN) throw new Error(`--pin must be a whole number of ${MIN_TEST_PIN} or more`);
  const a = o.pin, b = o.pin + 1;
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-delete-user-${Date.now()}.jsonl`);
  const { server, steps } = createServer({
    serial: o.serial, a, b, logFile,
    onDone: (s) => {
      console.log("\n================ RESULT ================");
      if (s.aborted) console.log(`Aborted: ${s.aborted}`);
      for (const [phase, set] of Object.entries(s.lists)) console.log(`${phase}: ${set.size} users${set.size <= 12 ? ` (${fmt(set).join(", ")})` : ""}`);
      for (const [phase, code] of Object.entries(s.codes)) console.log(`${phase}: Return=${code}`);
      if (s.verdict) {
        console.log(s.verdict.scoped ? "\nPASS: the delete removed only the test user." : "\nFAIL: the delete is NOT safe to use.");
        for (const p of s.verdict.problems) console.log(`  - ${p}`);
        if (s.verdict.scoped) console.log(s.verdict.cleaned ? "The cleanup removed the second test user too: the device is back as it was." : "The second test user was not cleaned up: delete it on the device.");
      }
      console.log("\nIf a test user is still on the device, delete it from the device menu.");
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Delete-scope test, ${steps.length} steps, test PINs ${a} and ${b}. Device Cloud Server: this laptop's IP, port ${o.port}.\n`);
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}
