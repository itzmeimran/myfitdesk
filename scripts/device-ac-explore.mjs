// Explores the eSSL device in AC Push mode (SMART-ACCESS.md, "AC Push mode observed", 2026-10-24).
//
// AC mode talks HTTPS and adds a registration step, so this is a TLS server that answers
//   POST /iclock/registry   -> RegistryCode=...
//   GET  /iclock/push       -> the session options block
//   GET  /iclock/getrequest -> the next queued command, or OK
//   POST /iclock/devicecmd  -> command results (printed)
//   POST /iclock/cdata      -> uploaded tables (summarised; biometric lines dropped; names masked)
// and queues ONLY commands from the allowlist below, in the order given.
//
//   node scripts/device-ac-explore.mjs --tls-cert c.pem --tls-key k.pem \
//        --cmd "INFO" \
//        --cmd "DATA QUERY tablename=user,fielddesc=*,filter=Pin=139" \
//        [--port 8082] [--serial NYU...] [--log f] [--max-seconds 240]
//
// Allowlist (anything else is refused before the server starts):
//   INFO
//   DATA QUERY tablename=<name>,fielddesc=*,filter=<...>          read-only
//   DATA UPDATE|DELETE user|userauthorize ... Pin=99xx             test PINs 9900-9999 only
// Biometric uploads are never stored: only table name and line counts are kept.

import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines } from "./device-expiry-field-test.mjs";

const READ = /^DATA QUERY tablename=[A-Za-z0-9_]+,fielddesc=\*,filter=[A-Za-z0-9=_,.*\- ]*$/;
const WRITE = /^DATA (?:UPDATE|DELETE) (?:user|userauthorize)[\t ][^\r\n]*?\bPin=(99\d\d)(?:[\t ]|$)/;

// Enrolment and credential delete, test PINs only. ENROLL_* uses upper-case `PIN=`, DATA DELETE `Pin=`.
const ENROLL = /^ENROLL_(?:BIO|FP) [^\r\n]*?\bPIN=(99\d\d)(?:[\t ]|$)/;
const DELETE_CRED = /^DATA DELETE (?:biodata|templatev10|biophoto) [^\r\n]*?\bPin=(99\d\d)(?:[\t ]|$)/i;

export function assertAcCommand(command) {
  if (/[\r\n]/.test(command)) throw new Error("newline in command");
  if (command === "INFO" || READ.test(command) || WRITE.test(command) || ENROLL.test(command) || DELETE_CRED.test(command)) return command;
  throw new Error(`Refusing a command outside the allowlist: ${command.slice(0, 80)}`);
}

const maskName = (line) => line.replace(/(Name=)(\S)[^\t,]*/i, "$1$2***");

