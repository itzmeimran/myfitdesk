// eSSL expiration-mode watcher: what does the device itself upload when someone
// changes a user's expiry rule (None -> Expired Date) or its dates on the device
// screen? (SMART-ACCESS.md, "Still open"; the push read of a user never showed
// the mode, but the device may report an edit on its own if it is asked to.)
//
// How it differs from device-push-probe.mjs: the handshake reply adds the
// `EnrollUser` and `ChgUser` flags to TransFlag, which is how a ZKTeco/eSSL push
// server asks a device to upload user records as they are added or edited. It
// still leaves out fingerprint, face and photo flags, and any biometric table is
// dropped here as well (SMART-ACCESS.md: never store raw biometrics).
//
// What it prints, for every upload from the device:
//   - the table and every non-biometric line, in full (so a field we have never
//     seen is visible), and
//   - for a USER line, a diff against the last USER line seen for that PIN, with
//     any field outside the eleven we already know marked NEW.
//
// Safety, same spirit as the other tools:
//   - the only commands it can queue are `INFO` and `DATA QUERY USERINFO PIN=<pin>`
//     (read-only), and only when --pin is given;
//   - it never writes, deletes or enrolls anything;
//   - one serial only; any other serial gets a 404.
//
//   node scripts/device-mode-change-watch.mjs [--pin 9960] [--every 20] [--port 8082]
//        [--serial NYU7252101091] [--trans-flag "TransData AttLog OpLog EnrollUser ChgUser"]
//        [--log <file>]
//
// On the device (Menu > COMM. > Cloud Server Setting) point the server address at
// this laptop and the same port, then on the device screen open the user, change
// the expiry rule and/or dates, and save. Watch this window and the log file.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

export const WATCH_TRANS_FLAG = "TransData AttLog OpLog EnrollUser ChgUser";
export const KNOWN_USER_FIELDS = new Set([
  "PIN", "Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime",
]);
const BIOMETRIC_TABLES = new Set(["BIODATA", "BIOPHOTO", "FACE", "FINGERTMP", "FP", "FVEIN", "PALM", "USERPIC", "ATTPHOTO", "BIOPHOTOLOG"]);

/** Compare two parsed USER lines. Pure, for the self-test. */
export function diffUser(before, after) {
  const out = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)]);
  for (const k of keys) {
    const was = before?.[k];
    const now = after[k];
    if (was === now) continue;
    out.push({
      field: k,
      was: was ?? null,
      now: now ?? null,
      isNew: !KNOWN_USER_FIELDS.has(k),
    });
  }
  return out;
}

const WRITE_ORDER = ["Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime"];

/** The device reports dates as YYYYMMDD but misreads that shape when it is sent back. */
export function deviceDate(v) {
  if (v === undefined || v === null || v === "" || v === "0") return "0";
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  return m ? `${m[1]}-${m[2]}-${m[3]} 00:00:00` : v;
}

/** Rebuild a write that restores exactly what was read, plus the extra fields. Pure, for the self-test. */
export function buildUpdateCommand(fields, extras) {
  const pin = fields.PIN ?? fields.Pin;
  if (!/^\d{1,10}$/.test(pin ?? "")) throw new Error("No usable PIN in the read");
  const parts = [`DATA UPDATE USERINFO PIN=${pin}`];
  for (const k of WRITE_ORDER) {
    const v = k === "StartDatetime" || k === "EndDatetime" ? deviceDate(fields[k]) : (fields[k] ?? "");
    parts.push(`${k}=${v}`);
  }
  for (const [k, v] of extras) parts.push(`${k}=${v}`);
  return parts.join("\t");
}

/**
 * What can be queued: INFO, a read of the PIN, and — only when --set was given — ONE
 * write for that same PIN (checked by exact prefix, no line breaks).
 */
export function assertAllowed(cmd, pin, allowWrite = false) {
  if (cmd === "INFO") return cmd;
  if (pin !== null && cmd === `DATA QUERY USERINFO PIN=${pin}`) return cmd;
  if (allowWrite && pin !== null && cmd.startsWith(`DATA UPDATE USERINFO PIN=${pin}\t`) && !/[\r\n]/.test(cmd)) return cmd;
  throw new Error(`Refusing to queue: ${cmd.slice(0, 60)}`);
}

function istStamp(d = new Date()) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(d) + " IST";
}

