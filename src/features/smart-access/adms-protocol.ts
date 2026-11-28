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
  // Access-control ("AC Push") dialect, seen on 2026-10-24 once the device was switched to AC Push:
  | "registry"
  | "session-options"
  | "query-result"
  | "access-event"
  | "unknown";

/** Tables whose payloads can carry face/fingerprint/palm templates or photos. Never logged or stored. */
const BIOMETRIC_TABLES = new Set([
  "BIODATA", "BIOPHOTO", "FACE", "FINGERTMP", "FP", "FVEIN", "PALM",
  "USERPIC", "ATTPHOTO", "BIOPHOTOLOG", "TEMPLATEV10",
  "ENROLLINFODATA",
]);

/** "/iclock/CData.aspx/" -> "cdata"; null when the path isn't under /iclock. */
export function admsEndpoint(pathname: string): string | null {
  const match = /^\/iclock\/([^/]+)\/?$/i.exec(pathname);
  if (!match) return null;
  return match[1].toLowerCase().replace(/\.aspx$/, "");
}

/**
 * The table a request names, upper-cased: `table=` on an upload, `tablename=` on the AC dialect's
 * query answer (`/iclock/querydata?type=tabledata&cmdid=…&tablename=…`). Null when it names none.
 */
export function admsTable(query: URLSearchParams): string | null {
  const table = query.get("table");
  // An AC device pushing a table it was asked for says `table=tabledata&tablename=user`: the real
  // table is the second one, and it must be the one checked for face/fingerprint data.
  const name = (table?.toLowerCase() === "tabledata" ? query.get("tablename") : null) ?? table ?? query.get("tablename") ?? "";
  return /^[A-Za-z0-9_]{1,40}$/.test(name) ? name.toUpperCase() : null;
}

/** Tables an AC device may be asked to push itself. Never a face/fingerprint/photo table. */
const PUSHABLE_TABLES = new Set(["User", "Transaction"]);

/** The `TransTables` value from a setting such as "User Transaction"; "Transaction" when it is anything else. */
export function admsTransTables(setting: string | undefined): string {
  const names = (setting ?? "").trim().split(/\s+/).filter(Boolean);
  return names.length > 0 && names.every((n) => PUSHABLE_TABLES.has(n)) && names.includes("Transaction")
    ? [...new Set(names)].join(" ")
    : "Transaction";
}

/**
 * A pushed user-table row with its card number and password values emptied, so neither ever leaves the
 * relay. PIN, name and dates are kept: they are what keeps MyFitDesk's copy of the device's users current.
 */
export function withoutUserSecrets(body: string): string {
  return body.replace(/(^|[\s,])(password|passwd|pwd|cardno|card)=[^\s,]*/gim, "$1$2=");
}

export function classifyAdmsRequest(method: string, endpoint: string | null, table: string | null, dataType: string | null = null): AdmsKind {
  if (endpoint === null) return "unknown";
  if (endpoint === "fdata") return "biometric-upload";
  const biometric = table !== null && BIOMETRIC_TABLES.has(table.toUpperCase());
  if (endpoint === "cdata") {
    if (method === "GET") return "handshake";
    // An AC device posts the face it just captured as `?type=BioData` (no table name).
    if (method === "POST") return biometric || ["biodata", "enrollinfodata"].includes(dataType?.toLowerCase() ?? "") ? "biometric-upload" : "upload";
  }
  if (endpoint === "getrequest") return "command-poll";
  if (endpoint === "devicecmd") return "command-result";
  if (endpoint === "ping") return "ping";
  if (endpoint === "registry" && method === "POST") return "registry";
  // The device POSTs an empty body to /iclock/push.aspx (seen live 2026-10-25); the vendor docs say GET.
  if (endpoint === "push" && (method === "GET" || method === "POST")) return "session-options";
  if (endpoint === "querydata" && method === "POST") return biometric ? "biometric-upload" : "query-result";
  if ((endpoint === "rtlog" || endpoint === "rtstate") && method === "POST") return "access-event";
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
  return deviceFirmwareVersion(first);
}

