// eSSL expiration-mode field-discovery test (SMART-ACCESS.md, "Still open").
//
// Question: a user created from the server starts with expiration mode "None",
// so the device ignores EndDatetime. Which push field, if any, sets the mode
// to "Expired Date" at creation?
//
// This is a throwaway laptop server, like device-push-probe.mjs, but it DOES
// queue commands. It is deliberately narrow:
//   - it talks to ONE serial only (--serial, default the owner's test device);
//   - it can only send INFO, `DATA QUERY USERINFO` and `DATA UPDATE ...` for the
//     PINs 9990-9997 (and read-only queries for 9001). Nothing else can be
//     queued: every command passes `assertAllowed()` first;
//   - it never sends a DELETE (unproven scope, see SMART-ACCESS.md). Delete the
//     test users on the device afterwards;
//   - it refuses to start the writes if any of 9990-9997 already exists;
//   - it never logs biometric lines (TMP= / BIOPHOTO= / Content=).
//
//   node scripts/device-expiry-field-test.mjs [--port 8082] [--serial NYU7252101091]
//        [--log <file>] [--force] [--readback-only]
//
// It is not part of the app and touches no database.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";

export const DEFAULT_SERIAL = "NYU7252101091";
export const TEST_PINS = [9990, 9991, 9992, 9993, 9994, 9995, 9996, 9997];
const READ_ONLY_EXTRA_PINS = [9001]; // the user whose mode is already "Expired Date"
const KNOWN_USER_FIELDS = new Set([
  "PIN", "Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime",
]);
const TAB = "\t";
const START = "2026-10-22 00:00:00";
const END = "2026-10-23 00:00:00"; // tomorrow: expiry would be visible in a day, and the mode is readable now

/** One candidate per user. `extra` is appended to the normal USERINFO fields. */
export const CANDIDATES = [
  { pin: 9990, label: "control: real Start/End dates only, no extra field", extra: [] },
  { pin: 9991, label: "ExpireMode=1", extra: ["ExpireMode=1"] },
  { pin: 9992, label: "UseValidDate=1", extra: ["UseValidDate=1"] },
  { pin: 9993, label: "UserValidTime=1", extra: ["UserValidTime=1"] },
  { pin: 9994, label: "access-control style: DATA UPDATE user ... StartTime/EndTime", raw: accessStyle(9994) },
  { pin: 9995, label: "ExpiryMode=1", extra: ["ExpiryMode=1"] },
  { pin: 9996, label: "EnableExpire=1", extra: ["EnableExpire=1"] },
  {
    pin: 9997,
    label: "shotgun: several names at once",
    extra: ["ExpireMode=1", "UseValidDate=1", "UserValidTime=1", "Expiry=1", "EnableExpire=1", "ValidMode=1", "ExpireFlag=1", "ValidFlag=1"],
  },
];

function accessStyle(pin) {
  // The ZKTeco access-controller push shape. Unproven on this firmware.
  return ["DATA UPDATE user CardNo=", `Pin=${pin}`, "Password=", "Group=1", `StartTime=${START}`, `EndTime=${END}`, `Name=MFD T${pin - 9989}`, "Privilege=0"].join(TAB);
}

function userInfoCommand({ pin, extra = [] }) {
  return [
    "DATA UPDATE USERINFO " + `PIN=${pin}`,
    `Name=MFD T${pin - 9989}`,
    "Pri=0",
    "Passwd=",
    "Card=",
    "Grp=1",
    "TZ=0000000100000000",
    "Verify=0",
    "ViceCard=",
    `StartDatetime=${START}`,
    `EndDatetime=${END}`,
    ...extra,
  ].join(TAB);
}

/** The only commands this tool may ever queue. Throws on anything else. */
export function assertAllowed(command) {
  if (command === "INFO") return command;
  let m = /^DATA QUERY USERINFO PIN=(\d+)$/.exec(command);
  if (m && (TEST_PINS.includes(Number(m[1])) || READ_ONLY_EXTRA_PINS.includes(Number(m[1])))) return command;
  m = /^DATA UPDATE (?:USERINFO PIN|user CardNo=\tPin)=(\d+)(?:\t|$)/.exec(command);
  if (m && TEST_PINS.includes(Number(m[1])) && !/[\r\n]/.test(command)) return command;
  throw new Error(`Refusing to queue a command outside the test plan: ${command.slice(0, 60)}`);
}