export function createAcServer({ serial, commands, logFile, tls, quiet = false, graceMs = 3000, onDone }) {
  commands.forEach(assertAcCommand);
  const steps = commands.map((c, i) => ({ id: 9800 + i, command: c }));
  const registryCode = crypto.randomBytes(8).toString("hex");
  let cursor = 0, inFlight = null, finished = false;
  const results = new Map();
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const done = (why) => { if (finished) return; finished = true; log({ kind: "done", why }); onDone?.({ why, results: steps.map((s) => ({ ...s, code: results.get(s.id) ?? "no result" })) }); };

  function nextCommand() {
    if (finished) return null;
    if (inFlight) {
      // An enrolment only answers when the person finishes at the device, so wait much longer.
      const wait = inFlight.step.command.startsWith("ENROLL_") ? 240_000 : 90_000;
      if (Date.now() - inFlight.sentAt < wait) return null;
      say(`No answer to ${inFlight.step.command.slice(0, 60)}`);
      done("no answer");
      return null;
    }
    const step = steps[cursor];
    if (!step) return null;
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> ${step.command.replace(/\t/g, " | ")}`);
    log({ kind: "sent", id: step.id, command: step.command });
    return `C:${step.id}:${step.command}`;
  }

  const handle = async (req, res) => {
    const url = new URL(req.url ?? "/", "https://ac.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    if ((url.searchParams.get("SN") ?? url.searchParams.get("sn")) !== serial) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply = "OK";
    if (route === "/iclock/registry") {
      reply = `RegistryCode=${registryCode}`;
      log({ kind: "registry", bytes: body.length });
      say("  registry received, replied with a RegistryCode");
    } else if (route === "/iclock/push") {
      reply = ["ServerVersion=3.1.2", "ServerName=ADMS", "PushVersion=3.1.2", "ErrorDelay=30", "RequestDelay=3", "TransTimes=00:00;14:05", "TransInterval=1", "TransTables=User Transaction", "Realtime=1", "SessionID=" + registryCode, "TimeoutSec=10"].join("\n") + "\n";
      log({ kind: "push", query: Object.fromEntries(url.searchParams) });
      say("  /iclock/push options requested, replied");
    } else if (route === "/iclock/getrequest") {
      const cmd = nextCommand();
      log({ kind: "getrequest", query: Object.fromEntries(url.searchParams) });
      reply = cmd ? `${cmd}\n` : "OK";
    } else if (route === "/iclock/devicecmd") {
      for (const line of body.split(/\r?\n/)) {
        const q = new URLSearchParams(line.trim());
        const id = Number(q.get("ID"));
        if (!id) continue;
        const code = q.get("Return");
        results.set(id, code);
        log({ kind: "result", id, code, line: line.trim().slice(0, 200) });
        say(`     result ${id}: Return=${code}`);
        if (inFlight?.step.id === id) {
          setTimeout(() => {
            if (inFlight?.step.id !== id) return;
            inFlight = null;
            if (cursor >= steps.length) done("all commands answered");
          }, graceMs);
        }
      }
    } else if (route === "/iclock/querydata" && req.method === "POST") {
      // AC mode answers `DATA QUERY tablename=...` here, not through cdata.
      const q = Object.fromEntries(url.searchParams);
      const lines = safeLines(body);
      log({ kind: "querydata", query: q, bytes: body.length, lines: lines.length, sample: lines.slice(0, 4).map((l) => maskName(l).slice(0, 900)) });
      say(`     querydata ${JSON.stringify(q)}: ${lines.length} line(s)`);
      for (const l of lines.slice(0, 3)) say(`       ${maskName(l).slice(0, 500)}`);
      reply = "OK";
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const table = url.searchParams.get("table") ?? "(none)";
      const lines = safeLines(body);
      log({ kind: "upload", table, lines: lines.length, sample: lines.slice(0, 3).map((l) => maskName(l).slice(0, 700)) });
      say(`     upload table=${table}: ${lines.length} line(s)`);
      for (const l of lines.slice(0, 3)) say(`       ${maskName(l).slice(0, 400)}`);
      reply = `OK: ${lines.length}`;
    } else {
      const r = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body });
      reply = r.reply;
      log({ kind: "other", method: req.method, path: url.pathname, reply: reply.slice(0, 200) });
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  };

  const server = https.createServer({ ...tls, minVersion: "TLSv1" }, handle);
  server.on("tlsClientError", (err) => log({ kind: "tls-error", reason: err.code ?? String(err) }));
  return { server, finish: done };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, commands: [], log: null, cert: null, key: null, maxSeconds: 240 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--cmd") o.commands.push(argv[++i].replaceAll("\\t", "\t"));
    else if (a === "--tls-cert") o.cert = argv[++i];
    else if (a === "--tls-key") o.key = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else if (a === "--max-seconds") o.maxSeconds = Number(argv[++i]);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!o.cert || !o.key) throw new Error("--tls-cert and --tls-key are required");
  if (!o.commands.length) throw new Error("At least one --cmd is required");
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-ac-explore-${Date.now()}.jsonl`);
  const { server, finish } = createAcServer({
    serial: o.serial, commands: o.commands, logFile, tls: { cert: fs.readFileSync(o.cert), key: fs.readFileSync(o.key) },
    onDone: (s) => {
      console.log(`\n================ RESULT (${s.why}) ================`);
      for (const r of s.results) console.log(`${r.code}\t${r.command.replace(/\t/g, " | ").slice(0, 160)}`);
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => console.log(`AC explore (HTTPS) on ${o.port}, ${o.commands.length} command(s), up to ${o.maxSeconds}s.\n`));
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
  setTimeout(() => finish("time limit"), o.maxSeconds * 1000);
}
