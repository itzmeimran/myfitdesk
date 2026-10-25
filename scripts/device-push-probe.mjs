// eSSL / ZKTeco "push" (ADMS / Cloud Server) probe.
//
// A throwaway HTTP server that records exactly what an eSSL AiFace device
// sends when its Cloud Server Setting points here, so the real receiver can
// be built from observed traffic rather than third-party descriptions. The
// Standalone SDK (zkemkeeper) documents none of this protocol.
//
// It runs on a laptop on the same network as the device (or behind a
// tunnel), not inside the Next app, because a device can't reach the app yet:
// dev.myfitdesk.app sits behind Vercel deployment protection (no way for a
// device to send the bypass header), plain HTTP there is redirected to HTTPS,
// and production is not deployed to from here.
//
//   node scripts/device-push-probe.mjs [--port 8081] [--host 0.0.0.0]
//        [--log <file>] [--serial SN1,SN2] [--history]
//
// What it does NOT do, on purpose:
//   - It never queues a command: /iclock/getrequest always answers "OK", so
//     nothing on the device is changed, added or deleted.
//   - It never stores biometric data: bodies of face/fingerprint/photo
//     uploads are dropped and only their size is recorded.
//   - It doesn't log request headers wholesale, only a short allowlist.
//
// The handshake reply below follows how open-source ADMS servers describe the
// protocol. It is UNVERIFIED against eSSL firmware; confirming it is the point
// of running this.

import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_STORED_BODY_CHARS = 8000;
const KEPT_HEADERS = ["host", "user-agent", "content-type", "content-length", "content-encoding", "connection"];

// Tables whose payloads can carry face images, fingerprint/palm templates or
// photos. Recorded by size only (SMART-ACCESS.md: never store raw biometrics).
const BIOMETRIC_TABLES = new Set([
  "BIODATA", "BIOPHOTO", "FACE", "FINGERTMP", "FP", "FVEIN", "PALM",
  "USERPIC", "ATTPHOTO", "BIOPHOTOLOG",
]);
const BIOMETRIC_PATHS = new Set(["/iclock/fdata"]);

const ist = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

const DEFAULT_TRANS_FLAG = "TransData AttLog OpLog";

function handshakeReply(serial, { history, transFlag = DEFAULT_TRANS_FLAG }) {
  // Stamp=0 asks for everything the device holds; a high stamp asks only for
  // records newer than that (as described by third-party servers, unverified).
  const stamp = history ? "0" : "9999";
  // TransFlag limited to attendance and operation logs so the device isn't
  // invited to upload face/fingerprint data or photos.
  return [
    `GET OPTION FROM: ${serial}`,
    `ATTLOGStamp=${stamp}`,
    `OPERLOGStamp=${stamp}`,
    "ATTPHOTOStamp=9999",
    "ErrorDelay=30",
    "Delay=10",
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    `TransFlag=${transFlag}`,
    "Realtime=1",
    "Encrypt=None",
    // No TimeZone/clock options: the probe must never change device settings.
    "",
  ].join("\n");
}

function countRecords(body) {
  return body.split(/\r?\n/).filter((line) => line.trim() !== "").length;
}

