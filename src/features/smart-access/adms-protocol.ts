/**
 * eSSL / ZKTeco "ADMS" push protocol: the device side of Cloud Server
 * Setting. Pure functions only (no imports), so they can be tested directly
 * and shared by the /iclock route and any later receiver.
 *
 * What a real device sends was captured on 2026-10-21 (eSSL serial
 * NYU7252101091, firmware ZAM70-NF24HA-Ver3.3.11, push 2.4.1, user agent
 * "iClock Proxy/1.09"). The device is configured with a server address and
 * port only; the paths are fixed in firmware, and this firmware adds ".aspx":
 *
 *   GET  /iclock/cdata[.aspx]?SN=…&options=all&pushver=…   handshake
 *   GET  /iclock/getrequest[.aspx]?SN=…                    poll for commands
 *   POST /iclock/cdata[.aspx]?SN=…&table=ATTLOG            punches
 *   POST /iclock/cdata[.aspx]?SN=…&table=OPERLOG           device admin activity
 *
 * An ATTLOG line is tab-separated: PIN, local time with no zone, state
 * (255 = no in/out key), verify mode (15 = face), then reserved fields.
 *
 * A bare "OK" to the handshake still lets uploads through, but the device then
 * backs off its polling and stops; the option block below keeps it steady.
 */

export type AdmsKind =
  | "handshake"
  | "upload"
  | "command-poll"
  | "command-result"
  | "ping"
  | "biometric-upload"
  | "unknown";

/** Tables whose payloads can carry face/fingerprint/palm templates or photos. Never logged or stored. */
const BIOMETRIC_TABLES = new Set([
  "BIODATA", "BIOPHOTO", "FACE", "FINGERTMP", "FP", "FVEIN", "PALM",
  "USERPIC", "ATTPHOTO", "BIOPHOTOLOG",
]);

/** "/iclock/CData.aspx/" -> "cdata"; null when the path isn't under /iclock. */
export function admsEndpoint(pathname: string): string | null {
  const match = /^\/iclock\/([^/]+)\/?$/i.exec(pathname);
  if (!match) return null;
  return match[1].toLowerCase().replace(/\.aspx$/, "");
}

export function classifyAdmsRequest(method: string, endpoint: string | null, table: string | null): AdmsKind {
  if (endpoint === null) return "unknown";
  if (endpoint === "fdata") return "biometric-upload";
  if (endpoint === "cdata") {
    if (method === "GET") return "handshake";
    if (method === "POST") return table && BIOMETRIC_TABLES.has(table.toUpperCase()) ? "biometric-upload" : "upload";
  }
  if (endpoint === "getrequest") return "command-poll";
  if (endpoint === "devicecmd") return "command-result";
  if (endpoint === "ping") return "ping";
  return "unknown";
}

/**
 * The handshake reply. Asks only for attendance and operation logs (no user,
 * face or photo data), new records only, punches pushed in real time, and a
 * command poll every `pollSeconds`. Sends no clock or time-zone setting: this
 * never changes the device's configuration.
 */
export function admsHandshakeReply(serial: string, pollSeconds = 60): string {
  return [
    `GET OPTION FROM: ${serial}`,
    "ATTLOGStamp=9999",
    "OPERLOGStamp=9999",
    "ATTPHOTOStamp=9999",
    "ErrorDelay=60",
    `Delay=${pollSeconds}`,
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    "TransFlag=TransData AttLog OpLog",
    "Realtime=1",
    "Encrypt=None",
    "",
  ].join("\n");
}

/**
 * A line that carries a biometric template or a photo, whatever table it was
 * posted to. After a remote enroll the device posts a face template and a JPEG
 * with an EMPTY table name, and a DATA QUERY USERINFO reply carries fingerprint
 * templates inside an OPERLOG post, so the table name alone is not enough: the
 * line itself is checked.
 */
const BIOMETRIC_FIELD = /(^|[\s&;,])(TMP|TMPDATA|BIOPHOTO|BIODATA|CONTENT|PHOTO|PHOTODATA|PICDATA|TEMPLATE|FACETMP)\s*=/i;
const BIOMETRIC_RECORD = /^\s*(FP|FACE|FVEIN|PALM|BIODATA|BIOPHOTO|USERPIC|FINGERTMP|ATTPHOTO)\s/i;

export function isBiometricLine(line: string): boolean {
  return BIOMETRIC_FIELD.test(line) || BIOMETRIC_RECORD.test(line);
}

