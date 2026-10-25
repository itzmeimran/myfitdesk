// eSSL expiration-mode retest with correctly shaped dates (SMART-ACCESS.md, "Date trap").
//
// The 2026-10-21 test of `Expires=1` (the name eSSL's own PC SDK uses for the mode,
// `SetUserValidDate(..., Expires, ValidCount, StartDate, EndDate)`) left no record of
// how its dates were sent, and the device silently mangles `YYYYMMDD` dates. This
// rewrites existing users with their OWN fields, real dates in the shape the device
// parses ("YYYY-MM-DD HH:MM:SS"), and optional extra fields, then reads them back.
// The owner then looks at each user's expiration mode on the device.
//
//   node scripts/device-expiry-retest.mjs --start 2026-10-22 --end 2026-10-23 \
//        --write 138:Expires=1,ValidCount=0 --write 139: [--port 8082] [--log f]
//
// `--write 139:` (nothing after the colon) is a control: dates only, no extra field.
// `--create 9970:Expires=1` makes a NEW throwaway user instead: the first read must
// come back empty (the run aborts before any write if the PIN already exists), and
// the user is written with blank defaults and the name "MFD R<pin>".
// `--create-ebio 9977:date` (or `:datetime`) makes a NEW user with the exact command
// eSSL's own eBioServer sends (read from its eBioServerLibrary.dll, 2026-10-22):
//   DATA USER PIN=..<TAB>Name=..<TAB>Pri=0<TAB>Verify=0<TAB>Card=<TAB>Grp=1<TAB>Passwd=
//   <TAB>Expires=1<TAB>StartDatetime=..<TAB>EndDatetime=..
// (verb `DATA USER`, not `DATA UPDATE USERINFO`), with the dates as `YYYY-MM-DD`
// (date) or `YYYY-MM-DD 00:00:00` (datetime).
// Safety: one serial; only INFO, `DATA QUERY USERINFO`, `DATA UPDATE USERINFO` and
// `DATA USER` for the listed PINs; no DELETE; biometric lines dropped; an existing
// user that does not come back on the first read is never written.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";
import { userCommand } from "./device-verify-lock-test.mjs";

const TAB = "\t";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseWrite(arg) {
  const i = arg.indexOf(":");
  const pin = Number(arg.slice(0, i));
  if (i < 1 || !Number.isInteger(pin)) throw new Error(`Bad --write: ${arg}`);
  const extras = arg.slice(i + 1).split(",").map((s) => s.trim()).filter(Boolean);
  for (const e of extras) if (!/^[A-Za-z][A-Za-z0-9_]*=[A-Za-z0-9_:. -]*$/.test(e)) throw new Error(`Bad field: ${e}`);
  return { pin, extras };
}

// `table` is the word after `DATA UPDATE`: USERINFO (default) or the lower-case `user`.
export function retestCommand(pin, fields, { start, end, extras, table = "USERINFO" }) {
  if (table !== "USERINFO" && table !== "user") throw new Error(`--table must be USERINFO or user, got ${table}`);
  const built = userCommand(pin, { ...fields, StartDatetime: `${start} 00:00:00`, EndDatetime: `${end} 00:00:00` });
  const base = table === "USERINFO" ? built : built.replace("DATA UPDATE USERINFO ", `DATA UPDATE ${table} `);
  return extras.length ? [base, ...extras].join(TAB) : base;
}

export function ebioCommand(pin, { start, end, style }) {
  if (style !== "date" && style !== "datetime") throw new Error(`--create-ebio style must be date or datetime, got ${style}`);
  const d = (day) => (style === "date" ? day : `${day} 00:00:00`);
  return [`DATA USER PIN=${pin}`, `Name=MFD R${pin}`, "Pri=0", "Verify=0", "Card=", "Grp=1", "Passwd=", "Expires=1", `StartDatetime=${d(start)}`, `EndDatetime=${d(end)}`].join(TAB);
}

export function assertAllowed(command, pins) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (command === "INFO") return command;
  const m = /^DATA (?:QUERY USERINFO PIN=(\d+)$|UPDATE (?:USERINFO|user|USER_VALID_TIME) PIN=(\d+)\t|USER PIN=(\d+)\t)/.exec(command);
  if (m && pins.includes(Number(m[1] ?? m[2] ?? m[3]))) return command;
  throw new Error(`Refusing to queue a command outside the plan: ${command.slice(0, 60)}`);
}

export function newUserFields(pin) {
  return { PIN: String(pin), Name: `MFD R${pin}`, Pri: "0", Passwd: "", Card: "", Grp: "1", TZ: "0000000100000000", Verify: "0", ViceCard: "" };
}