function parseArgs(argv) {
  const o = { pin: null, port: 8082, serial: DEFAULT_SERIAL, transFlag: WATCH_TRANS_FLAG, log: null, every: null, set: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pin") o.pin = String(Number(argv[++i]));
    else if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--trans-flag") o.transFlag = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else if (a === "--every") o.every = Number(argv[++i]);
    else if (a === "--set") {
      for (const pair of argv[++i].split(",")) {
        const [k, v] = pair.split("=");
        if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k ?? "") || !/^[A-Za-z0-9 :._-]{0,40}$/.test(v ?? "")) throw new Error(`Bad --set pair: ${pair}`);
        o.set.push([k, v]);
      }
    }
    else throw new Error(`Unknown option: ${a}`);
  }
  if (o.set.length && o.pin === null) throw new Error("--set needs --pin");
  if (o.every !== null && (!Number.isFinite(o.every) || o.every < 5)) throw new Error("--every must be at least 5 (seconds)");
  if (o.every !== null && o.pin === null) throw new Error("--every needs --pin");
  if (o.pin !== null && !/^\d{1,10}$/.test(o.pin)) throw new Error("--pin must be digits");
  return o;
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-mode-watch-${Date.now()}.jsonl`);
  const lastUser = new Map(); // PIN -> parsed fields
  const queue = [];
  let nextId = 9600;
  let queryWanted = false;

  let writeQueued = false;
  const enqueue = (command, label) => {
    queue.push({ id: nextId++, command: assertAllowed(command, o.pin, o.set.length > 0), label });
  };
  enqueue("INFO", "device counts");
  if (o.pin) enqueue(`DATA QUERY USERINFO PIN=${o.pin}`, `baseline read of ${o.pin}`);

  const log = (entry) => fs.appendFileSync(logFile, `${JSON.stringify({ atIst: istStamp(), ...entry })}\n`);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://watch.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn");
    if (serial !== o.serial) return res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");

    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    const table = (url.searchParams.get("table") ?? "").toUpperCase();
    let reply = "OK";

    if (route === "/iclock/getrequest") {
      if (queryWanted && o.pin) {
        queryWanted = false;
        enqueue(`DATA QUERY USERINFO PIN=${o.pin}`, `read ${o.pin} after a change`);
      }
      const step = queue.shift();
      if (step) {
        console.log(`${istStamp()}  -> queue [${step.label}]  ${step.command}`);
        log({ kind: "queued", command: step.command, id: step.id });
        reply = `C:${step.id}:${step.command}\n`;
      }
    } else if (route === "/iclock/devicecmd") {
      console.log(`${istStamp()}  command result: ${body.trim().split(/\r?\n/)[0]}`);
      log({ kind: "command-result", body: body.slice(0, 500) });
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      if (BIOMETRIC_TABLES.has(table)) {
        console.log(`${istStamp()}  upload table=${table}  (biometric, ${Buffer.byteLength(body)} bytes, dropped)`);
        log({ kind: "biometric-dropped", table, bytes: Buffer.byteLength(body) });
        reply = "OK: 0";
      } else {
        const lines = safeLines(body);
        console.log(`${istStamp()}  upload table=${table || "(none)"}  ${lines.length} line(s)  query=${JSON.stringify(Object.fromEntries(url.searchParams))}`);
        for (const l of lines) {
          console.log(`     ${l.replace(/\t/g, " <TAB> ").slice(0, 400)}`);
          if (/^\s*USER\s/i.test(l) || /^\s*USERINFO\s/i.test(l)) {
            const f = parseUserLine(l.replace(/^\s*USERINFO\s+/i, "USER "));
            const pin = f.PIN ?? f.Pin;
            const first = !lastUser.has(pin);
            const d = diffUser(lastUser.get(pin) ?? null, f);
            lastUser.set(pin, f);
            if (first) console.log(`     first time seeing PIN ${pin}; only fields outside the known eleven are flagged`);
            for (const c of first ? d.filter((x) => x.isNew) : d) {
              console.log(`     ${c.isNew ? "*** NEW FIELD ***" : "changed"}  PIN ${pin}  ${c.field}: ${c.was ?? "(absent)"} -> ${c.now ?? "(absent)"}`);
            }
            if (o.pin && pin === o.pin) queryWanted = false;
            // --set: after the FIRST read of the PIN, write it back unchanged plus the extra fields, once.
            if (o.set.length && !writeQueued && pin === o.pin) {
              writeQueued = true;
              const backup = `${logFile}.backup-${o.pin}.json`;
              fs.writeFileSync(backup, JSON.stringify(f, null, 1));
              console.log(`     backup of what was read: ${backup}`);
              enqueue(buildUpdateCommand(f, o.set), `write ${o.pin} back unchanged + ${o.set.map(([k, v]) => `${k}=${v}`).join(", ")}`);
              enqueue(`DATA QUERY USERINFO PIN=${o.pin}`, `read ${o.pin} after the write`);
            }
          } else if (o.pin && new RegExp(`\\b${o.pin}\\b`).test(l)) {
            queryWanted = true; // something about our PIN happened: read it back next poll
          }
        }
        log({ kind: "upload", table, query: Object.fromEntries(url.searchParams), lines });
        reply = `OK: ${lines.length}`;
      }
    } else {
      const r = handleProbeRequest({
        method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body, transFlag: o.transFlag,
      });
      reply = r.reply;
      if (r.record.kind === "handshake") {
        console.log(`${istStamp()}  handshake from ${serial}, asked to upload: ${o.transFlag}`);
      }
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });

  // --every N: re-read the user every N seconds (read-only), so a change on the device
  // shows up as a diff within N seconds even if the device uploads nothing by itself.
  if (o.every !== null) {
    setInterval(() => { if (!queue.length) enqueue(`DATA QUERY USERINFO PIN=${o.pin}`, `periodic read of ${o.pin}`); }, o.every * 1000);
  }

  server.listen(o.port, "0.0.0.0", () => {
    console.log("eSSL mode-change watcher listening.");
    console.log(`  Log file: ${logFile}`);
    for (const ip of lanAddresses()) console.log(`  On the device: server address ${ip}  port ${o.port}  (domain name and HTTPS off)`);
    console.log(`  Only accepting serial ${o.serial}. Never writes or deletes. Ctrl+C to stop.`);
    console.log(o.pin
      ? `  Then on the device open user ${o.pin}, change its expiry rule and/or dates, and save.\n`
      : "  Then on the device open a test user, change its expiry rule and/or dates, and save.\n");
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
  process.on("SIGINT", () => { console.log(`\nStopped. Log: ${logFile}`); server.close(() => process.exit(0)); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
