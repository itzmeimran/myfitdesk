import { inBatches, punchesToEvents, type IngestEvent } from "./adms-ingest";
import {
  admsCommandReply,
  admsEndpoint,
  admsRecordLines,
  admsReply,
  admsTable,
  describeUploadLines,
  eventCounts,
  eventShapes,
  grantedPunches,
  operLogIds,
  classifyAdmsRequest,
  extractFacePhotos,
  firmwareFromInfo,
  firmwareFromInfoReply,
  deviceUserCount,
  hasUserMutation,
  parseAttlog,
  parseDeviceCmdResults,
  parseRtlog,
  queryRowPins,
  stripBiometricLines,
} from "./adms-protocol";

/**
 * eSSL / ZKTeco ADMS push receiver (Smart Access, Phase 1: attendance live).
 *
 * A device's Cloud Server Setting points at /iclock; its firmware calls
 * /iclock/cdata[.aspx], /iclock/getrequest[.aspx] and so on (see
 * adms-protocol.ts). The device identifies itself by serial number alone, so
 * the serial -> gym registry (biometric_devices, migration 0121) is the trust
 * boundary:
 *
 *   - a punch is ingested only for a LINKED device whose gym has Smart Access
 *     active; the gym is resolved from the serial, never from the request;
 *   - an unlinked or inactive device's punches are refused with 503 and not
 *     ingested, so the device keeps them and resends after it is linked (a
 *     plain "OK" would make it discard them);
 *   - handshakes and polls are always answered normally, so a device that is
 *     not linked yet stays connected;
 *   - a command is sent only when a poll comes from a linked, active device and
 *     the database hands one back (claim_next_biometric_command, migration
 *     0122). The command text is built in the database from fixed templates;
 *     nothing in a request can influence it.
 *
 * Biometric lines (templates, photos) are dropped by content before anything
 * else, whatever table they arrive in. The one log line per request carries
 * counts only: no enrollment IDs, no names, no payloads.
 *
 * The database is reached through `AdmsDb`, so the route can hand in the
 * service client and tests can hand in a fake.
 */

export type DeviceCheckin =
  | { linked: false }
  | { linked: true; integrationId: string; timezone: string; active: boolean };

export type IngestResult = { accepted: number; duplicates: number; failed: number };

/**
 * `batch`: further commands sent in the same reply, in order (0152). Only a new member's door
 * permission and scan ride along with their user creation, and only while a trial allows it.
 */
export type ClaimedCommand = { deviceCmdId: number; command: string; batch?: { deviceCmdId: number; command: string }[] };

export type AdmsDb = {
  /** Records the sighting. Throws when the database cannot be reached. */
  checkin(serial: string, firmware: string | null, advanceCoverage: boolean): Promise<DeviceCheckin>;
  /** Stores one batch of punches. Throws when the database cannot be reached. */
  ingest(integrationId: string, events: IngestEvent[]): Promise<IngestResult>;
  /** The device's next queued command, or null. Throws when the database cannot be reached. */
  claimCommand(serial: string): Promise<ClaimedCommand | null>;
  /** Records a device's result for a command it was sent. */
  completeCommand(serial: string, deviceCmdId: number, returnCode: number, detail: string): Promise<void>;
  /**
   * Records which language the device speaks ("acc" door-control, "att" attendance), from its
   * handshake, so the queue writes commands it understands. Throws when the database cannot be reached.
   */
  noteDialect(serial: string, dialect: "tna" | "acc"): Promise<void>;
  noteUserCount(serial: string, count: number): Promise<void>;
  stageInventory(serial: string, pins: string[], deviceCmdId: number | null): Promise<boolean>;
  invalidateInventory(serial: string): Promise<void>;
  /** Tells the ledger which enrollment IDs this device holds. */
  noteIds(serial: string, pins: string[], source?: "discovered" | "synced"): Promise<void>;
  /**
   * A face photo the device posted after an enrollment: becomes the member's profile picture
   * only when MyFitDesk asked for that face and the member has no picture. Throws when the
   * database or storage cannot be reached.
   */
  saveFacePhoto(integrationId: string, pin: string, jpeg: Buffer, serial: string): Promise<"saved" | "skipped">;
};

