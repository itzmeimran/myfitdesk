"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { quoteOrFilterValue } from "@/core/db/or-filter";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { buildAttendance, resolveAttendanceRange, type AttendanceResult } from "./attendance-calendar";
import { buildStaffAttendance } from "./staff-attendance-calendar";
import { checkRateLimit } from "@/core/rate-limit";
import { enrollmentConflictMessage, normalizeEnrollmentId } from "./enrollment";
import { DEVICE_OFFLINE_MESSAGE, deviceCredentials, enrollmentErrorMessage, type CredentialKey, type EnrollmentPanelData } from "./enrollment-panel";
import { signalRelayDesk } from "./signal-relay-desk";
import {
  getMemberEnrollmentPanel,
  getSmartAccessState,
  listStaffPunchesForDay,
  loadMemberAttendanceInputs,
  loadStaffAttendanceInputs,
  listMemberEnrollmentDevices,
  type StaffDayPunches,
} from "./queries";

export type SmartAccessRequestState = { error: string | null; ok?: boolean };

const noteSchema = z.string().trim().max(500, "Keep the note under 500 characters.").nullish();

/** Owner asks MyFitDesk to activate Smart Access. Idempotent in the database. */
export async function requestSmartAccess(
  _prev: SmartAccessRequestState,
  formData: FormData,
): Promise<SmartAccessRequestState> {
  const parsed = noteSchema.safeParse(formData.get("note"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the note." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the gym owner can request Smart Access." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_smart_access", { p_org: ctx.organization.id, p_note: parsed.data || null });
  if (error) return { error: "Couldn't send your request. Please try again." };
  revalidatePath("/dashboard/smart-access");
  revalidatePath("/dashboard/settings");
  return { error: null, ok: true };
}

export async function cancelSmartAccessRequest(requestId: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(requestId).success) return { error: "Request not found." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the gym owner can cancel this request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_smart_access_request", { p_request_id: requestId });
  if (error) return { error: error.code === "22023" ? "Only a pending request can be cancelled." : "Couldn't cancel the request." };
  revalidatePath("/dashboard/smart-access");
  return { error: null };
}

export type EnrollmentState = { error: string | null; ok?: boolean; value?: string | null };

/** Link or change a member's eSSL enrollment ID. A blank value is refused
 * here — unlinking is its own, confirmed action. */
export async function setMemberEnrollment(_prev: EnrollmentState, formData: FormData): Promise<EnrollmentState> {
  const memberId = formData.get("memberId");
  if (typeof memberId !== "string" || !z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const normalized = normalizeEnrollmentId(formData.get("enrollmentId"));
  if (!normalized.ok) return { error: normalized.error };
  if (!normalized.value) return { error: "Enter the enrollment ID, or use Unlink to remove it." };

  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can change enrollment IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Smart Access isn't active for this gym." };

  const { data: existing } = await supabase
    .from("member_biometric_enrollments")
    .select("essl_enrollment_id")
    .eq("integration_id", state.integration.id)
    .eq("member_id", memberId)
    .maybeSingle();
  if (existing && existing.essl_enrollment_id !== normalized.value) {
    return { error: "A saved ID can't be edited directly. Remove the member from each device, wait for confirmation, then link the replacement ID." };
  }

  const { error } = await supabase
    .from("member_biometric_enrollments")
    .upsert(
      {
        organization_id: ctx.organization.id,
        member_id: memberId,
        integration_id: state.integration.id,
        essl_enrollment_id: normalized.value,
      },
      { onConflict: "integration_id,member_id" },
    );
  if (error) {
    return { error: enrollmentConflictMessage(error) ?? "Couldn't save the enrollment ID. Check you can manage this member." };
  }
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null, ok: true, value: normalized.value };
}

/** Removes the legacy gym-wide reference only after every device-scoped identity
 * has already been removed. Physical identities are removed from their own panel. */
export async function unlinkMemberEnrollment(memberId: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can change enrollment IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
  const { count: activeDeviceIds, error: identityError } = await supabase
    .from("biometric_device_enrollments")
    .select("id", { count: "exact", head: true })
    .eq("member_id", memberId)
    .eq("organization_id", ctx.organization.id)
    .or("enabled.eq.true,is_present.eq.true");
  if (identityError) return { error: "Couldn't check the linked devices. Try again." };
  if (activeDeviceIds) {
    return { error: "Remove this member from each device and wait for confirmation before unlinking the saved ID." };
  }
  const { error, count } = await supabase
    .from("member_biometric_enrollments")
    .delete({ count: "exact" })
    .eq("member_id", memberId)
    .eq("organization_id", ctx.organization.id);
  if (error) return { error: "Couldn't unlink the enrollment ID." };
  if (!count) return { error: "There was no enrollment ID to unlink." };
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null };
}

export type EnrollmentMemberChoice = { id: string; name: string; phone: string | null; memberCode: string };

/**
 * Members the owner can link a device ID to: gym-wide (a device may serve
 * several branches), name / phone / member ID, excluding people already
 * linked on the selected device. A different device has its own mapping.
 */
export async function searchMembersForEnrollment(query: string, deviceId?: string): Promise<EnrollmentMemberChoice[]> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return [];
  const trimmed = query.trim().replace(/%/g, "");
  if (!trimmed) return [];
  const quoted = quoteOrFilterValue(`%${trimmed}%`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("id, member_code, first_name, last_name, phone_e164")
    .eq("organization_id", ctx.organization.id)
    .is("deleted_at", null)
    .eq("status", "active")
    .or(`first_name.ilike.${quoted},last_name.ilike.${quoted},phone_e164.ilike.${quoted},member_code.ilike.${quoted}`)
    .limit(12);
  if (error || !data?.length) return [];

  const { data: linked } = deviceId && z.string().uuid().safeParse(deviceId).success
    ? await supabase.from("biometric_device_enrollments").select("member_id").eq("device_id", deviceId).eq("enabled", true)
    : { data: [] };
  const hasId = new Set((linked ?? []).map((row) => row.member_id));

  return data
    .filter((m) => !hasId.has(m.id))
    .slice(0, 8)
    .map((m) => ({
      id: m.id,
      memberCode: m.member_code,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      phone: m.phone_e164,
    }));
}

/**
 * Links an ID the device already holds (and the ledger lists as unassigned)
 * to a member. The same mapping row the Edit Member field writes, so the
 * ledger follows through its trigger and check-ins from this ID match the
 * member from now on. Earlier check-ins under the ID were not stored (the
 * receiver counted them as unmatched), so none are added.
 */
export async function linkUnassignedEnrollmentId(enrollmentId: string, memberId: string, deviceId?: string): Promise<{ error: string | null }> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the gym owner can link device IDs." };
  const result = await linkDeviceIdToMember(memberId, enrollmentId, deviceId);
  if (!result.error) revalidatePath("/dashboard/smart-access");
  return { error: result.error };
}

