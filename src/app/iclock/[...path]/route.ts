import { createServiceClient } from "@/core/db/service-client";
import { handleAdmsRequest, type AdmsDb } from "@/features/smart-access/adms-receiver";

/**
 * eSSL / ZKTeco ADMS push receiver (Smart Access). The protocol, the trust
 * rules and the reasons for each reply live in
 * features/smart-access/adms-receiver.ts; this file only supplies the database.
 *
 * It lives outside features/** because it needs the service client: a device
 * has no signed-in user. It is not in the proxy matcher (src/proxy.ts), so no
 * session or auth work runs, and it is not wrapped in withApiMonitoring.
 */

function serviceDb(): AdmsDb {
  const supabase = createServiceClient();
  return {
    async checkin(serial, firmware, advanceCoverage) {
      const { data, error } = await supabase.rpc("biometric_device_checkin", {
        p_serial: serial,
        p_firmware: firmware,
        p_advance_coverage: advanceCoverage,
      });
      if (error) throw new Error(error.message);
      if (!data.linked) return { linked: false };
      return {
        linked: true,
        integrationId: data.integration_id,
        timezone: data.timezone,
        active: data.active,
      };
    },
    async ingest(integrationId, events) {
      const { data, error } = await supabase.rpc("ingest_biometric_attendance", {
        p_integration_id: integrationId,
        p_events: events,
        p_covered_until: null,
      });
      if (error) throw new Error(error.message);
      return { accepted: data.accepted, duplicates: data.duplicates, failed: data.failed };
    },
    async claimCommand(serial) {
      const { data, error } = await supabase.rpc("claim_next_biometric_command", { p_serial: serial });
      if (error) throw new Error(error.message);
      if (!data) return null;
      return { deviceCmdId: data.device_cmd_id, command: data.command };
    },
    async completeCommand(serial, deviceCmdId, returnCode, detail) {
      const { error } = await supabase.rpc("complete_biometric_command", {
        p_serial: serial,
        p_device_cmd_id: deviceCmdId,
        p_return_code: returnCode,
        p_detail: detail,
      });
      if (error) throw new Error(error.message);
    },
    async noteIds(serial, pins, source = "discovered") {
      const { error } = await supabase.rpc("biometric_note_device_ids", { p_serial: serial, p_pins: pins, p_source: source });
      if (error) throw new Error(error.message);
    },
  };
}

function handle(request: Request) {
  return handleAdmsRequest(request, serviceDb());
}

export const GET = handle;
export const POST = handle;