function deviceFirmwareVersion(value: string): string | null {
  return /^[\w .\-/]{1,80}$/.test(value) ? value : null;
}

/** A successful INFO command can return firmware among its device options. */
export function firmwareFromInfoReply(body: string): string | null {
  for (const block of body.split(/(?=^[ \t]*ID=\d+&)/im)) {
    const [result] = parseDeviceCmdResults(block);
    if (result?.returnCode !== 0 || !/(?:^|&)CMD=INFO(?:&|$)/i.test(result.detail)) continue;
    const value = /(?:^|[&,\t\r\n])[ \t]*~?(?:FWVersion|FirmVer)[ \t]*=([^&,\t\r\n]*)/i.exec(block)?.[1]?.trim();
    const firmware = value && deviceFirmwareVersion(value);
    if (firmware) return firmware;
  }
  return null;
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
/** Exact user count only; MaxUserCount is capacity, never an inventory count. */
export function deviceUserCount(info: string | null, commandDetail?: string): number | null {
  const value = commandDetail === undefined
    ? info?.split(",")[1]?.trim()
    : /(?:^|[&,\t\r\n ])~?UserCount=(\d+)(?=$|[&,\t\r\n ])/i.exec(commandDetail)?.[1];
  if (!value || !/^\d{1,6}$/.test(value)) return null;
  const count = Number(value);
  return count <= 100000 ? count : null;
}

/** User additions, edits and deletions make a prior inventory unsuitable for writes. */
export function hasUserMutation(body: string): boolean {
  return admsRecordLines(body).some(line => {
    const op = OPLOG_LINE.exec(line.trim());
    return op !== null && (OPLOG_USER_OPS.has(Number(op[1])) || Number(op[1]) === 103);
  });
}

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

/* ------------------------------------------------------------------------------------------
 * Access-control ("AC Push") dialect. Observed on the real device on 2026-10-24 after its menu
 * was switched from T&A Push to AC Push (firmware ZAM70-NF24HA-Ver3.3.11, push 3.1.0S):
 *
 *   GET  /iclock/cdata.aspx?SN=…&options=all&pushver=3.1.2&DeviceType=acc   handshake (the T&A reply works)
 *   POST /iclock/registry.aspx?SN=…   ~1.7 KB of comma-separated Key=Value, answered with RegistryCode=…
 *   POST /iclock/push.aspx?SN=…       (empty body; GET is accepted too) answered with a session options block
 *   GET  /iclock/getrequest?SN=…      a plain poll; commands come back as C:<id>:<command>
 *   POST /iclock/devicecmd            command results, as in T&A mode
 *   POST /iclock/querydata?type=tabledata&cmdid=…&tablename=…&count=…   the rows a DATA QUERY asked for
 *   POST /iclock/cdata.aspx?SN=…&table=rtlog | rtstate   door events and door state the device volunteers
 *        (confirmed live 2026-10-25; also accepted as their own /iclock/rtlog and /iclock/rtstate endpoints).
 *        rtlog row: time, pin, cardno, eventaddr, event, inoutstatus, verifytype, index, sitecode, linkid,
 *        maskflag, temperature, convtemperature. rtstate row: time, sensor, relay, alarm, door.
 *
 * The transport is HTTPS (TLS 1.0-1.3, no certificate check). With "Domain Name" switched on it dials
 * port 443 and sends SNI; with an IP address it uses the configured port and sends none.
 * ------------------------------------------------------------------------------------------ */

/**
 * The code the device is told at registration. The device only echoes it back, so it is derived from
 * the serial rather than kept: the same device always gets the same code, and the relay can answer
 * without the app. It is not a secret and proves nothing.
 */
export function registryCodeFor(serial: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const ch of `essl-registry:${serial}`) {
    a = Math.imul(a ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    b = Math.imul(b + ch.charCodeAt(0), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function admsRegistryReply(serial: string): string {
  return `RegistryCode=${registryCodeFor(serial)}`;
}

/**
 * The session options an AC device asks for after registering. By default asks for door transactions
 * only, real time, and a check-in every `pollSeconds`. `transTables` (see admsTransTables) can add the
 * user table, so changes made on the device's own menu are pushed; the relay then empties card numbers
 * and passwords before anything leaves it (withoutUserSecrets).
 */
export function admsSessionOptionsReply(serial: string, pollSeconds = 3, transTables = "Transaction"): string {
  return [
    "ServerVersion=3.1.2",
    "ServerName=ADMS",
    "PushVersion=3.1.2",
    "ErrorDelay=30",
    `RequestDelay=${pollSeconds}`,
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    `TransTables=${admsTransTables(transTables)}`,
    "Realtime=1",
    `SessionID=${registryCodeFor(serial)}`,
    "TimeoutSec=10",
    "",
  ].join("\n");
}

/**
 * One row the AC device volunteered about a door event, as `key=value` cells separated by tabs
 * (commas are accepted too). Only the fields below are kept; a card number, if there is one, is not.
 */
export type AccessEvent = { time: string; pin: string; event: number; door: string; verifyType: string };

const DEVICE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export function parseRtlog(body: string): AccessEvent[] {
  const events: AccessEvent[] = [];
  for (const line of admsRecordLines(body)) {
    const fields = new Map<string, string>();
    for (const cell of line.split(line.includes("\t") ? "\t" : ",")) {
      const eq = cell.indexOf("=");
      if (eq > 0) fields.set(cell.slice(0, eq).trim().toLowerCase(), cell.slice(eq + 1).trim());
    }
    const time = fields.get("time") ?? "";
    const event = fields.get("event") ?? "";
    if (!DEVICE_TIME.test(time) || !/^\d{1,4}$/.test(event)) continue;
    const pin = fields.get("pin") ?? "";
    events.push({
      time,
      pin: ENROLLMENT_ID.test(pin) && pin !== "0" ? pin : "",
      event: Number(event),
      door: (fields.get("eventaddr") ?? "").slice(0, 8),
      verifyType: (fields.get("verifytype") ?? "").slice(0, 8),
    });
  }
  return events;
}

/**
 * What an event code means on the test device (firmware ZAM70-NF24HA-Ver3.3.11), measured from its own
 * door log on 2026-10-24: 3 = verified; 23 = no door authorization row for the user, 29 = past the
 * user's end date, 48 = user in access group 0. Anything else (206 and friends are door sensor and
 * relay rows) is neither. These numbers are this firmware's, not a standard.
 *
 * Code 1 is also a verification. On 2026-11-02 (prod, same device) a fingerprint the device announced as
 * "verified" arrived as `event=1` carrying the person's full ID and no code 3, and the attendance calendar
 * stayed empty because only 3 counted. The refusals that day were 27 and 29, each followed by a code 1 once
 * the access window was corrected. A row without a person's ID is still not a punch (see grantedPunches).
 */
export function accessOutcome(event: number): "granted" | "denied" | "other" {
  if (event === 3 || event === 1) return "granted";
  if (event === 23 || event === 29 || event === 48) return "denied";
  return "other";
}

/** Verified events that name a person, in the shape the attendance ingest takes. No in/out key exists, so state is 255. */
export function grantedPunches(events: AccessEvent[]): AdmsPunch[] {
  const punches: AdmsPunch[] = [];
  for (const event of events) {
    if (event.pin && accessOutcome(event.event) === "granted") {
      punches.push({ pin: event.pin, localTime: event.time, state: "255", verify: event.verifyType });
    }
  }
  return punches;
}

/** How many events of each code a body held, e.g. {"3": 2, "206": 1}: the only thing about door events that is logged. */
export function eventCounts(events: AccessEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[String(event.event)] = (counts[String(event.event)] ?? 0) + 1;
  return counts;
}

/**
 * Event code, how the person was verified, and whether the row named anyone, e.g. {"3/v15/pin": 1,
 * "29/v1/pin": 1, "206/v0/-": 1}. Counts only: no enrollment ID, no card number. It exists so a firmware that
 * reports a success under a code nobody has seen yet can be recognised from the log alone.
 */
export function eventShapes(events: AccessEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    const key = `${event.event}/v${event.verifyType || "?"}/${event.pin ? "pin" : "-"}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const ROW_PIN = /(?:^|[\s,;\t])pin=([A-Za-z0-9][A-Za-z0-9_-]{0,31})(?=$|[\s,;\t])/i;

/**
 * The enrollment IDs in a `tablename=user` query answer (one row per line, `pin=9988 …`). Nothing else
 * on those rows is read: they also carry a password and a name.
 */
export function queryRowPins(body: string): string[] {
  const pins = new Set<string>();
  for (const line of admsRecordLines(body)) {
    const pin = ROW_PIN.exec(line)?.[1];
    if (pin && pin !== "0") pins.add(pin);
  }
  return [...pins];
}

/* ------------------------------------------------------------------------------------------
 * Remote face enrolment in AC Push mode (measured on the real device, 2026-10-25).
 *
 * `ENROLL_BIO TYPE=9 …` switches the device to its face screen and, when the person finishes, the
 * device POSTs the capture to /iclock/cdata.aspx?type=BioData:
 *     type=9 ⇥ pin=… ⇥ no=0 ⇥ major_ver=… ⇥ minor_ver=… ⇥ tmp=<template> ⇥ biophoto=<JPEG>
 * and answers the command `Return=0`. It does NOT keep the face: three remote enrolments of the same
 * face on three users were all accepted (no "duplicated face"), nothing verified, and the user showed
 * no face. In this mode the server is expected to give the template back:
 *     DATA UPDATE biodata Pin=…⇥No=…⇥Index=0⇥Valid=1⇥Duress=0⇥Type=9⇥MajorVer=…⇥MinorVer=…⇥Format=0⇥Tmp=…
 * answered `Return=0`, and the very next scans verified (`event=3`, `verifytype=15`).
 *
 * MyFitDesk never stores a template. The relay's front desk holds it in memory for the seconds
 * until the device's next check-in, hands it back, and forgets it (see workers/essl-relay/src/desk.ts).
 * ------------------------------------------------------------------------------------------ */

export type BioDataUpload = { pin: string; no: string; type: "1" | "9"; major: string; minor: string; tmp: string };

const TEMPLATE_CELLS = new Set(["tmp", "tmpdata", "template"]);
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/;
const BIO_TEMPLATE_MAX_CHARS = 8192;

/** `POST /iclock/cdata?type=BioData`: the face a device just captured for a remote enrolment. */
export function isBioDataUpload(method: string, endpoint: string | null, dataType: string | null): boolean {
  return method === "POST" && endpoint === "cdata" && dataType?.toLowerCase() === "biodata";
}

/**
 * A face (type 9) or fingerprint (type 1) template, with what is needed to hand it back.
 * Reject unknown types, invalid finger numbers and malformed templates before any hand-back.
 */
export function parseBioDataUpload(body: string): BioDataUpload | null {
  const fields = new Map<string, string>();
  for (const cell of body.split(/\t|\r?\n/)) {
    const eq = cell.indexOf("=");
    if (eq > 0) fields.set(cell.slice(0, eq).trim().toLowerCase(), cell.slice(eq + 1).trim());
  }
  const pin = fields.get("pin") ?? "";
  const no = fields.get("no") ?? "";
  const type = fields.get("type") ?? "";
  const major = fields.get("major_ver") ?? "";
  const minor = fields.get("minor_ver") ?? "";
  const tmp = fields.get("tmp") ?? "";
  if ((type !== "1" && type !== "9") || !ENROLLMENT_ID.test(pin) || pin === "0") return null;
  if (!/^\d{1,2}$/.test(no)) return null;
  // Fingerprint uploads from this AC firmware have only type/no/pin/tmp. The
  // version fields are needed for a face's biodata hand-back, not templatev10.
  if (type === "9" && (!/^\d{1,3}$/.test(major) || !/^\d{1,3}$/.test(minor))) return null;
  if (type === "1" && ((major && !/^\d{1,3}$/.test(major)) || (minor && !/^\d{1,3}$/.test(minor)))) return null;
  if (type === "9" ? no !== "0" : Number(no) > 9) return null;
  if (tmp.length < 100 || tmp.length > BIO_TEMPLATE_MAX_CHARS || !BASE64_TEXT.test(tmp)) return null;
  return { pin, no, type, major: major || "0", minor: minor || "0", tmp };
}

/** Signed relay body retains the type and PIN even after its template is removed. */
export function bioDataIdentity(body: string): { pin: string; no: number; type: "1" | "9" } | null {
  const fields = new Map<string, string>();
  for (const cell of body.split(/\t|\r?\n/)) {
    const eq = cell.indexOf("=");
    if (eq > 0) fields.set(cell.slice(0, eq).trim().toLowerCase(), cell.slice(eq + 1).trim());
  }
  const pin = fields.get("pin") ?? "";
  const no = fields.get("no") ?? "";
  const type = fields.get("type") ?? "";
  if (!ENROLLMENT_ID.test(pin) || pin === "0" || !/^\d{1,2}$/.test(no) || (type !== "1" && type !== "9")) return null;
  if (type === "9" ? no !== "0" : Number(no) > 9) return null;
  return { pin, no: Number(no), type };
}

/** The same upload with the template removed: what may travel on to the app (the photo is still in it). */
export function withoutTemplate(body: string): string {
  return body
    .split(/\r?\n/)
    .map((line) =>
      line
        .split("\t")
        .filter((cell) => {
          const eq = cell.indexOf("=");
          return eq < 1 || !TEMPLATE_CELLS.has(cell.slice(0, eq).trim().toLowerCase());
        })
        .join("\t"),
    )
    .join("\n");
}

/** The command that gives a captured credential back to the device so it keeps it. */
export function bioHandbackCommand(bio: BioDataUpload): string {
  if (bio.type === "1") {
    return [`DATA UPDATE templatev10 Pin=${bio.pin}`, `FingerID=${bio.no}`, "Valid=1", `Template=${bio.tmp}`].join("\t");
  }
  return [
    `DATA UPDATE biodata Pin=${bio.pin}`,
    `No=${bio.no}`,
    "Index=0",
    "Valid=1",
    "Duress=0",
    "Type=9",
    `MajorVer=${bio.major}`,
    `MinorVer=${bio.minor}`,
    "Format=0",
    `Tmp=${bio.tmp}`,
  ].join("\t");
}

/**
 * Command ids from this range belong to the relay, never to the app's queue, so the relay can tell
 * the device's report of a hand-back from a report of a real command and answer it itself.
 */
export const RELAY_COMMAND_ID_BASE = 2_000_000_000;

export function isRelayCommandId(id: number): boolean {
  return Number.isInteger(id) && id >= RELAY_COMMAND_ID_BASE && id < 2_147_483_647;
}

export function relayCommandId(now: number): number {
  return RELAY_COMMAND_ID_BASE + (Math.floor(now / 1000) % 100_000_000);
}

/** The reply a device expects for each kind of request. Never contains a command. */
export function admsReply(kind: AdmsKind, serial: string, body: string, pollSeconds?: number, transTables?: string): string {
  if (kind === "handshake") return admsHandshakeReply(serial, pollSeconds);
  if (kind === "upload") return `OK: ${admsRecordLines(body).length}`;
  if (kind === "registry") return admsRegistryReply(serial);
  if (kind === "session-options") return admsSessionOptionsReply(serial, pollSeconds, transTables);
  return "OK";
}
