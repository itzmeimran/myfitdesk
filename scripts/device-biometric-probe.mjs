// Step 0 of the face "Valid" test (SMART-ACCESS.md, "Where this leaves door
// control"): ask the device what it holds for one member's face and
// fingerprints, and change nothing.
//
// Question this answers: does the device hand a member's templates back over
// push, and does each template carry an on/off (Valid) field we could use?
//
// It queues read-only commands only: INFO, DATA QUERY USERINFO and the
// biometric DATA QUERY variants below. Nothing is written or deleted.
//
// Privacy (the "never store raw biometrics" rule): template and photo values
// (TMP, Tmp, Content, BIOPHOTO, Photo…) and any other value longer than 40
// characters are replaced by their length before anything is printed or
// logged. Raw request bodies are never printed or written anywhere.
//
//   node scripts/device-biometric-probe.mjs --pin 137 [--port 8082] [--serial NYU7252101091] [--log <file>]

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL } from "./device-expiry-field-test.mjs";

const TAB = "\t";
const SECRET_KEYS = /^(tmp|template|content|biophoto|photo|pic|userpic|image|data)$/i;
const MAX_SHOWN = 40;

export function buildPlan(pin) {
  const commands = [
    ["device counts", "INFO"],
    ["user record (also sends fingerprints)", `DATA QUERY USERINFO PIN=${pin}`],
    ["face, BIODATA Type=9", `DATA QUERY BIODATA Type=9${TAB}PIN=${pin}`],
    ["fingerprint, BIODATA Type=1", `DATA QUERY BIODATA Type=1${TAB}PIN=${pin}`],
    ["fingerprint, FINGERTMP", `DATA QUERY FINGERTMP PIN=${pin}`],
    ["face, FACE", `DATA QUERY FACE PIN=${pin}`],
  ];
  return commands.map(([label, command], i) => ({ id: 9600 + i, label, command }));
}

export function assertReadOnly(command, pin) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (command === "INFO") return command;
  const allowed = new RegExp(`^DATA QUERY (USERINFO|BIODATA|FINGERTMP|FACE) .*PIN=${pin}$`);
  if (!allowed.test(command)) throw new Error(`Refusing a command that is not a read of PIN ${pin}: ${command.slice(0, 60)}`);
  return command;
}

/** One uploaded line -> { kind, fields } with every template/photo value replaced by its length. */
export function redactLine(line) {
  let text = line.trim();
  let kind = "";
  const lead = /^([A-Za-z_]+) (?=[A-Za-z_]+=)/.exec(text);
  if (lead) {
    kind = lead[1].toUpperCase();
    text = text.slice(lead[0].length);
  }
  const fields = {};
  for (const part of text.split(TAB)) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1);
    fields[key] = SECRET_KEYS.test(key) || value.length > MAX_SHOWN ? `<${value.length} chars, not kept>` : value;
  }
  return { kind, fields };
}

export const pinOf = (f) => f.PIN ?? f.Pin ?? f.pin ?? f.PIN2;

export function createBiometricProbe({ serial, pin, logFile, quiet = false, answerTimeoutMs = 45_000, graceMs = 4000, onDone }) {
  const steps = buildPlan(pin);
  const results = steps.map((s) => ({ ...s, code: null, lines: [] }));
  const otherPins = new Map();
  let cursor = 0, inFlight = null, finished = false;
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);

  function release(step) {
    if (inFlight?.step.id !== step.id) return;
    inFlight = null;
    finishIfDone();
  }

  function nextCommand() {
    if (finished) return null;
    if (inFlight) {
      if (Date.now() - inFlight.sentAt < answerTimeoutMs) return null;
      say(`     no answer to "${inFlight.step.label}", moving on`);
      log({ kind: "timeout", id: inFlight.step.id });
      inFlight = null;
    }
    const step = steps[cursor];
    if (!step) return null;
    assertReadOnly(step.command, pin);
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> ${step.label}`);
    log({ kind: "sent", id: step.id, command: step.command });
    return `C:${step.id}:${step.command}`;
  }

  function finishIfDone() {
    if (finished || cursor < steps.length || inFlight) return;
    finished = true;
    log({ kind: "done" });
    onDone?.({ pin, results, otherPins: Object.fromEntries(otherPins) });
  }

  function recordUpload(body, route, table) {
    const owner = results.find((r) => r.id === inFlight?.step.id);
    let count = 0;
    for (const raw of body.split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const { kind, fields } = redactLine(raw);
      if (!Object.keys(fields).length) continue; // OPLOG rows and the like: no fields to report
      const linePin = pinOf(fields);
      if (linePin !== undefined && Number(linePin) !== pin) {
        // Somebody else's record: count it, keep nothing.
        otherPins.set(kind || table || "?", (otherPins.get(kind || table || "?") ?? 0) + 1);
        continue;
      }
      count += 1;
      const entry = { route, table, kind, fields };
      owner?.lines.push(entry);
      log({ kind: "upload-line", id: owner?.id ?? null, ...entry });
      say(`     ${kind || table || route}: ${JSON.stringify(fields)}`);
    }
    return count;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://probe.local");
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
        const r = results.find((x) => x.id === id);
        if (!r) continue;
        r.code = q.get("Return");
        log({ kind: "result", id, code: r.code });
        say(`     Return=${r.code}`);
        // Uploads for a query can arrive just after its result; wait before moving on.
        setTimeout(() => release(r), graceMs);
      }
    } else if ((route === "/iclock/cdata" || route === "/iclock/fdata") && req.method === "POST") {
      reply = `OK: ${recordUpload(body, route, url.searchParams.get("table") ?? "")}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
    finishIfDone();
  });
  return { server, steps };
}

function describe(results) {
  const out = [];
  for (const r of results) {
    out.push(`\n${r.label}\n  command result: ${r.code === null ? "no answer" : `Return=${r.code}`}`);
    const bio = r.lines.filter((l) => l.kind !== "USER");
    if (!r.lines.length) out.push("  nothing uploaded for this member");
    for (const l of r.lines) out.push(`  ${l.kind || l.table || l.route}: ${Object.entries(l.fields).map(([k, v]) => `${k}=${v}`).join("  ")}`);
    if (bio.length) {
      const flag = bio.some((l) => Object.keys(l.fields).some((k) => /^valid$/i.test(k)));
      out.push(`  -> ${bio.length} template line(s); on/off field (Valid): ${flag ? "YES" : "not present"}`);
    }
  }
  return out.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, pin: null, log: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--pin") o.pin = Number(argv[++i]);
    else if (a === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(o.pin)) throw new Error("--pin is required");
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-biometric-probe-${Date.now()}.jsonl`);
  const { server, steps } = createBiometricProbe({
    serial: o.serial, pin: o.pin, logFile,
    onDone: (s) => {
      console.log("\n================ RESULT (nothing on the device was changed) ================");
      console.log(describe(s.results));
      const others = Object.entries(s.otherPins);
      if (others.length) console.log(`\nOther members' lines the device sent anyway (counted, not kept): ${others.map(([k, n]) => `${k} x${n}`).join(", ")}`);
      console.log(`\nLog file (no template data in it): ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Biometric read-only probe, PIN ${o.pin}, serial ${o.serial}, ${steps.length} reads.`);
    console.log(`Device Cloud Server: 192.168.29.53 (this laptop), port ${o.port}. Waiting for the device...\n`);
  });
  server.on("error", (e) => {
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  });
}