export type EnrollmentPanelResult = {
  error: string | null;
  panel?: EnrollmentPanelData;
  /** The command is committed; the UI can show it without waiting for five panel reads. */
  queuedCommandId?: string;
  /** Not a failure: the request is waiting on something MyFitDesk is doing (reading the device's users). */
  notice?: string;
};

/** Fresh panel data, for the panel's own polling while a device owes an answer. */
export async function getMemberEnrollmentPanelAction(memberId: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  await getSessionContext();
  const supabase = await createClient();
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

/**
 * Which of this member's devices are connected right now, and nothing else. The Enroll screen asks
 * this every few seconds so a device coming back online (or dropping off) shows without a refresh;
 * the full panel is far heavier than a single read of the device list. Returns null when it could
 * not be read, so the screen keeps what it already shows instead of flipping to offline.
 */
export async function getMemberDeviceStatusAction(memberId: string): Promise<Array<{ id: string; online: boolean }> | null> {
  if (!z.string().uuid().safeParse(memberId).success) return null;
  await getSessionContext();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_member_devices", { p_member_id: memberId });
  if (error) return null;
  return (data ?? []).map((d) => ({ id: d.id, online: d.online }));
}

/**
 * Links a number the device reported to the member it belongs to: the owner or staff
 * confirming "this is them". Only a number the device actually reported and nobody
 * holds can be linked here (the candidate list says which), and the mapping's own
 * unique keys refuse an ID or a member that is already taken. Returns the refreshed
 * panel so the member page shows the enrollment controls at once.
 */
export async function linkDeviceIdToMember(memberId: string, enrollmentId: string, deviceId?: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const normalized = normalizeEnrollmentId(enrollmentId);
  if (!normalized.ok || !normalized.value) return { error: "That number isn't valid." };
  if (deviceId && !z.string().uuid().safeParse(deviceId).success) return { error: "Choose a device." };
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can link device IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
  let selectedDevice = deviceId;
  if (!selectedDevice) {
    const { data: candidates, error } = await supabase.rpc("list_unassigned_device_enrollments", { p_member_id: memberId });
    if (error) return { error: "Couldn't read the device IDs. Try again." };
    const matches = (candidates ?? []).filter((c) => c.enrollment_id === normalized.value);
    if (matches.length !== 1) return { error: "Choose the device this ID belongs to before linking it." };
    selectedDevice = matches[0].device_id;
  }
  const { error } = await supabase.rpc("link_member_device_enrollment", {
    p_member_id: memberId, p_device_id: selectedDevice, p_enrollment_id: normalized.value,
  });
  if (error) return { error: enrollmentErrorMessage(error) };
  revalidatePath("/dashboard/smart-access");
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

/**
 * Starts a safe ID replacement on one device. The database disables this identity,
 * deletes only its scoped terminal user and requires the complete after-read to
 * match before the panel offers another ID. Other devices are untouched.
 */
export async function removeMemberDeviceEnrollment(memberId: string, deviceId: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success || !z.string().uuid().safeParse(deviceId).success) {
    return { error: "Member or device not found." };
  }
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can change device IDs." };
  // Removing access is an account-security action and remains available when billing is read-only.
  const supabase = await createClient();
  const device = await supabase.from("biometric_devices").select("serial").eq("id", deviceId).maybeSingle();
  const { error } = await supabase.rpc("remove_member_device_enrollment", {
    p_member_id: memberId,
    p_device_id: deviceId,
  });
  if (error) return { error: enrollmentErrorMessage(error) };
  const serial = device.data?.serial;
  if (serial) after(() => signalRelayDesk(serial));
  revalidatePath("/dashboard/smart-access");
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

const enrollRequestSchema = z.object({
  memberId: z.string().uuid(),
  credential: z.enum(["face", "fingerprint", "card"]),
  deviceId: z.string().uuid(),
});

/**
 * Asks a device to enroll a member's face, fingerprint or RFID card. The database builds
 * the device command itself (nothing here can supply one), allocates the
 * member an enrollment ID the first time, and creates the user on the device
 * first when it does not hold them yet.
 */
export async function requestMemberEnrollment(
  memberId: string,
  credential: CredentialKey,
  deviceId: string,
): Promise<EnrollmentPanelResult> {
  const parsed = enrollRequestSchema.safeParse({ memberId, credential, deviceId });
  if (!parsed.success) return { error: "Choose a device and try again." };
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can enroll members." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!(await checkRateLimit(`enroll:${ctx.organization.id}`, 30, 60_000))) {
    return { error: "That's a lot of requests. Wait a minute and try again." };
  }

  const supabase = await createClient();
  const request = {
    p_kind: parsed.data.credential === "face" ? "enroll_face" : "enroll_fingerprint",
    p_device_id: parsed.data.deviceId,
    p_member_id: parsed.data.memberId,
    p_finger_id: 0,
  } as const;
  // A face, fingerprint or card scan needs the member at the device, so a request for a device that
  // is not connected would only sit in the queue. Refuse it before anything is saved. A device list
  // that cannot be read does not block (the database still decides what is allowed).
  const offered = await listMemberEnrollmentDevices(supabase, parsed.data.memberId);
  const target = offered?.find((device) => device.id === parsed.data.deviceId);
  if (target && !deviceCredentials(target).includes(parsed.data.credential)) {
    return { error: "This device does not support that enrollment method." };
  }
  if (target?.remoteCardEnrollment === false && parsed.data.credential === "card") {
    return { error: "Add the RFID card from the terminal’s User Management menu." };
  }
  if (target && !target.online) return { error: DEVICE_OFFLINE_MESSAGE };
  const [queued, device] = await Promise.all([
    parsed.data.credential === "card"
      ? supabase.rpc("queue_card_enrollment", { p_device_id: parsed.data.deviceId, p_member_id: parsed.data.memberId })
      : supabase.rpc("queue_biometric_command", request),
    supabase.from("biometric_devices").select("serial, device_model").eq("id", parsed.data.deviceId).maybeSingle(),
  ]);
  let { data: commandId, error } = queued;
  if (parsed.data.credential !== "card" && error?.code === "23505") {
    // The owner can explicitly retry an attempt that the device has not finished in two minutes.
    // On databases without 0140 this returns the original safe duplicate error.
    const retried = await supabase.rpc("retry_stale_biometric_enrollment", request);
    if (!retried.error) { commandId = retried.data; error = null; }
    else if (retried.error.code !== "PGRST202") error = retried.error;
  }
  if (error?.code === "55000") {
    // MyFitDesk has not read this device's users yet, so it cannot pick a number nobody on
    // it holds. Ask the device for them now (read-only); a second request while one is
    // already waiting is fine, and the caller tries the enrollment again in a moment.
    const sync = await supabase.rpc("queue_biometric_command", { p_kind: "sync_users", p_device_id: parsed.data.deviceId });
    const syncSerial = device.data?.serial;
    if (!sync.error && syncSerial) after(() => signalRelayDesk(syncSerial));
    return {
      error: null,
      notice: "Reading the users on the device first, so this member gets a number nobody else has. It starts by itself in about a minute.",
      panel: await getMemberEnrollmentPanel(supabase, parsed.data.memberId),
    };
  }
  if (error?.code === "22023" && error.message === "This firmware needs a verified workflow or a trial for this member.") {
    return {
      error: device.data?.device_model === "Zkteco K45 Pro" && parsed.data.credential === "fingerprint"
        ? "The K45 Pro needs a confirmed member ID on the terminal for remote fingerprint enrollment. Check the member’s ID on the terminal, or choose another device."
        : "Remote enrollment on this device needs firmware verification. Choose another device or contact MyFitDesk support.",
    };
  }
  if (error) return { error: enrollmentErrorMessage(error) };
  // Wake the device right after answering. The database also signals when the command is saved, so
  // the screen never waits on this call (it can take up to 1.5 seconds).
  const serial = device.data?.serial;
  if (serial) after(() => signalRelayDesk(serial));
  return { error: null, queuedCommandId: commandId ?? undefined };
}

/**
 * Asks for the device's users to be read in the background, if they have not been read in the
 * last 12 hours. Called when a member's panel opens, so the read is already done by the time
 * someone presses enroll. Best effort: it never fails the page and returns nothing.
 */
export async function prepareDeviceForEnrollment(deviceId: string): Promise<void> {
  if (!z.string().uuid().safeParse(deviceId).success) return;
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return;
  const supabase = await createClient();
  await supabase.rpc("prepare_device_for_enrollment", { p_device_id: deviceId });
}

/**
 * Starts reading the door device's users for a member who has just been saved, while their
 * membership and payment are still being written. The read takes a few seconds and has to be
 * recent before anyone can enroll, so doing it here means it overlaps with the save instead of
 * starting only after the "member added" screen appears. Best effort: it never fails the save.
 * Only online devices are asked, and a read that is already fresh or already waiting is reused by
 * the database, so calling this for every new member costs nothing when the device was just read.
 */
export async function prepareDeviceForNewMember(memberId: string): Promise<void> {
  if (!z.string().uuid().safeParse(memberId).success) return;
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_member_devices", { p_member_id: memberId });
  if (error || !data?.length) return;
  await Promise.all(
    data.filter((d) => d.online).map((d) => supabase.rpc("prepare_device_for_enrollment", { p_device_id: d.id })),
  );
}

/** Keep a renewal's read-only device inventory warm while its payment form is open.
 * Dispatch still requires its own counted, current inventory and identity checks. */
export async function prepareMemberDevicesForRenewal(memberId: string): Promise<void> {
  if (!z.string().uuid().safeParse(memberId).success) return;
  const ctx = await getSessionContext();
  if (ctx.role === "trainer" || !ctx.paymentPermissions.canRecord) return;
  const supabase = await createClient();
  const { data: links, error: linkError } = await supabase.from("biometric_device_enrollments")
    .select("device_id, device_serial")
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", memberId)
    .eq("enabled", true)
    .eq("is_present", true);
  if (linkError || !links?.length) return;
  const deviceIds = [...new Set(links.map((link) => link.device_id))];
  // Device rows are owner-only under RLS. Staff can still ask the existing
  // branch-checked RPC to prepare each device once its inventory is stale.
  const { data: devices, error: deviceError } = await supabase.from("biometric_devices")
    .select("id, serial, users_synced_at")
    .eq("organization_id", ctx.organization.id)
    .eq("status", "active")
    .in("id", deviceIds);
  if (deviceError) return;
  if (!devices?.length) {
    await Promise.all(links.map(async (link) => {
      const { data, error } = await supabase.rpc("prepare_device_for_enrollment", { p_device_id: link.device_id });
      if (!error && data) {
        if (link.device_serial) await signalRelayDesk(link.device_serial);
      }
    }));
    return;
  }
  const refreshBefore = Date.now() - 3 * 60_000;
  await Promise.all(devices.filter((device) => !device.users_synced_at || !(Date.parse(device.users_synced_at) >= refreshBefore))
    .map(async (device) => {
      // The RPC checks Smart Access, role, branch and device status again. It
      // deduplicates an in-flight read and backs off after a recent failure.
      const { data, error } = await supabase.rpc("queue_biometric_command", {
        p_kind: "sync_users", p_device_id: device.id,
      });
      if (!error && data) await signalRelayDesk(device.serial);
    }));
}

/** Retry a membership access update only for this member's confirmed device identity. */
export async function syncMemberDoorAccess(memberId: string, deviceId: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success || !z.string().uuid().safeParse(deviceId).success) return { error: "Choose a device and try again." };
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can update door access." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!(await checkRateLimit(`door-sync:${ctx.organization.id}`, 30, 60_000))) return { error: "Wait a minute and try again." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reconcile_member_door_access", { p_member_id: memberId, p_device_id: deviceId });
  if (error) return { error: enrollmentErrorMessage(error) };
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