/** A face photo (JPEG) the device posted after a face was enrolled, with the enrollment ID it belongs to. */
export type FacePhoto = { pin: string; jpeg: Buffer };

const PHOTO_MIN_BYTES = 2 * 1024;
const PHOTO_MAX_BYTES = 700 * 1024;
const PHOTO_MAX_PER_REQUEST = 3;
const TEMPLATE_KEYS = new Set(["tmp", "tmpdata", "template", "facetmp", "biodata"]);
const PIN_KEYS = new Set(["pin", "userid", "id"]);
const PIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The JPEG photo of a face the device posts straight after a face enrollment
 * ("TYPE=9 PIN=... TMP=... BIOPHOTO=..."), so it can become the member's profile
 * picture. This is the ONLY biometric content that is ever read, and only the
 * photo: the template (TMP and friends) is never decoded or kept.
 *
 * What the device calls the photo field is not certain, so every long value that is
 * not a template is tried, and it counts only when the decoded bytes really begin
 * like a JPEG and are a plausible size. A line that names a type other than 9 (face)
 * is skipped. Run it on the RAW body, before stripBiometricLines.
 */
export function extractFacePhotos(body: string): FacePhoto[] {
  const photos: FacePhoto[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (photos.length >= PHOTO_MAX_PER_REQUEST) break;
    if (line.length < 2800) continue;
    const fields = new Map<string, string>();
    for (const cell of line.split("\t")) {
      const match = /^(?:[A-Za-z]+\s+)?([A-Za-z]+)=([\s\S]*)$/.exec(cell.trim());
      if (match) fields.set(match[1].toLowerCase(), match[2].trim());
    }
    const type = fields.get("type");
    if (type !== undefined && type !== "9") continue;
    let pin = "";
    for (const [key, value] of fields) {
      if (PIN_KEYS.has(key) && PIN_PATTERN.test(value)) {
        pin = value;
        break;
      }
    }
    if (!pin) continue;
    for (const [key, value] of fields) {
      if (TEMPLATE_KEYS.has(key) || value.length < 2800 || !BASE64.test(value)) continue;
      const bytes = Buffer.from(value, "base64");
      const isJpeg = bytes.length >= PHOTO_MIN_BYTES && bytes.length <= PHOTO_MAX_BYTES && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      if (isJpeg) {
        photos.push({ pin, jpeg: bytes });
        break;
      }
    }
  }
  return photos;
}

const SHAPE_SHOW_MAX = 40;
const SHAPE_MAX_FIELDS = 14;
const SHAPE_HIDDEN_KEYS = /^(card|passwd|password|pwd)$/i;
const SHAPE_TEMPLATE_KEYS = /^(tmp|tmpdata|template|facetmp|biodata|fvein)$/i;
const SHAPE_PHOTO_KEYS = /^(biophoto|photo|photodata|picdata|userpic|content|image|data)$/i;

function describeBytes(bytes: Buffer): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return `JPEG image ${bytes.length} bytes`;
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("hex") === "89504e47") return `PNG image ${bytes.length} bytes`;
  return `${bytes.length} bytes, not an image`;
}

/**
 * What one biometric line contains, with every value described instead of shown, for the log:
 * the record's field names, short plain values (an ID, a type, a size) as they are, and anything
 * long as a description ("TMP=<template 12000 chars>", "BIOPHOTO=<JPEG image 6039 bytes>"). It
 * exists to learn which fields a device pushes after a face enrollment. A template, a photo, a
 * card or a password never appears in it.
 */
export function describeBiometricShape(line: string): string {
  const parts: string[] = [];
  const lead = /^([A-Za-z_]+) (?=[A-Za-z_]+=)/.exec(line.trim());
  const text = lead ? line.trim().slice(lead[0].length) : line.trim();
  if (lead) parts.push(lead[1].toUpperCase());
  for (const cell of text.split("\t").slice(0, SHAPE_MAX_FIELDS)) {
    const eq = cell.indexOf("=");
    if (eq <= 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(cell.slice(0, eq).trim())) {
      parts.push(`<cell ${cell.length} chars>`);
      continue;
    }
    const key = cell.slice(0, eq).trim();
    const value = cell.slice(eq + 1);
    if (SHAPE_HIDDEN_KEYS.test(key)) parts.push(`${key}=<set>`);
    else if (SHAPE_TEMPLATE_KEYS.test(key)) parts.push(`${key}=<template ${value.length} chars>`);
    else if (SHAPE_PHOTO_KEYS.test(key)) {
      parts.push(`${key}=<${value.length >= 16 && BASE64.test(value) ? describeBytes(Buffer.from(value, "base64")) : `${value.length} chars`}>`);
    } else if (value.length <= SHAPE_SHOW_MAX) parts.push(`${key}=${value}`);
    else if (value.length >= 16 && BASE64.test(value)) parts.push(`${key}=<${describeBytes(Buffer.from(value, "base64"))}>`);
    else parts.push(`${key}=<${value.length} chars>`);
  }
  return parts.join(" ").slice(0, 600);
}

