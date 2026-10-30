import { isMissingFunctionError } from "@/core/db/missing-table";
import { createServiceClient } from "@/core/db/service-client";
import { memberAvatarKey, uploadMemberAvatar } from "@/core/storage/avatar-storage";
import { processAvatarImage } from "@/core/storage/process-avatar-image";
import { handleTrustedAdmsRequest, type TrustedAdmsDb } from "@/features/smart-access/adms-gateway";

/**
 * eSSL / ZKTeco ADMS push receiver (Smart Access). The protocol, the trust
 * rules and the reasons for each reply live in
 * features/smart-access/adms-receiver.ts; this file only supplies the database.
 *
 * It lives outside features/** because it needs the service client: a device
 * has no signed-in user. It is not in the proxy matcher (src/proxy.ts), so no
 * session or auth work runs, and it is not wrapped in withApiMonitoring.
 */

function serviceDb(): TrustedAdmsDb {
  const supabase = createServiceClient();
  return {
    async acceptRelayRequest(serial, nonce, sentAt) {
      const { data, error } = await supabase.rpc("accept_biometric_relay_request", {
        p_serial: serial, p_nonce: nonce, p_sent_at: sentAt,
      });
      if (error) throw new Error("Device request admission failed");
      return data;
    },
    async authorizeHandback(serial, pin, type, no) {
      const { data, error } = await supabase.rpc("prepare_biometric_handback_for_type", { p_serial: serial, p_pin: pin, p_bio_type: Number(type), p_no: no });
      if (error) throw new Error("Device enrollment authorization failed");
      return data ? { commandId: data.command_id, deviceCmdId: data.device_cmd_id } : null;
    },
    async validateHandback(serial, deviceCmdId) {
      const { data, error } = await supabase.rpc("validate_biometric_handback", { p_serial: serial, p_device_cmd_id: deviceCmdId });
      if (error) throw new Error("Device installation authorization failed");
      return data;
    },
    async reportOffline(serial) {
      // Before 0153 is applied the function is missing; the old 3-minute rule still shows the device offline.
      const { error } = await supabase.rpc("biometric_device_report_offline", { p_serial: serial });
      if (error && !isMissingFunctionError(error)) throw new Error(error.message);
    },
    async discover(serial) {
      // A linked serial is left exactly as it is: this is a question, not a sign the device is online.
      const { data: linked, error: lookupError } = await supabase.from("biometric_devices").select("id").eq("serial", serial).maybeSingle();
      if (lookupError) throw new Error(lookupError.message);
      if (linked) return true;
      // For a serial no gym has, check-in only records it as unclaimed and returns { linked: false }.
      const { error } = await supabase.rpc("biometric_device_checkin", { p_serial: serial, p_firmware: null, p_advance_coverage: false });
      if (error) throw new Error(error.message);
      return false;
    },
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
      // 0152 can hand a new member's door permission and scan over with their user creation.
      // Before 0152 is applied, the single-command claim is used exactly as before.
      const combined = await supabase.rpc("claim_biometric_command_batch", { p_serial: serial });
      if (combined.error && isMissingFunctionError(combined.error)) {
        const single = await supabase.rpc("claim_next_biometric_command", { p_serial: serial });
        if (single.error) throw new Error(single.error.message);
        return single.data ? { deviceCmdId: single.data.device_cmd_id, command: single.data.command } : null;
      }
      if (combined.error) throw new Error(combined.error.message);
      const data = combined.data;
      if (!data) return null;
      const batch = (data.batch ?? []).map((c) => ({ deviceCmdId: c.device_cmd_id, command: c.command }));
      return { deviceCmdId: data.device_cmd_id, command: data.command, batch };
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
    async noteDialect(serial, dialect) {
      const { error } = await supabase.rpc("biometric_device_note_dialect", { p_serial: serial, p_dialect: dialect });
      if (error) throw new Error(error.message);
    },
    async noteUserCount(serial, count) {
      const { error } = await supabase.rpc("biometric_note_user_count", { p_serial: serial, p_count: count });
      if (error) throw new Error(error.message);
    },
    async stageInventory(serial, pins, deviceCmdId) {
      const { data, error } = await supabase.rpc("record_biometric_inventory_ids", {
        p_serial: serial, p_pins: pins, p_device_cmd_id: deviceCmdId,
      });
      if (error) throw new Error(error.message);
      return data;
    },
    async invalidateInventory(serial) {
      const { error } = await supabase.rpc("invalidate_biometric_device_inventory", { p_serial: serial });
      if (error) throw new Error(error.message);
    },
    async noteIds(serial, pins, source = "discovered") {
      const { error } = await supabase.rpc("biometric_note_device_ids", { p_serial: serial, p_pins: pins, p_source: source });
      if (error) throw new Error(error.message);
    },
    async saveFacePhoto(integrationId, pin, jpeg, serial) {
      // The ledger names the person and the gym; nothing in the request does.
      const { data: holder, error: holderError } = await supabase
        .from("biometric_device_enrollments")
        .select("id, organization_id, member_id")
        .eq("integration_id", integrationId)
        .eq("device_serial", serial.toUpperCase())
        .eq("enrollment_id", pin)
        .eq("enabled", true)
        .maybeSingle();
      if (holderError) throw new Error(holderError.message);
      if (!holder?.member_id) return "skipped";

      // Only for a face MyFitDesk asked the device to enroll a moment ago: a photo that arrives for
      // anything else (someone added on the device itself, an old upload) is not used.
      const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const { data: asked, error: askedError } = await supabase
        .from("biometric_device_commands")
        .select("id")
        .eq("integration_id", integrationId)
        .eq("device_serial", serial.toUpperCase())
        .eq("device_enrollment_id", holder.id)
        .eq("enrollment_id", pin)
        .eq("kind", "enroll_face")
        .in("status", ["sent", "succeeded"])
        .gte("sent_at", since)
        .limit(1);
      if (askedError) throw new Error(askedError.message);
      if (!asked || asked.length === 0) return "skipped";

      // A member who already has a picture keeps it.
      const { data: member, error: memberError } = await supabase
        .from("members")
        .select("avatar_url, avatar_path")
        .eq("id", holder.member_id)
        .eq("organization_id", holder.organization_id)
        .is("deleted_at", null)
        .maybeSingle();
      if (memberError) throw new Error(memberError.message);
      if (!member || member.avatar_url || member.avatar_path) return "skipped";

      const processed = await processAvatarImage(jpeg);
      const key = memberAvatarKey(holder.organization_id, holder.member_id);

      // Claim the empty slot in one statement, so a picture added at the same moment is never overwritten.
      const { data: claimed, error: claimError } = await supabase
        .from("members")
        .update({ avatar_url: key, avatar_path: key })
        .eq("id", holder.member_id)
        .eq("organization_id", holder.organization_id)
        .is("avatar_url", null)
        .is("avatar_path", null)
        .select("id");
      if (claimError) throw new Error(claimError.message);
      if (!claimed || claimed.length === 0) return "skipped";

      const { error: uploadError } = await uploadMemberAvatar(supabase, key, processed.buffer, processed.contentType);
      if (uploadError) {
        // Nothing was stored: give the slot back rather than leave a picture that does not exist.
        await supabase
          .from("members")
          .update({ avatar_url: null, avatar_path: null })
          .eq("id", holder.member_id)
          .eq("organization_id", holder.organization_id)
          .eq("avatar_path", key);
        throw new Error(uploadError);
      }
      return "saved";
    },
  };
}

function handle(request: Request) {
  return handleTrustedAdmsRequest(request, process.env.ESSL_RELAY_SECRET, serviceDb);
}

export const GET = handle;
export const POST = handle;