/** The steps, in order. Each is { id, phase, pin?, label, command }. */
export function buildPlan({ readbackOnly = false } = {}) {
  const steps = [];
  const add = (phase, command, extra = {}) => steps.push({ phase, command: assertAllowed(command), ...extra });
  add("info", "INFO", { label: "device counts before" });
  for (const pin of TEST_PINS) add("preflight", `DATA QUERY USERINFO PIN=${pin}`, { pin, label: `does ${pin} already exist?` });
  if (!readbackOnly) {
    for (const c of CANDIDATES) {
      add("write", c.raw ?? userInfoCommand(c), { pin: c.pin, label: c.label });
    }
  }
  for (const pin of [...TEST_PINS, ...READ_ONLY_EXTRA_PINS]) add("readback", `DATA QUERY USERINFO PIN=${pin}`, { pin, label: `read ${pin} back` });
  add("info", "INFO", { label: "device counts after" });
  return steps.map((s, i) => ({ ...s, id: 9100 + i }));
}

/** Drop biometric lines, keep USER lines. Pure, for the self-test. */
export function safeLines(body) {
  return body
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .filter((l) => !/(^|\s)(TMP|BIOPHOTO|Content)=/i.test(l));
}

/** Parse "USER PIN=9990\tName=..." (tab or space separated) into a field map. */
export function parseUserLine(line) {
  const text = line.replace(/^\s*(USER|user)\s+/, "");
  const fields = {};
  for (const part of text.split(/\t/)) {
    const eq = part.indexOf("=");
    if (eq > 0) fields[part.slice(0, eq).trim()] = part.slice(eq + 1);
  }
  return fields;
}

function parseResults(body) {
  const out = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const q = new URLSearchParams(line.trim());
    if (q.get("ID")) out.push({ id: Number(q.get("ID")), code: q.get("Return"), cmd: q.get("CMD") });
  }
  return out;
}

export function createTestServer({ serial, logFile, force = false, readbackOnly = false, quiet = false, onDone }) {
  const plan = buildPlan({ readbackOnly });
  let cursor = 0; // next step to send
  let inFlight = null; // { step, sentAt }
  let aborted = null;
  let finished = false;
  const results = new Map(); // step id -> return code
  const userLines = new Map(); // pin -> parsed fields (latest)
  const existing = new Set();
  const infoLines = [];
  const log = (entry) => {
    fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  };
  const say = (msg) => {
    if (!quiet) console.log(msg);
  };

  function nextCommand() {
    if (aborted) return null;
    if (inFlight) {
      if (Date.now() - inFlight.sentAt < 90_000) return null; // wait for its result
      say(`  step ${inFlight.step.id} timed out, moving on`);
      results.set(inFlight.step.id, "timeout");
      inFlight = null;
    }
    // After the preflight, stop if any test PIN exists (unless --force).
    const step = plan[cursor];
    if (!step) return null;
    if (step.phase === "write" && existing.size > 0 && !force) {
      aborted = `PIN(s) ${[...existing].join(", ")} already exist on the device. Delete them there first or pass --force.`;
      say(`\nABORT: ${aborted}`);
      log({ kind: "abort", reason: aborted });
      onDone?.(summarize());
      return null;
    }
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, pin: step.pin ?? null, command: step.command });
    return `C:${step.id}:${step.command}`;
  }

  function finishIfDone() {
    if (!aborted && !finished && cursor >= plan.length && !inFlight) {
      finished = true;
      log({ kind: "done" });
      onDone?.(summarize());
    }
  }

  function summarize() {
    const rows = CANDIDATES.map((c) => {
      const step = plan.find((s) => s.phase === "write" && s.pin === c.pin);
      const read = userLines.get(c.pin);
      return {
        pin: c.pin,
        candidate: c.label,
        writeReturn: step ? (results.get(step.id) ?? "no result") : "skipped",
        readback: read ?? null,
        newFields: read ? Object.keys(read).filter((k) => !KNOWN_USER_FIELDS.has(k)) : [],
      };
    });
    return { aborted, existing: [...existing], rows, ref9001: userLines.get(9001) ?? null, info: infoLines };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://test.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    const sn = url.searchParams.get("SN") ?? url.searchParams.get("sn");
    if (sn !== serial) {
      log({ kind: "ignored-serial", serial: sn, path: url.pathname });
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply = null;

    if (route === "/iclock/getrequest") {
      const cmd = nextCommand();
      reply = cmd ? `${cmd}\n` : "OK";
    } else if (route === "/iclock/devicecmd") {
      for (const r of parseResults(body)) {
        results.set(r.id, r.code);
        log({ kind: "result", id: r.id, code: r.code, cmd: r.cmd });
        say(`     result ${r.id}: Return=${r.code}`);
        if (inFlight && inFlight.step.id === r.id) {
          // Give a following OPERLOG upload a moment to arrive before the next step.
          setTimeout(() => {
            if (inFlight && inFlight.step.id === r.id) inFlight = null;
            finishIfDone();
          }, Number(process.env.FIELD_TEST_GRACE_MS ?? 3000));
        }
      }
      reply = "OK";
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      const q = (url.searchParams.get("table") ?? "").toUpperCase();
      const userLinesNow = lines.filter((l) => /^\s*USER\s/i.test(l));
      for (const l of userLinesNow) {
        const f = parseUserLine(l);
        const pin = Number(f.PIN);
        if (!Number.isFinite(pin)) continue;
        userLines.set(pin, f);
        if (inFlight?.step.phase === "preflight" && TEST_PINS.includes(pin)) existing.add(pin);
        log({ kind: "user-line", pin, fields: f });
        say(`     device reports user ${pin}: ${JSON.stringify(f)}`);
      }
      if (q === "OPERLOG" || q === "") {
        for (const l of lines) {
          if (/^\s*USER\s/i.test(l)) continue;
          if (/\b(UserCount|FaceCount|FPCount|FaceFunOn|FingerFunOn)=/.test(l)) infoLines.push(l);
        }
      }
      log({ kind: "upload", table: q || null, lines: lines.length });
      reply = `OK: ${lines.length}`;
    } else {
      // Handshake, ping, attendance uploads and the rest: same replies as the probe.
      const out = handleProbeRequest({
        method: req.method ?? "GET",
        pathname: url.pathname,
        query: url.searchParams,
        body,
      });
      reply = out.reply;
      if (out.record.kind === "command-result") reply = "OK";
    }

    // INFO's answer comes back inside the command result or an upload; keep the raw text too.
    if (inFlight?.step.command === "INFO" && body && /FaceCount|UserCount/.test(body)) {
      infoLines.push(...safeLines(body));
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
    finishIfDone();
  });

  return { server, plan, summarize };
}