/** The biometric lines of a body, for describeBiometricShape. */
export function biometricLines(body: string): string[] {
  return body.split(/\r?\n/).filter((line) => isBiometricLine(line));
}

/** Removes biometric lines. Run before a body is logged, parsed or forwarded. */
export function stripBiometricLines(body: string): { body: string; dropped: number } {
  const kept: string[] = [];
  let dropped = 0;
  for (const line of body.split(/\r?\n/)) {
    if (isBiometricLine(line)) dropped += 1;
    else kept.push(line);
  }
  return { body: kept.join("\n"), dropped };
}

/** The first INFO field of the device's first poll is its firmware version. */
export function firmwareFromInfo(info: string | null): string | null {
  if (!info) return null;
  const first = info.split(",")[0]?.trim() ?? "";
  return /^[\w .\-/]{1,80}$/.test(first) ? first : null;
}

export function admsRecordLines(body: string): string[] {
  return body.split(/\r?\n/).filter((line) => line.trim() !== "");
}

/** Fields whose value is safe to show in a log: identifiers and operation codes, never a card, password or template. */
const LOGGABLE_VALUES = new Set(["PIN", "NAME", "PRI", "GRP", "TYPE", "NO", "FID", "ID", "CMD", "RETURN", "OPLOG"]);
const SAMPLE_MAX_LINES = 25;
const SAMPLE_MAX_CELLS = 12;

/**
 * A short, safe description of what a non-punch upload contains, for the log:
 * which kinds of line arrived and their shape, with the values of identifiers
 * and operation codes only. Written to find out what a device sends when a user
 * is added or changed on it (the user ID it assigns), so the receiver can learn
 * IDs without a punch. Run it on a body that already went through
 * stripBiometricLines; it still never prints a field outside the list above.
 *
 *   "USER PIN=131\tName=Asha\tCard=123"   ->  "USER PIN=131 Name=Asha Card=<3>"
 *   "OPLOG 3\t0\t2026-10-22 09:00:00\t131"  ->  "OPLOG 3 0 2026-10-22 09:00:00 131"
 */
export function describeUploadLines(body: string): string[] {
  const out: string[] = [];
  for (const line of admsRecordLines(body)) {
    if (out.length >= SAMPLE_MAX_LINES) {
      out.push("…");
      break;
    }
    const cells = line.split("\t").map((cell) => cell.trim());
    const parts: string[] = [];
    for (const cell of cells.slice(0, SAMPLE_MAX_CELLS)) {
      const eq = cell.indexOf("=");
      // "USER PIN=131": the record type and the first field share a cell.
      const space = cell.indexOf(" ");
      const head = space > 0 && (eq < 0 || space < eq) ? cell.slice(0, space) : null;
      const rest = head ? cell.slice(space + 1).trim() : cell;
      if (head) parts.push(head.slice(0, 24));
      const restEq = rest.indexOf("=");
      if (restEq > 0) {
        const key = rest.slice(0, restEq).trim();
        const value = rest.slice(restEq + 1).trim();
        parts.push(LOGGABLE_VALUES.has(key.toUpperCase()) ? `${key.slice(0, 24)}=${value.slice(0, 24)}` : `${key.slice(0, 24)}=<${value.length}>`);
      } else if (rest) {
        parts.push(rest.slice(0, 24));
      }
    }
    if (cells.length > SAMPLE_MAX_CELLS) parts.push("…");
    out.push(parts.join(" ").slice(0, 240));
  }
  return out;
}