/** Withdraws an enrollment the device has not picked up yet. */
export async function cancelMemberEnrollment(memberId: string, commandId: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success || !z.string().uuid().safeParse(commandId).success) {
    return { error: "Command not found." };
  }
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can change enrollments." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_biometric_command", { p_command_id: commandId });
  if (error) return { error: enrollmentErrorMessage(error) };
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

export type MemberAttendanceResult = { error: string | null; attendance?: AttendanceResult; todayIso?: string };

/** The calendar for one member and range, classified server-side. */
export async function getMemberAttendance(
  memberId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<MemberAttendanceResult> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Attendance tracking isn't active for this gym." };

  const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const todayIso = todayIsoInTimeZone(timeZone);
  const range = resolveAttendanceRange(fromIso, toIso, todayIso);
  try {
    const inputs = await loadMemberAttendanceInputs(supabase, {
      memberId,
      integrationId: state.integration.id,
      fromIso: range.fromIso,
      toIso: range.toIso,
      timeZone,
    });
    const attendance = buildAttendance({
      ...range,
      todayIso,
      timeZone,
      ...inputs,
      coveredUntil: state.integration.lastSuccessfulSyncAt,
    });
    return { error: null, attendance, todayIso };
  } catch (error) {
    console.error("attendance load failed", error instanceof Error ? error.message : error);
    return { error: "Couldn't load attendance. Try again in a moment." };
  }
}

