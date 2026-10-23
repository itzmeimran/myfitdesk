// Listen while a face is added on the eSSL device, and report every field the device pushes.
//
// Question this answers: when a face is enrolled (on the device, or from MyFitDesk), what does
// the device send, on which path, with which table, and under which field names? In particular:
// is there a face photo, which field holds it, and how big is it?
//
// It is passive. It answers the handshake and polls like a normal server so the device stays
// connected, and it NEVER queues a command, so nothing on the device is added, changed or deleted.
//
// Privacy (the "never store raw biometrics" rule): templates, photos and any value longer than 40
// characters are replaced by a description ("JPEG image, 31204 bytes, 480x640") before anything is
// printed or logged. Raw request bodies are never printed or written anywhere. Nothing is saved to
// disk except the redacted JSON lines in the log file.
//
//   node scripts/device-face-listen.mjs [--port 8083] [--serial NYU7252101091] [--log <file>]
//        [--trans-flag "<TransFlag value>"] [--minimal]
//
// Point the device at this laptop first: Menu > COMM. > Cloud Server Setting > Server address
// <this laptop's LAN address, printed below>, Port 8083, HTTPS off. Put it back to push.myfitdesk.app
// afterwards. While it points here, MyFitDesk does not see punches or enrollment results.
//
// By default the handshake asks the device to also push user, enrollment and photo events
// (TransFlag below), because the standard flag does not invite them. `--minimal` uses the same flag
// MyFitDesk's own receiver sends, to see what arrives without being asked.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const TAB = "\t";
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const SHOW_MAX = 40;
const TEMPLATE_KEYS = /^(tmp|tmpdata|template|facetmp|biodata|fvein)$/i;
const HIDDEN_KEYS = /^(card|passwd|password|pwd)$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const DEFAULT_TRANS_FLAG = "TransData AttLog OpLog AttPhoto EnrollUser ChgUser EnrollFP ChgFP FACE UserPic BioPhoto";
export const MINIMAL_TRANS_FLAG = "TransData AttLog OpLog";

const ist = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

/** Width and height of a JPEG, read from its first start-of-frame marker; null when not found. */
export function jpegSize(bytes) {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

/** What a raw run of bytes is, without keeping it. */
export function describeBytes(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return `JPEG image, ${bytes.length} bytes${size ? `, ${size.width}x${size.height}` : ""}`;
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("hex") === "89504e47") return `PNG image, ${bytes.length} bytes`;
  return `${bytes.length} bytes of binary data, not an image`;
}

/** One field value as it may be shown: short plain values as they are, everything else described. */
export function describeValue(key, value) {
  if (HIDDEN_KEYS.test(key)) return value === "" ? "" : "<set, not shown>";
  if (TEMPLATE_KEYS.test(key)) return `<template, ${value.length} chars, not kept>`;
  if (value.length <= SHOW_MAX) return value;
  if (value.length >= 16 && BASE64.test(value)) return `<${describeBytes(Buffer.from(value, "base64"))}, from ${value.length} chars of base64>`;
  return `<${value.length} chars, not kept>`;
}

/** "USER PIN=1\tName=Asha" -> { kind: "USER", fields: { PIN: "1", Name: "Asha" } }; other lines -> { cells }. */
export function describeLine(raw) {
  const text = raw.trim();
  const lead = /^([A-Za-z_]+) (?=[A-Za-z_]+=)/.exec(text);
  const kind = lead ? lead[1].toUpperCase() : "";
  const body = lead ? text.slice(lead[0].length) : text;
  const fields = {};
  const cells = [];
  for (const part of body.split(TAB)) {
    const eq = part.indexOf("=");
    if (eq > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(part.slice(0, eq).trim())) {
      const key = part.slice(0, eq).trim();
      fields[key] = describeValue(key, part.slice(eq + 1));
    } else {
      cells.push(describeValue("", part.trim()));
    }
  }
  return { kind, fields, cells: Object.keys(fields).length === 0 ? cells : [] };
}

