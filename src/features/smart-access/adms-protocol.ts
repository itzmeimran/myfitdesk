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

export function admsRecordLines(body: string): string[] {
  return body.split(/\r?\n/).filter((line) => line.trim() !== "");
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

/** The reply a device expects for each kind of request. Never contains a command. */
export function admsReply(kind: AdmsKind, serial: string, body: string, pollSeconds?: number): string {
  if (kind === "handshake") return admsHandshakeReply(serial, pollSeconds);
  if (kind === "upload") return `OK: ${admsRecordLines(body).length}`;
  return "OK";
}
