// eSSL expiration-mode test: do the SQL-table columns DeviceExpiryStartDate and
// DeviceExpiryEndDate, sent as extra fields on DATA UPDATE USERINFO, switch a new
// user to "Expired Date"? (SMART-ACCESS.md, "Still open"; follows
// device-expiry-field-test.mjs, device-expiry-date-variants.mjs and
// device-userext-expiry-test.mjs, none of which used these names.)
//
// One throwaway user (default PIN 9960). The standard StartDatetime/EndDatetime are
// sent as 0 on purpose, so if the device shows any dates or the "Expired Date" mode
// afterwards, they can only have come from the two new fields.
//
// Same safety as the other tools: one serial, only INFO, read-only
// `DATA QUERY USERINFO PIN=<pin>` and `DATA UPDATE USERINFO PIN=<pin>`, never a
// delete, refuses to write if the PIN already exists, biometric lines dropped.
//
//   node scripts/device-deviceexpiry-field-test.mjs [--pin 9960] [--start "2026-10-24 00:00:00"]
//        [--end "2026-10-25 00:00:00"] [--port 8082] [--serial NYU7252101091]
//
// Dates must be `YYYY-MM-DD HH:MM:SS`; the device misreads `YYYYMMDD` (stores 20260100).

import http from "node:http";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { handleProbeRequest } from "./device-push-probe.mjs";
import { DEFAULT_SERIAL, safeLines, parseUserLine } from "./device-expiry-field-test.mjs";

const TAB = "\t";
const DATE_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export function writeCommand({ pin, start, end }) {
  if (!DATE_RE.test(start) || !DATE_RE.test(end)) throw new Error("Dates must be YYYY-MM-DD HH:MM:SS");
  return [
    `DATA UPDATE USERINFO PIN=${pin}`, `Name=MFD DE${pin}`, "Pri=0", "Passwd=", "Card=", "Grp=1",
    "TZ=0000000100000000", "Verify=0", "ViceCard=", "StartDatetime=0", "EndDatetime=0",
    "DeviceExpiryRule=1", `DeviceExpiryStartDate=${start}`, `DeviceExpiryEndDate=${end}`,
  ].join(TAB);
}

export function assertAllowed(cmd, pin) {
  let m;
  if (cmd === "INFO") return cmd;
  if ((m = /^DATA QUERY USERINFO PIN=(\d+)$/.exec(cmd)) && Number(m[1]) === pin) return cmd;
  if ((m = /^DATA UPDATE USERINFO PIN=(\d+)\t/.exec(cmd)) && Number(m[1]) === pin && !/[\r\n]/.test(cmd)) return cmd;
  throw new Error(`Refusing to queue: ${cmd.slice(0, 60)}`);
}

export function buildSteps(o) {
  const s = [
    { phase: "info", label: "device counts before", command: "INFO" },
    { phase: "preflight", label: `does ${o.pin} exist?`, command: `DATA QUERY USERINFO PIN=${o.pin}` },
    { phase: "write", label: `create ${o.pin} with DeviceExpiryStartDate/EndDate`, command: writeCommand(o) },
    { phase: "readback", label: `read ${o.pin} back`, command: `DATA QUERY USERINFO PIN=${o.pin}` },
    { phase: "info", label: "device counts after", command: "INFO" },
  ];
  return s.map((x, i) => ({ ...x, id: 9500 + i, command: assertAllowed(x.command, o.pin) }));
}

function main() {
  const argv = process.argv.slice(2);
  const o = { pin: 9960, start: "2026-10-24 00:00:00", end: "2026-10-25 00:00:00", port: 8082, serial: DEFAULT_SERIAL };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--pin") o.pin = Number(argv[++i]);
    else if (a === "--start") o.start = argv[++i];
    else if (a === "--end") o.end = argv[++i];
    else if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(o.pin) || o.pin < 1) throw new Error("--pin must be a positive integer");
  const steps = buildSteps(o);
  let cursor = 0, inFlight = null, aborted = null, finished = false;
  let exists = false, readback = null;
  const finish = () => {
    if (finished) return;
    finished = true;
    console.log("\n================ RESULT ================");
    if (aborted) console.log(`Aborted: ${aborted}`);
    console.log(`User ${o.pin}`);
    console.log(`  sent: DeviceExpiryRule=1  DeviceExpiryStartDate=${o.start}  DeviceExpiryEndDate=${o.end}  (StartDatetime/EndDatetime sent as 0)`);
    console.log(`  device reports: ${readback ? JSON.stringify(readback) : "(nothing, or user not created)"}`);
    console.log(`\nNow open user ${o.pin} on the device and read its User Expiration Rule and dates.`);
    console.log(`'Expired Date' with ${o.end.slice(0, 10)} => the new fields WORK. 'None' => ignored.`);
    console.log(`Then delete ${o.pin} ON THE DEVICE.`);
    setTimeout(() => process.exit(0), 500);
  };
  const next = () => {
    if (aborted) return null;
    if (inFlight && Date.now() - inFlight.at < 90_000) return null;
    inFlight = null;
    const step = steps[cursor];
    if (!step) return null;
    if (step.phase === "write" && exists) {
      aborted = `PIN ${o.pin} already exists on the device. Delete it there first or pass another --pin.`;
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
    if ((url.searchParams.get("SN") ?? url.searchParams.get("sn")) !== o.serial) return res.writeHead(404).end("Not Found");
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "");
    let reply = "OK";
    if (route === "/iclock/getrequest") reply = next() ?? "OK";
    else if (route === "/iclock/devicecmd") {
      const q = new URLSearchParams(body.trim().split(/\r?\n/)[0] ?? "");
      const id = Number(q.get("ID"));
      console.log(`     result ${id}: Return=${q.get("Return")}`);
      if (inFlight?.step.id === id) setTimeout(() => { if (inFlight?.step.id === id) inFlight = null; if (cursor >= steps.length && !inFlight) finish(); }, 3000);
    } else if (route === "/iclock/cdata" && req.method === "POST") {
      const lines = safeLines(body);
      for (const l of lines) {
        if (!/^\s*USER\s/i.test(l)) continue;
        const f = parseUserLine(l);
        if (Number(f.PIN) !== o.pin) continue;
        if (inFlight?.step.phase === "preflight") exists = true;
        if (inFlight?.step.phase === "readback") readback = f;
        console.log(`     user ${o.pin}: ${JSON.stringify(f)}`);
      }
      reply = `OK: ${lines.length}`;
    } else {
      reply = handleProbeRequest({ method: req.method ?? "GET", pathname: url.pathname, query: url.searchParams, body }).reply;
    }
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });
  server.listen(o.port, "0.0.0.0", () => console.log(`DeviceExpiry test, serial ${o.serial}, PIN ${o.pin}, ${steps.length} steps, port ${o.port}. Waiting for the device...\n`));
  server.on("error", (e) => { console.error(`Could not start: ${e.message}`); process.exit(1); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