function printSummary(s) {
  console.log("\n================ RESULT ================");
  if (s.aborted) console.log(`Aborted: ${s.aborted}`);
  for (const r of s.rows) {
    console.log(`\nUser ${r.pin}  (${r.candidate})`);
    console.log(`  write Return code: ${r.writeReturn}`);
    console.log(`  read back from device: ${r.readback ? JSON.stringify(r.readback) : "(nothing came back)"}`);
    if (r.newFields.length) console.log(`  *** NEW FIELD(S) in the device's own reply: ${r.newFields.join(", ")}`);
  }
  console.log(`\nReference user 9001 (already "Expired Date"): ${s.ref9001 ? JSON.stringify(s.ref9001) : "(nothing came back)"}`);
  console.log("\nNow check each test user on the device (Menu > User Mgt > the user > expiration setting).");
  console.log("Write down which users, if any, show \"Expired Date\". Then delete users 9990-9997 ON THE DEVICE.");
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = { port: 8082, serial: DEFAULT_SERIAL, log: null, force: false, readbackOnly: false };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--serial") opts.serial = argv[++i];
    else if (a === "--log") opts.log = argv[++i];
    else if (a === "--force") opts.force = true;
    else if (a === "--readback-only") opts.readbackOnly = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  const logFile = opts.log ?? path.join(os.tmpdir(), `essl-expiry-field-test-${Date.now()}.jsonl`);
  const { server, plan } = createTestServer({
    serial: opts.serial,
    logFile,
    force: opts.force,
    readbackOnly: opts.readbackOnly,
    onDone: (s) => {
      printSummary(s);
      console.log(`\nLog file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(opts.port, "0.0.0.0", () => {
    console.log(`eSSL expiration-mode field test, serial ${opts.serial}, ${plan.length} steps.`);
    console.log(`Log file: ${logFile}`);
    console.log("On the device: Menu > COMM. > Cloud Server Setting");
    for (const ip of lanAddresses()) console.log(`    Server address ${ip}   Port ${opts.port}   (HTTPS/domain name off)`);
    console.log("Waiting for the device to check in (about every 10 seconds)...\n");
  });
  server.on("error", (err) => {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  });
  process.on("SIGINT", () => {
    console.log("\nStopped early.");
    server.close(() => process.exit(0));
  });
}
