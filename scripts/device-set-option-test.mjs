// Sends ONE device-wide `SET OPTION(S) Name=value` command to the eSSL device, then reads one
// user back (SMART-ACCESS.md, expiry tests, 2026-10-24).
//
//   node scripts/device-set-option-test.mjs --command "SET OPTIONS UserTimeType=1" --read 139 \
//        [--port 8082] [--log f]
//
// Safety: one serial; the only commands queued are INFO, the one `SET OPTION(S) Name=value`
// matching the strict pattern below (letters in the name, digits in the value), and
// `DATA QUERY USERINFO PIN=<pin>`. Nothing else, and no user is written.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const SET_OPTION = /^SET OPTIONS? [A-Za-z][A-Za-z0-9_]*=\d{1,6}$/;

export function assertSetOption(command) {
  if (!SET_OPTION.test(command)) throw new Error(`Refusing a command outside the plan: ${command.slice(0, 60)}`);
  return command;
}

export function createSetOptionServer({ serial, command, readPin, logFile, quiet = false, graceMs = 3000, onDone }) {
  assertSetOption(command);
  if (!Number.isInteger(readPin)) throw new Error("--read must be a PIN");
  const steps = [
    { phase: "info", command: "INFO", label: "device counts" },
    { phase: "read", command: `DATA QUERY USERINFO PIN=${readPin}`, label: `read ${readPin} before` },
    { phase: "set", command, label: command },
    { phase: "readback", command: `DATA QUERY USERINFO PIN=${readPin}`, label: `read ${readPin} after` },
  ];
  steps.forEach((s, i) => (s.id = 9700 + i));
  let cursor = 0, inFlight = null, finished = false, aborted = null;
  const result = { code: null, before: null, after: null };
  const log = (e) => logFile && fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`);
  const say = (m) => !quiet && console.log(m);
  const done = () => { finished = true; log({ kind: "done" }); onDone?.({ ...result, aborted }); };

  function nextCommand() {
    if (finished || aborted) return null;
    if (inFlight) {
      if (Date.now() - inFlight.sentAt < 90_000) return null;
      aborted = `No answer to "${inFlight.step.label}".`;
      say(`\nABORT: ${aborted}`);
      done();
      return null;
    }
    const step = steps[cursor];
    if (!step) return null;
    cursor += 1;
    inFlight = { step, sentAt: Date.now() };
    say(`  -> [${step.phase}] ${step.label}`);
    log({ kind: "sent", id: step.id, phase: step.phase, command: step.command });
    return `C:${step.id}:${step.command}`;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://setoption.local");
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
        if (step?.phase === "set") result.code = code;
        if (inFlight?.step.id === id) {
          setTimeout(() => {
            if (inFlight?.step.id !== id) return;
            inFlight = null;
            if (cursor >= steps.length && !finished) done();
          }, graceMs);
        }
      }
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l);
        if (Number(f.PIN) !== readPin) continue;
        if (inFlight?.step.phase === "read") result.before = f;
        else if (inFlight?.step.phase === "readback") result.after = f;
        else continue;
        say(`     user ${readPin}: ${JSON.stringify(f)}`);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });
  return { server, steps };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8082, serial: DEFAULT_SERIAL, command: null, read: null, log: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--command") o.command = argv[++i];
    else if (a === "--read") o.read = Number(argv[++i]);
    else if (a === "--log") o.log = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!o.command) throw new Error("--command is required");
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-set-option-${Date.now()}.jsonl`);
  const { server, steps } = createSetOptionServer({
    serial: o.serial, command: o.command, readPin: o.read, logFile,
    onDone: (r) => {
      console.log("\n================ RESULT ================");
      if (r.aborted) console.log(`Aborted: ${r.aborted}`);
      console.log(`${o.command}: Return=${r.code ?? "not sent"}`);
      if (r.before && r.after) {
        const keys = new Set([...Object.keys(r.before), ...Object.keys(r.after)]);
        const diff = [...keys].filter((k) => r.before[k] !== r.after[k]);
        console.log(diff.length ? diff.map((k) => `  ${k}: ${r.before[k]} -> ${r.after[k]}`).join("\n") : `  user ${o.read} unchanged`);
      }
      console.log(`Log file: ${logFile}`);
      setTimeout(() => process.exit(0), 500);
    },
  });
  server.listen(o.port, "0.0.0.0", () => {
    console.log(`Set-option test, ${steps.length} steps. Device Cloud Server: 192.168.29.53, port ${o.port}.\n`);
  });
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}