/** Decide the reply and what to record for one request. Pure, for tests. */
export function handleProbeRequest({ method, pathname, query, body, history = false, transFlag }) {
  const serial = query.get("SN") ?? query.get("sn") ?? null;
  const table = (query.get("table") ?? "").toUpperCase() || null;
  // eSSL firmware (seen on ZAM70 / iClock Proxy 1.09) calls the same endpoints
  // with an ".aspx" suffix: /iclock/cdata.aspx, /iclock/getrequest.aspx.
  const route = pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "") || "/";

  const biometric = BIOMETRIC_PATHS.has(route) || (table !== null && BIOMETRIC_TABLES.has(table));
  const stored = biometric
    ? null
    : body.length > MAX_STORED_BODY_CHARS
      ? body.slice(0, MAX_STORED_BODY_CHARS)
      : body;

  let kind = "unknown";
  let reply = "OK";
  if (route === "/iclock/cdata" && method === "GET") {
    kind = "handshake";
    reply = handshakeReply(serial ?? "", { history, transFlag });
  } else if (route === "/iclock/cdata" && method === "POST") {
    kind = table ? `upload:${table}` : "upload";
    reply = `OK: ${countRecords(body)}`;
  } else if (route === "/iclock/getrequest") {
    kind = "command-poll"; // never hand the device a command
  } else if (route === "/iclock/devicecmd") {
    kind = "command-result";
  } else if (route === "/iclock/ping") {
    kind = "ping";
  } else if (route === "/iclock/fdata") {
    kind = "biometric-upload";
  } else if (route.startsWith("/iclock/")) {
    kind = `iclock:${route.slice("/iclock/".length)}`;
  }

  return {
    status: 200,
    reply,
    record: {
      kind,
      serial,
      table,
      bodyBytes: Buffer.byteLength(body),
      body: stored,
      bodyTruncated: stored !== null && stored.length < body.length,
      bodyDropped: biometric && body.length > 0 ? "biometric" : null,
      records: method === "POST" && !biometric ? countRecords(body) : null,
    },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("body too large"), { tooLarge: true }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// `tls` ({ key, cert }) makes it an HTTPS server. AC Push mode talks TLS even to a bare IP:port
// (observed 2026-10-24), so a plain-HTTP probe only ever answers it "400 Bad Request".
export function createProbeServer({ logFile, serials = null, history = false, quiet = false, transFlag, tls = null }) {
  const counts = new Map();
  const write = (entry) => {
    fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);
    counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
    if (!quiet) {
      const who = entry.serial ? ` SN=${entry.serial}` : "";
      const extra = entry.records !== null && entry.records !== undefined ? ` records=${entry.records}` : "";
      console.log(`${entry.atIst}  ${entry.method} ${entry.path}${who}  [${entry.kind}]${extra}`);
    }
  };

  const handle = async (req, res) => {
    const now = new Date();
    const url = new URL(req.url ?? "/", "http://probe.local");
    const base = {
      atUtc: now.toISOString(),
      atIst: `${ist.format(now)} IST`,
      remote: req.socket.remoteAddress ?? null,
      method: req.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(
        KEPT_HEADERS.filter((h) => req.headers[h] !== undefined).map((h) => [h, req.headers[h]]),
      ),
    };

    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      write({ ...base, kind: "rejected", reason: err.tooLarge ? "body over 1MB" : String(err), serial: null });
      res.writeHead(err.tooLarge ? 413 : 400, { "Content-Type": "text/plain" }).end("ERROR");
      return;
    }

    const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn");
    if (serials && serial && !serials.has(serial)) {
      write({ ...base, kind: "ignored-serial", serial, bodyBytes: Buffer.byteLength(body) });
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }

    const { status, reply, record } = handleProbeRequest({
      method: base.method,
      pathname: url.pathname,
      query: url.searchParams,
      body,
      history,
      transFlag,
    });
    write({ ...base, ...record, reply });
    res.writeHead(status, { "Content-Type": "text/plain" }).end(reply);
  };
  const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  if (tls) {
    // A device that refuses the certificate shows up here as a TLS error, not a request.
    server.on("tlsClientError", (err, sock) => {
      const e = { atUtc: new Date().toISOString(), kind: "tls-error", remote: sock.remoteAddress ?? null, reason: err.code ?? String(err) };
      fs.appendFileSync(logFile, `${JSON.stringify(e)}\n`);
      if (!quiet) console.log(`${e.atUtc}  TLS error from ${e.remote}: ${e.reason}`);
    });
  }

  return { server, counts };
}

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

function parseArgs(argv) {
  const opts = { port: 8081, host: "0.0.0.0", log: null, serials: null, history: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--host") opts.host = argv[++i];
    else if (a === "--log") opts.log = argv[++i];
    else if (a === "--serial") opts.serials = new Set(argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--history") opts.history = true;
    else if (a === "--trans-flag") opts.transFlag = argv[++i];
    else if (a === "--tls-cert") opts.tlsCert = argv[++i];
    else if (a === "--tls-key") opts.tlsKey = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error("--port must be 1-65535");
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const logFile = opts.log ?? path.join(os.tmpdir(), `essl-push-probe-${Date.now()}.jsonl`);
  if (Boolean(opts.tlsCert) !== Boolean(opts.tlsKey)) throw new Error("--tls-cert and --tls-key go together");
  const tls = opts.tlsCert ? { cert: fs.readFileSync(opts.tlsCert), key: fs.readFileSync(opts.tlsKey), minVersion: "TLSv1" } : null;
  const { server, counts } = createProbeServer({ logFile, serials: opts.serials, history: opts.history, transFlag: opts.transFlag, tls });

  server.listen(opts.port, opts.host, () => {
    console.log("eSSL push probe listening.");
    console.log(`  Log file: ${logFile}`);
    console.log("  On the device: Menu > COMM. > Cloud Server Setting");
    for (const ip of lanAddresses()) console.log(`    Server address ${ip}   Port ${opts.port}   (HTTPS/domain name off)`);
    if (opts.serials) console.log(`  Only accepting serials: ${[...opts.serials].join(", ")}`);
    console.log("  Then punch a face on the device. Ctrl+C to stop.\n");
  });
  server.on("error", (err) => {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  });
  process.on("SIGINT", () => {
    console.log("\nStopped. Requests seen:", Object.fromEntries(counts));
    console.log(`Log file: ${logFile}`);
    server.close(() => process.exit(0));
  });
}