export type StaffAttendanceMonthResult = { error: string | null; attendance?: AttendanceResult; todayIso?: string };

/**
 * One team member's calendar for a range, classified server-side with the member calendar's own rules
 * (staff-attendance-calendar.ts). An owner may ask for anyone; everyone else only for themselves, which RLS
 * enforces: a colleague's row and punches are simply not readable.
 */
export async function getStaffAttendance(
  staffMembershipId: string,
  fromIso: string | null,
  toIso: string | null,
): Promise<StaffAttendanceMonthResult> {
  if (!z.string().uuid().safeParse(staffMembershipId).success) return { error: "Team member not found." };
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Attendance tracking isn't active for this gym." };

  const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const todayIso = todayIsoInTimeZone(timeZone);
  const range = resolveAttendanceRange(fromIso, toIso, todayIso);
  try {
    const inputs = await loadStaffAttendanceInputs(supabase, {
      staffMembershipId,
      integrationId: state.integration.id,
      fromIso: range.fromIso,
      toIso: range.toIso,
      timeZone,
    });
    if (!inputs) return { error: "Team member not found." };
    const attendance = buildStaffAttendance({
      ...range,
      todayIso,
      timeZone,
      ...inputs,
      coveredUntil: state.integration.lastSuccessfulSyncAt,
    });
    return { error: null, attendance, todayIso };
  } catch (error) {
    console.error("staff attendance load failed", error instanceof Error ? error.message : error);
    return { error: "Couldn't load attendance. Try again in a moment." };
  }
}