export function createRetestServer({ serial, writes, start, end, table, logFile, quiet = false, graceMs = 3000, onDone }) {
  if (!DAY.test(start) || !DAY.test(end)) throw new Error("--start and --end must be YYYY-MM-DD");
  const pins = writes.map((w) => w.pin);
  const steps = [{ phase: "info", command: "INFO", label: "device counts" }];
  for (const p of pins) steps.push({ phase: "read", pin: p, label: `read ${p}` });
  for (const w of writes) steps.push({ phase: "write", pin: w.pin, label: w.ebio ? `${w.pin}: eBioServer DATA USER, ${w.ebio} dates` : `${w.pin}: dates${w.extras.length ? " + " + w.extras.join(", ") : " only (control)"}` });
  for (const p of pins) steps.push({ phase: "readback", pin: p, label: `read ${p} back` });
  steps.forEach((s, i) => (s.id = 9600 + i));
  let cursor = 0, inFlight = null, aborted = null, finished = false;
  const before = new Map(), after = new Map(), codes = new Map();
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const summary = () => ({ aborted, writes: writes.map((w) => ({ ...w, code: codes.get(w.pin) ?? "not sent", before: before.get(w.pin), after: after.get(w.pin) })) });
  const abort = (r) => { aborted = r; say(`\nABORT: ${r}`); log({ kind: "abort", reason: r }); onDone?.(summary()); return null; };

  function nextCommand() {
    if (aborted || finished) return null;
    if (inFlight) return Date.now() - inFlight.sentAt < 90_000 ? null : abort(`No answer to "${inFlight.step.label}".`);
    const step = steps[cursor];
    if (!step) return null;
    let command = step.command;
    try {
      if (step.phase === "read" || step.phase === "readback") command = `DATA QUERY USERINFO PIN=${step.pin}`;
      if (step.phase === "write") {
        const w = writes.find((x) => x.pin === step.pin);
        const existing = writes.filter((x) => x.create && before.has(x.pin)).map((x) => x.pin);
        if (existing.length) return abort(`User(s) ${existing.join(", ")} already exist, so nothing is written. Pick other PINs.`);
        const f = w.create ? newUserFields(step.pin) : before.get(step.pin);
        if (!f) return abort(`User ${step.pin} did not come back on the first read, so nothing is written.`);
        command = w.raw ?? (w.ebio ? ebioCommand(step.pin, { start, end, style: w.ebio }) : retestCommand(step.pin, f, { start, end, extras: w.extras, table }));
      }
      assertAllowed(command, pins);
    } catch (e) {
      return abort(String(e.message ?? e));
    }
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
    const url = new URL(req.url ?? "/", "http://retest.local");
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
        const step = steps.find((s) => s.id === id);
        if (step?.phase === "write") codes.set(step.pin, code);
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
  const o = { port: 8082, serial: DEFAULT_SERIAL, start: null, end: null, writes: [], log: null, table: "USERINFO" };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--start") o.start = argv[++i];
    else if (a === "--end") o.end = argv[++i];
    else if (a === "--write") o.writes.push(parseWrite(argv[++i]));
    else if (a === "--create") o.writes.push({ ...parseWrite(argv[++i]), create: true });
    else if (a === "--create-ebio") {
      const [pin, style] = argv[++i].split(":");
      o.writes.push({ pin: Number(pin), extras: [], create: true, ebio: style });
      if (!Number.isInteger(o.writes.at(-1).pin)) throw new Error(`Bad --create-ebio: ${argv[i]}`);
    }
    else if (a === "--raw-write") {
      // `--raw-write 139:DATA UPDATE USER_VALID_TIME PIN=139\tStartDatetime=...` ("\t" = a tab).
      const arg = argv[++i], k = arg.indexOf(":"), pin = Number(arg.slice(0, k));
      if (k < 1 || !Number.isInteger(pin)) throw new Error(`Bad --raw-write: ${arg}`);
      o.writes.push({ pin, extras: [], raw: arg.slice(k + 1).replaceAll("\\t", TAB) });
    }
    else if (a === "--table") o.table = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!o.writes.length) throw new Error("At least one --write or --create is required");
  if (new Set(o.writes.map((w) => w.pin)).size !== o.writes.length) throw new Error("Each PIN may appear once");
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-expiry-retest-${Date.now()}.jsonl`);
  const { server, steps } = createRetestServer({
    serial: o.serial, writes: o.writes, start: o.start, end: o.end, table: o.table, logFile,
    onDone: (s) => {
      console.log("\n================ RESULT ================");
      if (s.aborted) console.log(`Aborted: ${s.aborted}`);
      for (const w of s.writes) {
        console.log(`\n${w.pin} (${w.extras.length ? w.extras.join(", ") : "control, dates only"}): Return=${w.code}`);
        if (w.create && w.after) console.log(`  created: ${JSON.stringify(w.after)}`);
        else if (w.create) console.log("  not read back (was it created?)");
        if (!w.create && w.before && w.after) for (const k of new Set([...Object.keys(w.before), ...Object.keys(w.after)])) if (w.before[k] !== w.after[k]) console.log(`  ${k}: ${w.before[k]} -> ${w.after[k]}`);
      }
      console.log("\nNow open each user on the device and note its expiration mode (None / Expired Date / ...).");
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Expiry retest, ${steps.length} steps, dates ${o.start} -> ${o.end}. Device Cloud Server: 192.168.29.53, port ${o.port}.\n`);
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}
