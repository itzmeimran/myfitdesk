// eSSL expiration-mode test on EXISTING users (follow-up to device-expiry-field-test.mjs).
//
// The owner made users 137-139 by hand-testing: 137 had its expiration mode set
// to "Expired Date" on the device, 138 and 139 are on "None". This reads all
// three back (to compare what the device reports for the one that has the rule
// against the ones that do not), then rewrites 138 and 139 with their OWN
// current values plus one candidate field each, and reads them back again. The
// owner then looks at 138/139 on the device to see whether the mode changed.
//
// Safety, same spirit as the first tool: one serial; only INFO, read-only
// `DATA QUERY USERINFO`, and `DATA UPDATE` for the --write PINs, which can never
// include the --reference PIN; no DELETE of any kind; biometric lines dropped;
// a write is refused if the user was not read back from the device first (so it
// can copy their real name/dates and not overwrite them with guesses).
//
//   node scripts/device-expiry-live-test.mjs --live 137,138,139 --reference 137 \
//        --write 138:shotgun --write 139:access [--port 8082] [--serial ...] [--log f]
//
// A --write candidate is `shotgun`, `access`, or `Field=Value,Field2=Value2`.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";
const USER_FIELD_ORDER = ["Name", "Pri", "Passwd", "Card", "Grp", "TZ", "Verify", "ViceCard", "StartDatetime", "EndDatetime"];
export const SHOTGUN = ["ExpireMode=1", "UseValidDate=1", "UserValidTime=1", "Expiry=1", "ExpiryMode=1", "EnableExpire=1", "ValidMode=1", "ExpireFlag=1", "ValidFlag=1"];

/** Rebuild a user's own USERINFO command from what the device reported, plus extras. */
export function rewriteCommand(pin, fields, extras) {
  const parts = [`DATA UPDATE USERINFO PIN=${pin}`];
  for (const k of USER_FIELD_ORDER) parts.push(`${k}=${fields[k] ?? ""}`);
  return [...parts, ...extras].join(TAB);
}

/** The ZKTeco access-controller shape, filled from the user's own values. */
export function accessCommand(pin, fields) {
  return [
    "DATA UPDATE user CardNo=" + (fields.Card ?? ""),
    `Pin=${pin}`,
    `Password=${fields.Passwd ?? ""}`,
    "Group=" + (fields.Grp ?? "1"),
    `StartTime=${fields.StartDatetime ?? "0"}`,
    `EndTime=${fields.EndDatetime ?? "0"}`,
    `Name=${fields.Name ?? ""}`,
    "Privilege=" + (fields.Pri ?? "0"),
  ].join(TAB);
}

export function candidateCommand(pin, fields, spec) {
  if (spec === "access") return accessCommand(pin, fields);
  const extras = spec === "shotgun" ? SHOTGUN : spec.split(",").map((s) => s.trim()).filter(Boolean);
  for (const e of extras) if (!/^[A-Za-z][A-Za-z0-9_]*=[A-Za-z0-9_:. -]*$/.test(e)) throw new Error(`Bad candidate field: ${e}`);
  return rewriteCommand(pin, fields, extras);
}

export function assertAllowed(command, { livePins, writePins }) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (command === "INFO") return command;
  let m = /^DATA QUERY USERINFO PIN=(\d+)$/.exec(command);
  if (m && livePins.includes(Number(m[1]))) return command;
  m = /^DATA UPDATE (?:USERINFO PIN=(\d+)|user CardNo=[^\t]*\tPin=(\d+))(?:\t|$)/.exec(command);
  const pin = m ? Number(m[1] ?? m[2]) : NaN;
  if (m && writePins.includes(pin)) return command;
  throw new Error(`Refusing to queue a command outside the plan: ${command.slice(0, 60)}`);
}

export function buildLivePlan({ livePins, reference, writes }) {
  const writePins = writes.map((w) => w.pin);
  if (writePins.includes(reference)) throw new Error(`--write must not include the reference user ${reference}`);
  for (const p of writePins) if (!livePins.includes(p)) throw new Error(`--write ${p} is not in --live`);
  const steps = [{ phase: "info", label: "device counts before", command: "INFO" }];
  for (const pin of livePins) steps.push({ phase: "read", pin, label: `read ${pin}`, command: `DATA QUERY USERINFO PIN=${pin}` });
  for (const w of writes) steps.push({ phase: "write", pin: w.pin, label: `${w.pin} + ${w.spec}`, spec: w.spec });
  for (const pin of livePins) steps.push({ phase: "readback", pin, label: `read ${pin} back`, command: `DATA QUERY USERINFO PIN=${pin}` });
  steps.push({ phase: "info", label: "device counts after", command: "INFO" });
  return { steps: steps.map((s, i) => ({ ...s, id: 9200 + i })), writePins };
}

function parseResults(body) {
  const out = [];
  for (const line of body.split(/\r?\n/)) {
    const q = new URLSearchParams(line.trim());
    if (q.get("ID")) out.push({ id: Number(q.get("ID")), code: q.get("Return") });
  }
  return out;
}

export function diffFields(a, b) {
  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].sort();
  return keys.filter((k) => (a?.[k] ?? "<absent>") !== (b?.[k] ?? "<absent>")).map((k) => ({ field: k, a: a?.[k] ?? "<absent>", b: b?.[k] ?? "<absent>" }));
}

