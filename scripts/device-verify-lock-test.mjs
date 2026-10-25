// eSSL door-control test: can MyFitDesk block an expired member over push alone by
// switching them to "password only" (Verify) with a password nobody knows, and
// unblock them by switching back? (SMART-ACCESS.md, "Still open": the owner ruled
// out a staff step, and the per-user expiration mode cannot be set over push.)
//
// Three modes, run one at a time:
//   read    INFO, read the user, done.
//   lock    read the user, save their fields to a backup file, rewrite them with
//           Verify=<code> (default 3, password only) and a random 8-digit
//           password, read back. Try the face on the device: it should now fail.
//   unlock  read the user, rewrite them with the fields from the backup file,
//           read back, delete the backup. The face should work again.
//
// Safety, same spirit as the other expiry tools: one serial, one PIN; only INFO,
// `DATA QUERY USERINFO PIN=<pin>` and `DATA UPDATE USERINFO PIN=<pin>` can be
// queued; no DELETE of any kind; biometric lines dropped; lock refuses to run if
// a backup already exists (so the original values are never overwritten with
// locked ones), and unlock refuses without one.
//
//   node scripts/device-verify-lock-test.mjs --pin 137 --mode lock [--verify 3] [--method verify|grp]
//
// `--method grp` locks the way eSSL's own eBioServer blocks a user instead
// (`DeviceCommand_BlockUnBlockUser`): Grp=100, an access group that does not exist;
// Verify and Passwd are left as they are. Unlock restores the backup either way.
//        [--port 8082] [--serial NYU7252101091] [--backup <file>] [--log <file>]

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";
const FIELD_ORDER = ["Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime"];

// The device REPORTS dates as YYYYMMDD but misreads that shape when it is sent back:
// writing StartDatetime=20261022 stored "20260100" (observed 2026-10-22, which made
// user 137 expire). Writes must use "YYYY-MM-DD HH:MM:SS"; "0" means no date.
export function deviceDate(value) {
  const v = String(value ?? "");
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    if (Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) throw new Error(`Not a real date: ${v}`);
    return `${m[1]}-${m[2]}-${m[3]} 00:00:00`;
  }
  if (v === "" || v === "0" || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return v;
  throw new Error(`Unrecognised date: ${v}`);
}

export function userCommand(pin, fields) {
  for (const k of FIELD_ORDER) if (/[\t\r\n]/.test(fields[k] ?? "")) throw new Error(`Field ${k} contains a tab or newline`);
  const out = { ...fields, StartDatetime: deviceDate(fields.StartDatetime), EndDatetime: deviceDate(fields.EndDatetime) };
  return [`DATA UPDATE USERINFO PIN=${pin}`, ...FIELD_ORDER.map((k) => `${k}=${out[k] ?? ""}`)].join(TAB);
}

export function lockedFields(original, verify, password, method = "verify") {
  if (method === "grp") return { ...original, Grp: "100" };
  if (method !== "verify") throw new Error(`Unknown method: ${method}`);
  return { ...original, Verify: String(verify), Passwd: password };
}

export function assertAllowed(command, pin) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (command === "INFO" || command === `DATA QUERY USERINFO PIN=${pin}`) return command;
  if (command.startsWith(`DATA UPDATE USERINFO PIN=${pin}${TAB}`)) return command;
  throw new Error(`Refusing to queue a command outside the plan: ${command.slice(0, 60)}`);
}

export function buildPlan(mode) {
  const steps = [{ phase: "info", label: "device counts", command: "INFO" }, { phase: "read", label: "read user" }];
  if (mode === "lock" || mode === "unlock") steps.push({ phase: "write", label: mode }, { phase: "readback", label: "read user back" });
  else if (mode !== "read") throw new Error(`Unknown mode: ${mode}`);
  return steps.map((s, i) => ({ ...s, id: 9500 + i }));
}