const MAX_BODY_BYTES = 1024 * 1024;
const POLL_SECONDS = 60;
const SERIAL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function text(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * Behind the relay's front desk a check-in every few seconds costs the app nothing, because the
 * relay answers the routine ones, so the relay says how often (1 to 30 seconds) in this header.
 * Reached any other way, or with anything else in the header, the gentle default stands.
 */
function pollSecondsFor(header: string | null): number {
  if (header === null || !/^\d{1,2}$/.test(header)) return POLL_SECONDS;
  const seconds = Number(header);
  return seconds >= 1 && seconds <= 30 ? seconds : POLL_SECONDS;
}

function log(entry: Record<string, unknown>) {
  console.log(`[essl-adms] ${JSON.stringify(entry)}`);
}

export async function handleAdmsRequest(request: Request, db: AdmsDb): Promise<Response> {
  const url = new URL(request.url);
  const endpoint = admsEndpoint(url.pathname);
  if (endpoint === null) return text("Not Found", 404);

  const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "";
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return text("Payload Too Large", 413);
  const rawBody = request.method === "POST" ? await request.text() : "";
  if (rawBody.length > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  const table = admsTable(url.searchParams);
  const kind = classifyAdmsRequest(request.method, endpoint, table, url.searchParams.get("type"));
  const { body, dropped } = stripBiometricLines(rawBody);
  const firmware = firmwareFromInfo(url.searchParams.get("INFO"));

  const entry: Record<string, unknown> = {
    kind,
    method: request.method,
    path: url.pathname,
    sn: serial,
    table,
    ua: request.headers.get("user-agent"),
    bytes: rawBody.length,
  };
  const pushver = url.searchParams.get("pushver");
  if (pushver) entry.pushver = pushver;
  // "acc" is the access-control dialect (AC Push), "att" the time-and-attendance one.
  const deviceType = url.searchParams.get("DeviceType");
  if (deviceType && /^[A-Za-z]{1,8}$/.test(deviceType)) entry.deviceType = deviceType.toLowerCase();
  if (dropped > 0) entry.biometricLinesDropped = dropped;
  const isDoorLog = kind === "access-event" || (kind === "upload" && table === "RTLOG");
  // What a device sends when a user is added or changed on it is not in the
  // protocol notes yet: log the shape of every upload that is not a punch (and
  // not a command result, which the database records), identifiers only. The AC dialect's
  // registration, query answers and door events are described by counts further down instead.
  // RTSTATE (door and sensor state) is volunteered every few seconds and names nobody: counted, not described.
  const describedElsewhere = kind === "registry" || kind === "query-result" || isDoorLog || table === "RTSTATE";
  if (request.method === "POST" && table !== "ATTLOG" && kind !== "command-result" && !describedElsewhere) {
    const sample = describeUploadLines(body);
    if (sample.length > 0) entry.sample = sample;
  }

  // A face photo, when the device sends one after an enrollment, can become the member's profile
  // picture. Only the photo is read; the template next to it never is. Never allowed to change what
  // the device is told, and a failure here is only noted in the log.
  if (request.method === "POST") {
    const photos = extractFacePhotos(rawBody);
    if (photos.length > 0) {
      entry.facePhotos = photos.length;
      try {
        const device = await db.checkin(serial, firmware, false);
        if (device.linked && device.active) {
          let saved = 0;
          for (const photo of photos) {
            const expectedPin = request.headers.get("x-essl-handback-pin");
            if (expectedPin && photo.pin !== expectedPin) continue;
            if ((await db.saveFacePhoto(device.integrationId, photo.pin, photo.jpeg, serial)) === "saved") saved++;
          }
          entry.facePhotosSaved = saved;
        }
      } catch (error) {
        entry.facePhotoError = error instanceof Error ? error.message.slice(0, 120) : "unknown";
      }
    }
  }

  // What the device is told is based on everything it sent, so it considers
  // every record delivered; only the non-biometric part is ever used.
  const pollSeconds = pollSecondsFor(request.headers.get("x-essl-front-desk"));
  const reply = admsReply(kind, serial, rawBody, pollSeconds);

  // The AC dialect's registration and session options need no database: the answer depends on the
  // serial alone, and nothing here may fail because the database is slow.
  if (kind === "registry" || kind === "session-options") {
    log(entry);
    return text(reply);
  }

  try {
    if (isDoorLog) {
      // Door events the device volunteers. Verified ones that name a person are attendance, the same
      // as a punch; the rest (refusals, door sensor rows) are only counted. Nothing identifying is logged.
      const events = parseRtlog(body);
      entry.records = admsRecordLines(rawBody).length;
      entry.events = events.length;
      entry.byEvent = eventCounts(events);
      entry.shapes = eventShapes(events);
      const punches = grantedPunches(events);
      entry.granted = punches.length;
      if (punches.length > 0) {
        const device = await db.checkin(serial, firmware, false);
        if (!device.linked || !device.active) {
          // Door events are not buffered the way punches are, so there is nothing to gain by refusing them.
          entry.outcome = device.linked ? "device-inactive" : "device-unlinked";
        } else {
          let accepted = 0;
          let duplicates = 0;
          let failed = 0;
          for (const batch of inBatches(punchesToEvents(punches, serial, device.timezone))) {
            const result = await db.ingest(device.integrationId, batch);
            accepted += result.accepted;
            duplicates += result.duplicates;
            failed += result.failed;
          }
          entry.outcome = "ingested";
          entry.accepted = accepted;
          entry.duplicates = duplicates;
          entry.failed = failed;
        }
      }
      log(entry);
      return text(kind === "access-event" ? "OK" : reply);
    }

    if (kind === "query-result") {
      // The rows a DATA QUERY asked for. Only the user table is read, and only the IDs in it, so the
      // allocator never hands out a number the device already holds.
      entry.records = admsRecordLines(rawBody).length;
      if (table === "USER") {
        const pins = queryRowPins(body);
        entry.syncedIds = pins.length;
        const rawId = url.searchParams.get("cmdid");
        const commandId = rawId && /^\d{1,15}$/.test(rawId) ? Number(rawId) : null;
        // An uncorrelated AC reply is discovery only; it cannot complete a read.
        for (let i = 0; i < Math.max(1, pins.length); i += 500) {
          const batch = pins.slice(i, i + 500);
          const staged = commandId !== null && await db.stageInventory(serial, batch, commandId);
          if (!staged && batch.length > 0) await db.noteIds(serial, batch, "discovered");
        }
      }
      log(entry);
      return text(reply);
    }

    if (kind === "upload" && table === "ATTLOG") {
      const punches = parseAttlog(body);
      entry.records = admsRecordLines(rawBody).length;
      entry.punches = punches.length;

      const device = await db.checkin(serial, firmware, false);
      if (!device.linked || !device.active) {
        entry.outcome = device.linked ? "device-inactive" : "device-unlinked";
        log(entry);
        // Not acknowledged: the device keeps its punches and resends them.
        return text("Service Unavailable", 503);
      }

      const events = punchesToEvents(punches, serial, device.timezone);
      let accepted = 0;
      let duplicates = 0;
      let failed = 0;
      for (const batch of inBatches(events)) {
        const result = await db.ingest(device.integrationId, batch);
        accepted += result.accepted;
        duplicates += result.duplicates;
        failed += result.failed;
      }
      entry.outcome = "ingested";
      entry.accepted = accepted;
      entry.duplicates = duplicates;
      entry.failed = failed;
      try {
        // Every ID the device names is taken, whether or not a member holds it
        // yet, so the allocator never hands it out.
        await db.noteIds(serial, [...new Set(punches.map((punch) => punch.pin))]);
      } catch {
        entry.noteIdsError = true;
      }
      log(entry);
      return text(reply);
    }

    if (kind === "upload") entry.records = admsRecordLines(rawBody).length;

    if (kind === "upload" && table === "OPERLOG") {
      const { discovered, synced } = operLogIds(body);
      if (hasUserMutation(body)) await db.invalidateInventory(serial);
      if (discovered.length > 0) {
        entry.discoveredIds = discovered.length;
        await db.noteIds(serial, discovered, "discovered");
      }
      if (synced.length > 0) {
        entry.syncedIds = synced.length;
        for (let i = 0; i < synced.length; i += 500) {
          const batch = synced.slice(i, i + 500);
          if (!await db.stageInventory(serial, batch, null)) await db.noteIds(serial, batch, "discovered");
        }
      }
    }

    if (kind === "command-result") {
      const results = parseDeviceCmdResults(body);
      entry.results = results.length;
      entry.resultCodes = results.map((result) => result.returnCode);
      // Some T&A terminals (including the eSSL X990) put INFO metadata on lines after the
      // ID/Return/CMD line. parseDeviceCmdResults deliberately keeps only that first, safe line
      // as command detail, so inspect the already biometric-stripped request body for UserCount.
      // MaxUserCount remains ignored by deviceUserCount: it is capacity, not inventory size.
      const infoCount = results.some((result) => /(?:^|&)CMD=INFO(?:&|$)/i.test(result.detail))
        ? deviceUserCount(null, body)
        : null;
      if (infoCount !== null) await db.noteUserCount(serial, infoCount);
      const reportedFirmware = firmwareFromInfoReply(body);
      if (reportedFirmware) {
        try {
          await db.checkin(serial, reportedFirmware, false);
        } catch {
          entry.firmwareCheckinError = true;
        }
      }
      for (const result of results) {
        await db.completeCommand(serial, result.deviceCmdId, result.returnCode, result.detail);
      }
    }

    if (kind === "handshake" || kind === "command-poll") {
      // A poll proves the device is online, so it also advances attendance
      // coverage. A database problem must not break the conversation with the
      // device: it still gets its normal reply.
      try {
        const device = await db.checkin(serial, firmware, kind === "command-poll");
        entry.linked = device.linked;
        if (device.linked && kind === "handshake") await db.invalidateInventory(serial);
        const count = deviceUserCount(url.searchParams.get("INFO"));
        if (device.linked && count !== null) await db.noteUserCount(serial, count);
        // The handshake says which language the device speaks, so the queue writes commands for it.
        // A device announcing something else (or nothing) is left as it was recorded.
        if (kind === "handshake" && device.linked && (entry.deviceType === "acc" || entry.deviceType === "att")) {
          try {
            await db.noteDialect(serial, entry.deviceType === "acc" ? "acc" : "tna");
          } catch {
            entry.dialectError = true;
          }
        }
        if (kind === "command-poll" && device.linked && device.active) {
          const command = await db.claimCommand(serial);
          if (command) {
            entry.commandSent = true;
            const extra = command.batch ?? [];
            if (extra.length > 0) entry.batched = extra.length + 1;
            log(entry);
            return text([command, ...extra].map((c) => admsCommandReply(c.deviceCmdId, c.command)).join(""));
          }
        }
      } catch (error) {
        entry.checkinError = error instanceof Error ? error.message.slice(0, 120) : "unknown";
      }
    }
  } catch (error) {
    // The database could not be reached while handling punches. Not
    // acknowledging them makes the device resend them later.
    entry.outcome = "error";
    entry.error = error instanceof Error ? error.message.slice(0, 120) : "unknown";
    log(entry);
    return text("Service Unavailable", 503);
  }

  log(entry);
  return text(reply);
}
