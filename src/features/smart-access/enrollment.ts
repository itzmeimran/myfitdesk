/**
 * eSSL enrollment IDs and the connector payload — validation shared by the
 * forms, server actions and webhook. Mirrors the database CHECK in 0113 so a
 * bad value gets a readable message instead of a constraint error.
 */

export const ENROLLMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

export type EnrollmentIdResult = { ok: true; value: string | null } | { ok: false; error: string };

/** Blank → null (no mapping). Otherwise trimmed and checked. Leading zeros
 * are kept as typed: the device may treat "0042" and "42" as different users. */
export function normalizeEnrollmentId(raw: unknown): EnrollmentIdResult {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "Enter the enrollment ID as text." };
  const value = raw.trim();
  if (value === "") return { ok: true, value: null };
  if (value.length > 32) return { ok: false, error: "Enrollment IDs are at most 32 characters." };
  if (!ENROLLMENT_ID_PATTERN.test(value)) {
    return { ok: false, error: "Use letters, numbers, - or _ only, starting with a letter or number." };
  }
  return { ok: true, value };
}

/** Maps a Postgres unique-violation on a mapping to a message a person at
 * the front desk can act on. */
export function enrollmentConflictMessage(error: { code?: string; message?: string } | null | undefined): string | null {
  if (!error || error.code !== "23505") return null;
  const message = error.message ?? "";
  if (message.includes("linked to a member")) return "That enrollment ID is already linked to a member at this gym.";
  if (message.includes("linked to a staff member")) return "That enrollment ID is already linked to a staff member at this gym.";
  if (message.includes("staff_biometric_enrollments_enrollment_key")) {
    return "That enrollment ID is already linked to another staff member at this gym.";
  }
  if (message.includes("staff_biometric_enrollments_staff_key")) {
    return "This person already has an enrollment ID. Edit it instead.";
  }
  if (message.includes("member_biometric_enrollments_enrollment_key")) {
    return "That enrollment ID is already linked to another member at this gym.";
  }
  if (message.includes("member_biometric_enrollments_member_key")) {
    return "This member already has an enrollment ID. Edit it instead.";
  }
  return null;
}

export const MAX_INGEST_EVENTS = 1000;

export type IngestPayload = {
  coveredUntil: string | null;
  events: { enrollment_id: string; timestamp: string; type?: string; device_id?: string; external_id?: string }[];
};

/** Shape-checks the connector's JSON before it reaches the database, which
 * re-validates every field anyway. */
export function parseIngestPayload(body: unknown): { ok: true; payload: IngestPayload } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Body must be a JSON object." };
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.events)) return { ok: false, error: "`events` must be an array." };
  if (record.events.length > MAX_INGEST_EVENTS) return { ok: false, error: `At most ${MAX_INGEST_EVENTS} events per request.` };
  let coveredUntil: string | null = null;
  if (record.covered_until !== undefined && record.covered_until !== null) {
    if (typeof record.covered_until !== "string" || Number.isNaN(Date.parse(record.covered_until))) {
      return { ok: false, error: "`covered_until` must be an ISO timestamp with a UTC offset." };
    }
    coveredUntil = record.covered_until;
  }
  const events: IngestPayload["events"] = [];
  for (const raw of record.events) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Every event must be an object." };
    const event = raw as Record<string, unknown>;
    const pick = (key: string) => (typeof event[key] === "string" ? (event[key] as string) : undefined);
    events.push({
      enrollment_id: pick("enrollment_id") ?? "",
      timestamp: pick("timestamp") ?? "",
      type: pick("type"),
      device_id: pick("device_id"),
      external_id: pick("external_id"),
    });
  }
  return { ok: true, payload: { coveredUntil, events } };
}