export function handshakeReply(serial, transFlag) {
  return [
    `GET OPTION FROM: ${serial}`,
    "ATTLOGStamp=9999",
    "OPERLOGStamp=9999",
    "ATTPHOTOStamp=9999",
    "ErrorDelay=30",
    "Delay=10",
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    `TransFlag=${transFlag}`,
    "Realtime=1",
    "Encrypt=None",
    "",
  ].join("\n");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body over 5MB"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function createListener({ serial = null, logFile, transFlag = DEFAULT_TRANS_FLAG, quiet = false }) {
  /** record kind -> field name -> a description of one value, for the summary at the end. */
  const seen = new Map();
  const note = (kind, field, shown) => {
    const bucket = seen.get(kind) ?? new Map();
    if (!bucket.has(field)) bucket.set(field, shown);
    seen.set(kind, bucket);
  };
  const out = (line) => { if (!quiet) console.log(line); };
  const write = (entry) => { if (logFile) fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`); };

  const server = http.createServer(async (req, res) => {
    const now = new Date();
    const url = new URL(req.url ?? "/", "http://listen.local");
    const method = req.method ?? "GET";
    const route = url.pathname.replace(/\/+$/, "").toLowerCase().replace(/\.aspx$/, "") || "/";
    let raw;
    try {
      raw = await readBody(req);
    } catch (error) {
      res.writeHead(413, { "Content-Type": "text/plain" }).end("ERROR");
      return;
    }
    const sn = url.searchParams.get("SN") ?? url.searchParams.get("sn");
    if (serial && sn !== serial) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
      return;
    }

    const query = {};
    for (const [key, value] of url.searchParams) query[key] = describeValue(key, value);
    const table = (url.searchParams.get("table") ?? "").toUpperCase();
    const isFileUpload = route === "/iclock/fdata";
    const text = isFileUpload ? "" : raw.toString("utf8");
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
    const described = lines.map(describeLine);

    let kind = "other";
    let reply = "OK";
    if (route === "/iclock/cdata" && method === "GET") {
      kind = "handshake";
      reply = handshakeReply(sn ?? "", transFlag);
    } else if (route === "/iclock/cdata" && method === "POST") {
      kind = `upload${table ? `:${table}` : ":(no table)"}`;
      reply = `OK: ${lines.length}`;
    } else if (route === "/iclock/getrequest") {
      kind = "poll"; // never hands the device a command
    } else if (route === "/iclock/devicecmd") {
      kind = "command-result";
    } else if (isFileUpload) {
      kind = "file-upload";
    } else if (route === "/iclock/ping") {
      kind = "ping";
    }

    const entry = {
      at: now.toISOString(),
      method,
      path: url.pathname,
      kind,
      query,
      contentType: req.headers["content-type"] ?? null,
      bytes: raw.length,
      records: isFileUpload ? null : described.length,
      file: isFileUpload && raw.length > 0 ? describeBytes(raw) : undefined,
      lines: described.map((d) => ({ kind: d.kind, fields: d.fields, cells: d.cells })),
    };
    write(entry);

    // Routine traffic is one quiet line; anything that carries records is shown in full.
    const quietKind = kind === "poll" || kind === "ping" || kind === "handshake";
    if (!quietKind || process.env.LISTEN_VERBOSE) {
      out(`${ist.format(now)}  ${method} ${url.pathname}  [${kind}]  ${raw.length} bytes${described.length ? `, ${described.length} line(s)` : ""}`);
      const q = Object.entries(query).filter(([k]) => !/^sn$/i.test(k));
      if (q.length) out(`     query: ${q.map(([k, v]) => `${k}=${v}`).join("  ")}`);
      if (entry.file) out(`     file: ${entry.file}`);
      for (const d of described) {
        const label = d.kind || "line";
        if (Object.keys(d.fields).length) {
          out(`     ${label}: ${Object.entries(d.fields).map(([k, v]) => `${k}=${v}`).join("  ")}`);
          for (const [k, v] of Object.entries(d.fields)) note(`${kind} / ${label}`, k, v.startsWith("<") ? v : "(short value)");
        } else {
          out(`     ${label}: ${d.cells.join(" | ")}`);
          note(`${kind} / ${label}`, "(tab-separated cells)", `${d.cells.length} cells`);
        }
      }
    }

    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });

  const summary = () => {
    const rows = [];
    for (const [kind, fields] of seen) {
      rows.push(`\n${kind}`);
      for (const [field, shown] of fields) rows.push(`    ${field}  ${shown}`);
    }
    return rows.join("\n");
  };
  return { server, summary };
}

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = { port: 8083, serial: null, log: null, transFlag: DEFAULT_TRANS_FLAG };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") o.port = Number(argv[++i]);
    else if (a === "--serial") o.serial = argv[++i];
    else if (a === "--log") o.log = argv[++i];
    else if (a === "--trans-flag") o.transFlag = argv[++i];
    else if (a === "--minimal") o.transFlag = MINIMAL_TRANS_FLAG;
    else throw new Error(`Unknown option: ${a}`);
  }
  const logFile = o.log ?? path.join(os.tmpdir(), `essl-face-listen-${Date.now()}.jsonl`);
  const { server, summary } = createListener({ serial: o.serial, logFile, transFlag: o.transFlag });
  server.listen(o.port, "0.0.0.0", () => {
    console.log("Face listener: passive, no command is ever sent to the device.");
    console.log(`  Handshake TransFlag: ${o.transFlag}`);
    console.log(`  Log (redacted, no templates or photos): ${logFile}`);
    console.log("  On the device: Menu > COMM. > Cloud Server Setting, HTTPS off:");
    for (const ip of lanAddresses()) console.log(`    Server address ${ip}   Port ${o.port}`);
    console.log("  Then add the face. Ctrl+C prints every field name seen.\n");
  });
  server.on("error", (e) => {
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  });
  process.on("SIGINT", () => {
    console.log("\n================ FIELDS SEEN (values redacted) ================");
    console.log(summary() || "\nNothing was uploaded.");
    console.log(`\nLog file: ${logFile}`);
    server.close(() => process.exit(0));
  });
}
