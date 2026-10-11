import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withApiMonitoring, noteApiOrganization } from "@/core/perf/api-monitor";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { parseIngestPayload } from "@/features/smart-access/enrollment";

/**
 * Attendance from a gym's eSSL connector (Smart Access, migration 0113).
 *
 * Authentication: `Authorization: Bearer <ingest token>`. The token is issued
 * once per integration by a platform admin; only its SHA-256 is stored, and
 * the integration (and therefore the gym) is resolved FROM the token, never
 * from anything in the body. An organization id in the payload is ignored.
 *
 * Body (normalised, provider-neutral — see SMART-ACCESS.md):
 *   { "covered_until": "<ISO with offset>", "events": [
 *       { "enrollment_id": "1042", "timestamp": "2026-10-11T06:31:00+05:30",
 *         "type": "check_in", "device_id": "SN123", "external_id": "..." } ] }
 *
 * Replays are safe: events are deduplicated in the database. The ingest
 * function refuses everything unless the integration is enabled and the gym
 * is entitled, so a downgraded gym's connector gets 409 and writes nothing.
 * This route never sends anything to a device.
 */
async function handlePOST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token.length < 32 || token.length > 200) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");

  const supabase = createServiceClient();
  const { data: credential, error: lookupError } = await supabase
    .from("biometric_integration_credentials")
    .select("integration_id, organization_id")
    .eq("token_hash", tokenHash)
    .maybeSingle();
  if (lookupError) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!credential) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  noteApiOrganization(credential.organization_id);

  if (!(await checkRateLimit(`essl-ingest:${credential.integration_id}`, 120, 60_000))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const parsed = parseIngestPayload(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await supabase.rpc("ingest_biometric_attendance", {
    p_integration_id: credential.integration_id,
    p_events: parsed.payload.events,
    p_covered_until: parsed.payload.coveredUntil,
  });
  if (error) {
    if (error.code === "P0001") return NextResponse.json({ error: "integration_inactive" }, { status: 409 });
    if (error.code === "22023") return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("essl ingest failed", error.message);
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  return NextResponse.json(data, { status: 200 });
}

export const POST = withApiMonitoring(handlePOST);