export function createVerifyServer({ serial, pin, mode, verify = 3, method = "verify", backupFile, logFile, quiet = false, graceMs = 3000, onDone }) {
  if (mode === "lock" && fs.existsSync(backupFile)) throw new Error(`Backup ${backupFile} already exists: run --mode unlock first.`);
  const backup = mode === "unlock" ? JSON.parse(fs.readFileSync(backupFile, "utf8")) : null;
  if (backup && Number(backup.PIN) !== pin) throw new Error(`Backup is for PIN ${backup.PIN}, not ${pin}`);
  const steps = buildPlan(mode);
  const password = String(crypto.randomInt(10_000_000, 100_000_000));
  let cursor = 0, inFlight = null, aborted = null, finished = false, before = null, after = null, writeCode = null;
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const summary = () => ({ mode, pin, aborted, writeCode, before, after });
  const abort = (reason) => {
    aborted = reason;
    say(`\nABORT: ${reason}`);
    log({ kind: "abort", reason });
    onDone?.(summary());
  };

  function nextCommand() {
    if (aborted || finished) return null;
    if (inFlight) {
      if (Date.now() - inFlight.sentAt < 90_000) return null;
      return abort(`No answer to "${inFlight.step.label}" within 90 s.`), null;
    }
    const step = steps[cursor];
    if (!step) return null;
    let command = step.command;
    try {
      if (step.phase === "read" || step.phase === "readback") command = `DATA QUERY USERINFO PIN=${pin}`;
      if (step.phase === "write") {
        if (!before) return abort(`User ${pin} did not come back on the first read, so nothing is written.`), null;
        if (mode === "lock") {
          fs.writeFileSync(backupFile, JSON.stringify(before, null, 2));
          command = userCommand(pin, lockedFields(before, verify, password, method));
        } else {
          command = userCommand(pin, backup);
        }
      }
      assertAllowed(command, pin);
    } catch (e) {
      return abort(String(e.message ?? e)), null;
    }
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, command: command.replace(/Passwd=\d+/, "Passwd=<random>") });
    return `C:${step.id}:${command}`;
  }

  function finishIfDone() {
    if (aborted || finished || cursor < steps.length || inFlight) return;
    finished = true;
    if (mode === "unlock" && writeCode === "0") fs.rmSync(backupFile, { force: true });
    log({ kind: "done" });
    onDone?.(summary());
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://verify.local");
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
        log({ kind: "result", id, code });
        say(`     result ${id}: Return=${code}`);
        if (steps.find((s) => s.id === id)?.phase === "write") writeCode = code;
        if (inFlight?.step.id === id) {
          setTimeout(() => {
            if (inFlight?.step.id === id) inFlight = null;
            finishIfDone();
          }, graceMs);
        }
      }
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l);
        if (Number(f.PIN) !== pin) continue;
        const phase = inFlight?.step.phase;
        if (phase === "read") before = f;
        else if (phase === "readback") after = f;
        else continue;
        const shown = { ...f, Passwd: f.Passwd ? "<set>" : "" };
        log({ kind: "user-line", phase, fields: shown });
        say(`     user ${pin}: ${JSON.stringify(shown)}`);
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
  const o = { port: 8082, serial: DEFAULT_SERIAL, pin: null, mode: null, verify: 3, backup: null, log: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--pin") o.pin = Number(argv[++i]);
    else if (a === "--mode") o.mode = argv[++i];
    else if (a === "--verify") o.verify = Number(argv[++i]);
    else if (a === "--method") o.method = argv[++i];
    else if (a === "--backup") o.backup = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(o.pin) || !o.mode) throw new Error("--pin and --mode (read|lock|unlock) are required");
  if (!Number.isInteger(o.verify) || o.verify < 0 || o.verify > 255) throw new Error("--verify must be a small whole number");
  const backupFile = o.backup ?? path.join(os.tmpdir(), `essl-verify-lock-${o.pin}.json`);
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-verify-lock-${Date.now()}.jsonl`);
  const { server, steps } = createVerifyServer({
    serial: o.serial, pin: o.pin, mode: o.mode, verify: o.verify, method: o.method ?? "verify", backupFile, logFile,
    onDone: (s) => {
      console.log("\n================ RESULT ================");
      if (s.aborted) console.log(`Aborted: ${s.aborted}`);
      if (s.writeCode !== null) console.log(`Write (${s.mode}): Return=${s.writeCode}`);
      if (s.before && s.after) for (const k of FIELD_ORDER) if ((s.before[k] ?? "") !== (s.after[k] ?? "")) console.log(`  ${k}: ${k === "Passwd" ? (s.before[k] ? "<set>" : "''") : s.before[k]} -> ${k === "Passwd" ? (s.after[k] ? "<set>" : "''") : s.after[k]}`);
      if (s.mode === "lock") console.log(`\nBackup of the original fields: ${backupFile}\nNow try the face on the device. Then run --mode unlock.`);
      if (s.mode === "unlock") console.log("\nNow try the face on the device again: it should verify.");
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Verify-lock test, mode ${o.mode}${o.mode === "lock" ? ` (${o.method ?? "verify"})` : ""}, PIN ${o.pin}, serial ${o.serial}, ${steps.length} steps.`);
    console.log(`Device Cloud Server: 192.168.29.53 (this laptop), port ${o.port}. Waiting for the device...\n`);
  });
  server.on("error", (e) => {
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  });
}
