// Delete existing throwaway test users from the eSSL device, and nothing else.
//
// Unlike device-delete-user-test.mjs this creates no users: it removes the ones you name.
// Default list: the leftover test users recorded in SMART-ACCESS.md
// (9960, 9961, 9970-9978, 9980, 9990-9997). Override with --pins 9960,9961 or --pins 9970-9978.
//
// Because `DATA DELETE USERINFO` has not been proven scoped yet, it is cautious:
//   1. reads the device's whole user list; PINs not on the device are skipped;
//   2. deletes ONE user, then reads the list again. If anything other than that one user
//      disappeared it stops at once and sends nothing more;
//   3. only then deletes the rest, one at a time, and reads the list a last time.
// It can queue only DATA QUERY USERINFO and DATA DELETE USERINFO PIN=<n>, and a PIN below 9900
// is refused, so a real member's ID can never be named. Biometric lines are never logged.
//
//   node scripts/device-delete-test-users.mjs [--pins 9960,9970-9978] [--port 8082]
//        [--serial NYU7252101091] [--log <file>]
//
// The device's Cloud Server Setting must point at this laptop, port 8082. No database is touched.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

export const MIN_TEST_PIN = 9900;
export const DEFAULT_PINS = [9960, 9961, ...range(9970, 9978), 9980, ...range(9990, 9997)];