/** Link or change a staff member's eSSL enrollment ID. Owner only. */
export async function setStaffEnrollment(_prev: EnrollmentState, formData: FormData): Promise<EnrollmentState> {
  const membershipId = formData.get("membershipId");
  if (typeof membershipId !== "string" || !z.string().uuid().safeParse(membershipId).success) return { error: "Team member not found." };
  const normalized = normalizeEnrollmentId(formData.get("enrollmentId"));
  if (!normalized.ok) return { error: normalized.error };
  if (!normalized.value) return { error: "Enter the enrollment ID, or use Unlink to remove it." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the owner can change enrollment IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Smart Access isn't active for this gym." };

  const deviceId = formData.get("deviceId");
  if (typeof deviceId !== "string" || !z.string().uuid().safeParse(deviceId).success) return { error: "Choose the device this ID belongs to." };
  const { error } = await supabase.rpc("link_staff_device_enrollment", {
    p_membership_id: membershipId, p_device_id: deviceId, p_enrollment_id: normalized.value,
  });
  if (error) return { error: enrollmentErrorMessage(error) };
  revalidatePath("/dashboard/staff");
  return { error: null, ok: true, value: normalized.value };
}

/** Removes the MyFitDesk mapping only; the device is never touched. */
export async function unlinkStaffEnrollment(membershipId: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(membershipId).success) return { error: "Team member not found." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the owner can change enrollment IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
  const { error, count } = await supabase
    .from("staff_biometric_enrollments")
    .delete({ count: "exact" })
    .eq("staff_membership_id", membershipId)
    .eq("organization_id", ctx.organization.id);
  if (error) return { error: "Couldn't unlink the enrollment ID." };
  if (!count) return { error: "There was no enrollment ID to unlink." };
  revalidatePath("/dashboard/staff");
  return { error: null };
}

export type StaffAttendanceDayResult = { error: string | null; dayIso?: string; timeZone?: string; people?: StaffDayPunches[] };

/** One day of staff punches. Owner sees everyone (RLS); others only themselves. */
export async function getStaffAttendanceDay(dayIso: string | null): Promise<StaffAttendanceDayResult> {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active) return { error: "Attendance tracking isn't active for this gym." };
  const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  const todayIso = todayIsoInTimeZone(timeZone);
  const valid = typeof dayIso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dayIso) && dayIso <= todayIso;
  const day = valid ? (dayIso as string) : todayIso;
  const people = await listStaffPunchesForDay(supabase, ctx.organization.id, day, timeZone);
  return { error: null, dayIso: day, timeZone, people };
}

/** Device choices and local IDs for the owner's staff-link form. */
export async function getStaffDeviceEnrollmentOptions(membershipId: string): Promise<{ id: string; label: string; enrollmentId: string | null }[]> {
  if (!z.string().uuid().safeParse(membershipId).success) return [];
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return [];
  const supabase = await createClient();
  const [devices, identities] = await Promise.all([
    supabase.from("biometric_devices").select("id, label, serial").eq("organization_id", ctx.organization.id).eq("status", "active"),
    supabase.from("biometric_device_enrollments").select("device_id, enrollment_id").eq("staff_membership_id", membershipId).eq("enabled", true),
  ]);
  if (devices.error || identities.error) return [];
  return (devices.data ?? []).map((d) => ({ id: d.id, label: d.label ?? ("Device " + d.serial.slice(-4)),
    enrollmentId: (identities.data ?? []).find((e) => e.device_id === d.id)?.enrollment_id ?? null }));
}