/**
 * Operation-log codes that name a user in their first object field, as seen on
 * the test device (firmware ZAM70-NF24HA-Ver3.3.11) on 2026-10-22:
 *
 *   70   the user form was opened or edited (it appeared before the user was saved)
 *   30, 101, 68   all three at the moment a new user was saved with a face
 *   103  a user was deleted (so it is NOT in this list: the ID is gone)
 *   4    the menu was entered; its object field is 0
 *
 * Which of 30 / 101 / 68 means "created" is not known and does not matter: any of
 * them naming an ID proves that ID exists on the device, which is all the ledger
 * needs. Codes not seen yet are left out on purpose, because their first field
 * may be something other than a user (a time period, an access group).
 */
export const OPLOG_USER_OPS: ReadonlySet<number> = new Set([30, 68, 70, 101]);

const OPLOG_LINE = /^OPLOG\s+(\d{1,4})\t[^\t]*\t[^\t]*\t([^\t]*)/;
const USER_LINE_PIN = /^USER\s+PIN=([^\t]*)/;
const ENROLLMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

/**
 * The user IDs an OPERLOG upload names, in two kinds:
 *   discovered  the first object of a user operation (OPLOG_USER_OPS): someone was just
 *               added or changed on the device
 *   synced      the PIN of a "USER PIN=…" line: the device listing a user it holds, which
 *               is its reply to DATA QUERY USERINFO (it sends one line per user)
 * Run on a body that already went through stripBiometricLines. ID 0 is the "no object"
 * value of operations that name nobody.
 */
export function operLogIds(body: string): { discovered: string[]; synced: string[] } {
  const discovered = new Set<string>();
  const synced = new Set<string>();
  for (const line of admsRecordLines(body)) {
    const trimmed = line.trim();
    const op = OPLOG_LINE.exec(trimmed);
    if (op) {
      const pin = OPLOG_USER_OPS.has(Number(op[1])) ? op[2].trim() : null;
      if (pin && pin !== "0" && ENROLLMENT_ID.test(pin)) discovered.add(pin);
      continue;
    }
    const pin = USER_LINE_PIN.exec(trimmed)?.[1]?.trim() ?? null;
    if (pin && pin !== "0" && ENROLLMENT_ID.test(pin)) synced.add(pin);
  }
  return { discovered: [...discovered], synced: [...synced] };
}

export type AdmsPunch = { pin: string; localTime: string; state: string; verify: string };

/** Parses ATTLOG lines; lines without a PIN and a "YYYY-MM-DD HH:MM:SS" time are skipped. */
export function parseAttlog(body: string): AdmsPunch[] {
  const punches: AdmsPunch[] = [];
  for (const line of admsRecordLines(body)) {
    const [pin, localTime, state = "", verify = ""] = line.split("\t").map((cell) => cell.trim());
    if (!pin || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(localTime ?? "")) continue;
    punches.push({ pin, localTime, state, verify });
  }
  return punches;
}

/**
 * A command for the device, in the form it expects in a poll reply:
 * "C:<id>:<command>". Only ever built from a command row the database handed
 * back, never from anything in the request.
 */
export function admsCommandReply(deviceCmdId: number, command: string): string {
  return `C:${deviceCmdId}:${command}\n`;
}

export type AdmsCommandResult = { deviceCmdId: number; returnCode: number; detail: string };

/**
 * Parses a POST /iclock/devicecmd body: one "ID=<n>&Return=<code>&CMD=<kind>"
 * line per finished command. Lines without a numeric ID and Return are skipped.
 * The detail kept is the line itself, which carries no personal data.
 */
export function parseDeviceCmdResults(body: string): AdmsCommandResult[] {
  const results: AdmsCommandResult[] = [];
  for (const line of admsRecordLines(body)) {
    const fields = new Map<string, string>();
    for (const part of line.split("&")) {
      const eq = part.indexOf("=");
      if (eq > 0) fields.set(part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).trim());
    }
    const id = fields.get("ID");
    const code = fields.get("RETURN");
    if (!id || !/^\d{1,15}$/.test(id) || !code || !/^-?\d{1,9}$/.test(code)) continue;
    results.push({ deviceCmdId: Number(id), returnCode: Number(code), detail: line.slice(0, 300) });
  }
  return results;
}

/** The reply a device expects for each kind of request. Never contains a command. */
export function admsReply(kind: AdmsKind, serial: string, body: string, pollSeconds?: number): string {
  if (kind === "handshake") return admsHandshakeReply(serial, pollSeconds);
  if (kind === "upload") return `OK: ${admsRecordLines(body).length}`;
  return "OK";
}