function range(a, b) {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** "9960,9970-9972" -> [9960, 9970, 9971, 9972]. Throws on anything else. */
export function parsePins(text, minPin = MIN_TEST_PIN) {
  const pins = [];
  for (const part of String(text).split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new Error(`Not a PIN or range: ${part}`);
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (to < from || to - from > 200) throw new Error(`Bad range: ${part}`);
    pins.push(...range(from, to));
  }
  const unique = [...new Set(pins)];
  const low = unique.filter((p) => p < minPin);
  if (low.length) throw new Error(`Refusing PINs below ${minPin} (could be real members): ${low.join(", ")}. Add --allow-low if you really mean them.`);
  if (!unique.length) throw new Error("No PINs given");
  return unique;
}

export const deleteCommand = (pin) => `DATA DELETE USERINFO PIN=${pin}`;

export function assertAllowed(command, pins, minPin = MIN_TEST_PIN) {
  if (/[\r\n\t]/.test(command)) throw new Error("control character in command");
  if (command === "DATA QUERY USERINFO") return command;
  const m = /^DATA DELETE USERINFO PIN=(\d+)$/.exec(command);
  if (m && pins.includes(Number(m[1])) && Number(m[1]) >= minPin) return command;
  throw new Error(`Refusing a command outside the plan: ${command.slice(0, 70)}`);
}

const fmt = (set) => [...set].sort((x, y) => x - y);

/** Everything that was on the device before and is gone now, other than the PINs meant to go. Pure. */
export function unexpectedLosses(before, after, deleted) {
  return fmt(new Set([...before].filter((p) => !after.has(p) && !deleted.includes(p))));
}

export function createServer({ serial, wanted, logFile, quiet = false, graceMs = 3500, minPin = MIN_TEST_PIN, onDone }) {
  let cursor = 0, inFlight = null, aborted = null, finished = false;
  let before = null, targets = [], deleted = [], failed = [], afterAll = null;
  let phase = "list-before";
  const codes = {};
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const summary = () => ({ aborted, before, targets, deleted, failed, afterAll, codes, skipped: before ? wanted.filter((p) => !before.has(p)) : [] });
  const finish = () => { if (finished) return; finished = true; log({ kind: "done" }); onDone?.(summary()); };
  const abort = (r) => { aborted = r; say(`\nABORT: ${r}`); log({ kind: "abort", reason: r }); finished = true; onDone?.(summary()); return null; };

  function nextCommand() {
    if (aborted || finished || inFlight) {
      if (inFlight && Date.now() - inFlight.sentAt > 120_000) return abort(`No answer to "${inFlight.label}".`);
      return null;
    }
    let command, label;
    if (cursor === 0) {
      command = "DATA QUERY USERINFO"; label = "read every user on the device"; phase = "list-before";
    } else if (phase === "list-before-done") {
      targets = wanted.filter((p) => before.has(p));
      if (!targets.length) { finish(); return null; }
      phase = "delete-first";
      command = deleteCommand(targets[0]); label = `delete ${targets[0]} only`;
    } else if (phase === "check-first") {
      command = "DATA QUERY USERINFO"; label = "read the list to check the delete stayed scoped";
    } else if (phase === "delete-rest") {
      const next = targets.find((p) => !deleted.includes(p) && !failed.includes(p));
      if (next === undefined) { phase = "list-last"; command = "DATA QUERY USERINFO"; label = "read the final list"; }
      else { command = deleteCommand(next); label = `delete ${next}`; }
    } else {
      return null;
    }
    try { assertAllowed(command, wanted, minPin); } catch (e) { return abort(String(e.message ?? e)); }
    cursor += 1;
    const id = 9600 + cursor;
    const wasList = command === "DATA QUERY USERINFO";
    inFlight = { id, sentAt: Date.now(), label, command, wasList, pin: wasList ? null : Number(/PIN=(\d+)/.exec(command)[1]), seen: wasList ? new Set() : null };
    say(`  -> ${label}`);
    log({ kind: "sent", id, command });
    return `C:${id}:${command}`;
  }

  function onResult(id, code) {
    if (!inFlight || inFlight.id !== id) return;
    const flight = inFlight;
    log({ kind: "result", id, code, command: flight.command });
    say(`     result: Return=${code}`);
    // The users arrive in uploads before the result; the pause lets a late chunk land.
    setTimeout(() => {
      if (inFlight?.id !== id) return;
      inFlight = null;
      if (flight.wasList) {
        const list = flight.seen;
        if (phase === "list-before") {
          before = list; phase = "list-before-done";
          if (!list.size) abort("The device returned no users, so nothing can be checked. Nothing was deleted.");
        } else if (phase === "check-first") {
          const lost = unexpectedLosses(before, list, [targets[0]]);
          if (list.has(targets[0]) || lost.length) {
            return abort(lost.length
              ? `STOP: deleting ${targets[0]} also removed ${lost.length} other user(s): ${lost.slice(0, 20).join(", ")}. Nothing more was sent.`
              : `STOP: ${targets[0]} is still on the device after its delete (Return=${codes[targets[0]]}). Nothing more was sent.`);
          }
          phase = "delete-rest";
        } else if (phase === "list-last") {
          afterAll = list;
          finish();
        }
      } else {
        codes[flight.pin] = code;
        if (code === "0") deleted.push(flight.pin); else failed.push(flight.pin);
        if (phase === "delete-first") phase = failed.includes(flight.pin) ? abortFirst(flight.pin) : "check-first";
      }
    }, graceMs);
  }
  function abortFirst(pin) { abort(`STOP: the delete of ${pin} answered Return=${codes[pin]}. Nothing more was sent.`); return "stopped"; }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://deltest.local");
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
        if (id) onResult(id, q.get("Return"));
      }
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l) || !inFlight?.wasList) continue;
        const pin = Number(parseUserLine(l).PIN);
        if (Number.isFinite(pin)) inFlight.seen.add(pin);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });
  return { server };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, pins: DEFAULT_PINS, log: null, minPin: MIN_TEST_PIN };
  const argv = process.argv.slice(2);
  let pinsText = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--port") o.port = Number(argv[++i]);
    else if (arg === "--serial") o.serial = argv[++i];
    else if (arg === "--pins") pinsText = argv[++i];
    else if (arg === "--allow-low") o.minPin = 1;
    else if (arg === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (pinsText !== null) o.pins = parsePins(pinsText, o.minPin);
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-delete-test-users-${Date.now()}.jsonl`);
  const { server } = createServer({
    serial: o.serial, wanted: o.pins, logFile, minPin: o.minPin,
    onDone: (s) => {
      console.log("\n================ RESULT ================");
      if (s.aborted) console.log(`Aborted: ${s.aborted}`);
      if (s.before) console.log(`Users on the device before: ${s.before.size}`);
      if (s.skipped.length) console.log(`Not on the device (skipped): ${s.skipped.join(", ")}`);
      if (s.deleted.length) console.log(`Deleted (Return=0): ${s.deleted.join(", ")}`);
      if (s.failed.length) console.log(`Refused: ${s.failed.map((p) => `${p} (Return=${s.codes[p]})`).join(", ")}`);
      if (s.afterAll) {
        const lost = unexpectedLosses(s.before, s.afterAll, s.deleted);
        const left = s.deleted.filter((p) => s.afterAll.has(p));
        console.log(`Users on the device after: ${s.afterAll.size}`);
        console.log(!lost.length && !left.length ? "PASS: only the named test users were removed." : `FAIL: lost ${lost.join(", ") || "none"}; still present ${left.join(", ") || "none"}`);
      }
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Deleting up to ${o.pins.length} test PINs (${o.pins[0]}...${o.pins.at(-1)}) from ${o.serial}. Device Cloud Server: this laptop, port ${o.port}.\n`);
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}