export function createLiveServer({ serial, logFile, livePins, reference, writes, quiet = false, graceMs = 3000, onDone }) {
  const { steps, writePins } = buildLivePlan({ livePins, reference, writes });
  let cursor = 0;
  let inFlight = null;
  let aborted = null;
  let finished = false;
  const results = new Map();
  const before = new Map(); // pin -> fields from the first read
  const after = new Map(); // pin -> fields from the readback
  const log = (e) => fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const abort = (reason) => {
    aborted = reason;
    say(`\nABORT: ${reason}`);
    log({ kind: "abort", reason });
    onDone?.(summary());
  };

  function nextCommand() {
    if (aborted) return null;
    if (inFlight) {
      if (Date.now() - inFlight.sentAt < 90_000) return null;
      results.set(inFlight.step.id, "timeout");
      inFlight = null;
    }
    const step = steps[cursor];
    if (!step) return null;
    let command = step.command;
    try {
      if (step.phase === "write") {
        const fields = before.get(step.pin);
        if (!fields) {
          abort(`User ${step.pin} did not come back from the device on the first read, so it will not be rewritten.`);
          return null;
        }
        command = candidateCommand(step.pin, fields, step.spec);
      }
      assertAllowed(command, { livePins, writePins });
    } catch (e) {
      abort(String(e.message ?? e));
      return null;
    }
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, pin: step.pin ?? null, command });
    return `C:${step.id}:${command}`;
  }

  function summary() {
    return {
      aborted,
      writes: writes.map((w) => ({ ...w, returnCode: results.get(steps.find((s) => s.phase === "write" && s.pin === w.pin)?.id) ?? "not sent" })),
      before: Object.fromEntries(before),
      after: Object.fromEntries(after),
      referenceVsOthers: livePins.filter((p) => p !== reference).map((p) => ({ pin: p, diff: diffFields(before.get(reference), before.get(p)) })),
      changedByWrite: writes.map((w) => ({ pin: w.pin, diff: diffFields(before.get(w.pin), after.get(w.pin)) })),
    };
  }

  function finishIfDone() {
    if (!aborted && !finished && cursor >= steps.length && !inFlight) {
      finished = true;
      log({ kind: "done" });
      onDone?.(summary());
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://live.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    const sn = url.searchParams.get("SN") ?? url.searchParams.get("sn");
    if (sn !== serial) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply;
    if (route === "/iclock/getrequest") {
      const cmd = nextCommand();
      reply = cmd ? `${cmd}\n` : "OK";
    } else if (route === "/iclock/devicecmd") {
      for (const r of parseResults(body)) {
        results.set(r.id, r.code);
        log({ kind: "result", id: r.id, code: r.code });
        say(`     result ${r.id}: Return=${r.code}`);
        if (inFlight?.step.id === r.id) {
          setTimeout(() => {
            if (inFlight?.step.id === r.id) inFlight = null;
            finishIfDone();
          }, graceMs);
        }
      }
      reply = "OK";
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l);
        const pin = Number(f.PIN);
        if (!livePins.includes(pin)) continue;
        const phase = inFlight?.step.phase;
        if (phase === "read") before.set(pin, f);
        else if (phase === "readback") after.set(pin, f);
        else continue;
        log({ kind: "user-line", phase, pin, fields: f });
        say(`     user ${pin}: ${JSON.stringify(f)}`);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
    finishIfDone();
  });

  return { server, steps, summary };
}

function printSummary(s) {
  console.log("\n================ RESULT ================");
  if (s.aborted) console.log(`Aborted: ${s.aborted}`);
  for (const r of s.referenceVsOthers) {
    console.log(`\nWhat the device reports differently for the reference user vs ${r.pin} (before any write):`);
    console.log(r.diff.length ? r.diff.map((d) => `  ${d.field}: reference=${d.a}  ${r.pin}=${d.b}`).join("\n") : "  nothing, the two replies carry identical fields");
  }
  for (const w of s.writes) console.log(`\nWrite to ${w.pin} (${w.spec}): Return=${w.returnCode}`);
  for (const c of s.changedByWrite) {
    console.log(`\nFields on ${c.pin} that changed after the write:`);
    console.log(c.diff.length ? c.diff.map((d) => `  ${d.field}: ${d.a} -> ${d.b}`).join("\n") : "  none (device ignored the extra fields)");
  }
  console.log("\nNow look at the written users on the device and say whether the expiration setting changed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, log: null, live: [], reference: null, writes: [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else if (a === "--live") o.live = argv[++i].split(",").map(Number);
    else if (a === "--reference") o.reference = Number(argv[++i]);
    else if (a === "--write") {
      const [pin, ...spec] = argv[++i].split(":");
      o.writes.push({ pin: Number(pin), spec: spec.join(":") });
    } else throw new Error(`Unknown option: ${a}`);
  }
  if (!o.live.length || !o.reference || o.live.some((n) => !Number.isInteger(n))) throw new Error("--live and --reference are required");
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-expiry-live-${Date.now()}.jsonl`);
  const { server, steps } = createLiveServer({
    serial: o.serial,
    logFile,
    livePins: o.live,
    reference: o.reference,
    writes: o.writes,
    onDone: (s) => {
      printSummary(s);
      console.log(`\nLog file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Live expiry test, serial ${o.serial}, ${steps.length} steps. Log: ${logFile}`);
    for (const i of Object.values(os.networkInterfaces()).flat()) if (i && i.family === "IPv4" && !i.internal) console.log(`  device Cloud Server: ${i.address}  port ${o.port}`);
    console.log("Waiting for the device to check in...\n");
  });
  server.on("error", (e) => {
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  });
}
