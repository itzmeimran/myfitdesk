// eSSL expiration-mode test, last batch: does the SHAPE of the start/end dates sent
// at creation make the device switch a user to "Expired Date"? (SMART-ACCESS.md,
// "Still open"; follows device-expiry-field-test.mjs, whose 9990 control already
// showed that plain midnight dates do not.)
//
// Three throwaway users, nothing else changed:
//   9980  start 2026-10-22 08:30:45, end 2026-10-23 17:45:10   (times, not midnight)
//   9981  start == end == 2026-10-22 00:00:00                 (what the device UI stores)
//   9982  start 0, end 2026-10-24 00:00:00                    (end date only)
//
// Same safety as the other tools: one serial, only INFO, read-only
// `DATA QUERY USERINFO` and `DATA UPDATE USERINFO` for 9980-9982, never a delete,
// refuses to write if any of those PINs already exist, biometric lines dropped.
//
//   node scripts/device-expiry-date-variants.mjs [--port 8082] [--serial NYU7252101091]

import http from "node:http";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";
export const VARIANTS = [
  { pin: 9980, label: "times, not midnight", start: "2026-10-22 08:30:45", end: "2026-10-23 17:45:10" },
  { pin: 9981, label: "start == end (same day)", start: "2026-10-22 00:00:00", end: "2026-10-22 00:00:00" },
  { pin: 9982, label: "end date only (start 0)", start: "0", end: "2026-10-24 00:00:00" },
];
const PINS = VARIANTS.map((v) => v.pin);

export function writeCommand(v) {
  return [
    `DATA UPDATE USERINFO PIN=${v.pin}`, `Name=MFD V${v.pin - 9979}`, "Pri=0", "Passwd=", "Card=", "Grp=1",
    "TZ=0000000100000000", "Verify=0", "ViceCard=", `StartDatetime=${v.start}`, `EndDatetime=${v.end}`,
  ].join(TAB);
}

export function assertAllowed(cmd) {
  let m;
  if (cmd === "INFO") return cmd;
  if ((m = /^DATA QUERY USERINFO PIN=(\d+)$/.exec(cmd)) && PINS.includes(Number(m[1]))) return cmd;
  if ((m = /^DATA UPDATE USERINFO PIN=(\d+)\t/.exec(cmd)) && PINS.includes(Number(m[1])) && !/[\r\n]/.test(cmd)) return cmd;
  throw new Error(`Refusing to queue: ${cmd.slice(0, 60)}`);
}

export function buildSteps() {
  const s = [{ phase: "info", label: "device counts before", command: "INFO" }];
  for (const p of PINS) s.push({ phase: "preflight", pin: p, label: `does ${p} exist?`, command: `DATA QUERY USERINFO PIN=${p}` });
  for (const v of VARIANTS) s.push({ phase: "write", pin: v.pin, label: `${v.pin}: ${v.label}`, command: writeCommand(v) });
  for (const p of PINS) s.push({ phase: "readback", pin: p, label: `read ${p} back`, command: `DATA QUERY USERINFO PIN=${p}` });
  s.push({ phase: "info", label: "device counts after", command: "INFO" });
  return s.map((x, i) => ({ ...x, id: 9400 + i, command: assertAllowed(x.command) }));
}

function main() {
  const argv = process.argv.slice(2);
  let port = 8082, serial = DEFAULT_SERIAL;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port") port = Number(argv[++i]);
    else if (argv[i] === "--serial") serial = argv[++i];
    else throw new Error(`Unknown option: ${argv[i]}`);
  }
  const steps = buildSteps();
  let cursor = 0, inFlight = null, aborted = null, finished = false;
  const existing = new Set(), readback = new Map(), codes = new Map();
  const finish = () => {
    if (finished) return;
    finished = true;
    console.log("\n================ RESULT ================");
    if (aborted) console.log(`Aborted: ${aborted}`);
    for (const v of VARIANTS) {
      console.log(`\nUser ${v.pin}  (${v.label})`);
      console.log(`  sent: start=${v.start}  end=${v.end}`);
      console.log(`  device reports: ${readback.has(v.pin) ? JSON.stringify(readback.get(v.pin)) : "(nothing, or user not created)"}`);
    }
    console.log("\nNow open users 9980, 9981 and 9982 on the device and read each one's User Expiration Rule.");
    console.log("Say which show 2 (Expired Date). Then delete 9980-9982 ON THE DEVICE.");
    setTimeout(() => process.exit(0), 500);
  };
  const next = () => {
    if (aborted) return null;
    if (inFlight && Date.now() - inFlight.at < 90_000) return null;
    inFlight = null;
    const step = steps[cursor];
    if (!step) return null;
    if (step.phase === "write" && existing.size) {
      aborted = `PIN(s) ${[...existing].join(", ")} already exist on the device. Delete them there first.`;
      console.log(`\nABORT: ${aborted}`);
      finish();
      return null;
    }
    cursor += 1;
    inFlight = { step, at: Date.now() };
    console.log(`  -> [${step.phase}] ${step.label}`);
    return `C:${step.id}:${step.command}\n`;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://v.local");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    if ((url.searchParams.get("SN") ?? url.searchParams.get("sn")) !== serial) return res.writeHead(404).end("Not Found");
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply = "OK";
    if (route === "/iclock/getrequest") reply = next() ?? "OK";
    else if (route === "/iclock/devicecmd") {
      const q = new URLSearchParams(body.trim().split(/\r?\n/)[0] ?? "");
      const id = Number(q.get("ID"));
      codes.set(id, q.get("Return"));
      console.log(`     result ${id}: Return=${q.get("Return")}`);
      if (inFlight?.step.id === id) setTimeout(() => { if (inFlight?.step.id === id) inFlight = null; if (cursor >= steps.length && !inFlight) finish(); }, 3000);
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l), pin = Number(f.PIN);
        if (!PINS.includes(pin)) continue;
        if (inFlight?.step.phase === "preflight") existing.add(pin);
        if (inFlight?.step.phase === "readback") readback.set(pin, f);
        console.log(`     user ${pin}: ${JSON.stringify(f)}`);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });
  server.listen(port, "0.0.0.0", () => console.log(`Date-variant test, serial ${serial}, ${steps.length} steps, port ${port}. Waiting for the device...\n`));
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}

import { pathToFileURL } from "node:url";
import path from "node:path";
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
