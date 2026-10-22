"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { quoteOrFilterValue } from "@/core/db/or-filter";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { buildAttendance, resolveAttendanceRange, type AttendanceResult } from "./attendance-calendar";
import { checkRateLimit } from "@/core/rate-limit";
import { enrollmentConflictMessage, normalizeEnrollmentId } from "./enrollment";
import { enrollmentErrorMessage, type CredentialKey, type EnrollmentPanelData } from "./enrollment-panel";
import {
  getMemberEnrollmentPanel,
  getSmartAccessState,
  listStaffPunchesForDay,
  loadMemberAttendanceInputs,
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

/** Removes the MyFitDesk mapping only. The person's enrollment on the eSSL
 * device itself is never touched. */
export async function unlinkMemberEnrollment(memberId: string): Promise<{ error: string | null }> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can change enrollment IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const supabase = await createClient();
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
 * several branches), name / phone / member ID, and only people who do not
 * already have an ID, since a second link would be refused anyway.
 */
export async function searchMembersForEnrollment(query: string): Promise<EnrollmentMemberChoice[]> {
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

  const { data: linked } = await supabase
    .from("member_biometric_enrollments")
    .select("member_id")
    .in("member_id", data.map((m) => m.id));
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
export async function linkUnassignedEnrollmentId(enrollmentId: string, memberId: string): Promise<{ error: string | null }> {
  const normalized = normalizeEnrollmentId(enrollmentId);
  if (!normalized.ok || !normalized.value) return { error: "That ID isn't valid." };
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Choose a member." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the gym owner can link device IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Smart Access isn't active for this gym." };

  const { data: ledger } = await supabase
    .from("biometric_enrollment_ids")
    .select("holder")
    .eq("integration_id", state.integration.id)
    .eq("enrollment_id", normalized.value)
    .maybeSingle();
  if (!ledger) return { error: "That ID isn't on the list any more. Refresh the page." };
  if (ledger.holder !== "unassigned") return { error: "That ID is already linked to someone. Refresh the page." };

  const { data: member } = await supabase
    .from("members")
    .select("id")
    .eq("id", memberId)
    .eq("organization_id", ctx.organization.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!member) return { error: "Member not found." };

  const { error } = await supabase.from("member_biometric_enrollments").insert({
    organization_id: ctx.organization.id,
    member_id: memberId,
    integration_id: state.integration.id,
    essl_enrollment_id: normalized.value,
  });
  if (error) {
    return { error: enrollmentConflictMessage(error) ?? "Couldn't link the ID. Check you can manage this member." };
  }
  revalidatePath("/dashboard/smart-access");
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null };
}

export type EnrollmentPanelResult = {
  error: string | null;
  panel?: EnrollmentPanelData;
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
 * Links a number the device reported to the member it belongs to: the owner or staff
 * confirming "this is them". Only a number the device actually reported and nobody
 * holds can be linked here (the candidate list says which), and the mapping's own
 * unique keys refuse an ID or a member that is already taken. Returns the refreshed
 * panel so the member page shows the enrollment controls at once.
 */
export async function linkDeviceIdToMember(memberId: string, enrollmentId: string): Promise<EnrollmentPanelResult> {
  if (!z.string().uuid().safeParse(memberId).success) return { error: "Member not found." };
  const normalized = normalizeEnrollmentId(enrollmentId);
  if (!normalized.ok || !normalized.value) return { error: "That number isn't valid." };

  const ctx = await getSessionContext();
  if (ctx.role === "trainer") return { error: "Only owners and staff can link device IDs." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  if (!state.active || !state.integration) return { error: "Smart Access isn't active for this gym." };

  const { data: candidates } = await supabase.rpc("list_device_id_candidates", { p_member_id: memberId });
  if (!(candidates ?? []).some((c) => c.enrollment_id === normalized.value)) {
    return { error: "That number isn't on the list any more. Check again and pick it from the list." };
  }

  const { error } = await supabase.from("member_biometric_enrollments").insert({
    organization_id: ctx.organization.id,
    member_id: memberId,
    integration_id: state.integration.id,
    essl_enrollment_id: normalized.value,
  });
  if (error) {
    return { error: enrollmentConflictMessage(error) ?? "Couldn't link the number. Check you can manage this member." };
  }
  revalidatePath(`/dashboard/members/${memberId}`);
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, memberId) };
}

const enrollRequestSchema = z.object({
  memberId: z.string().uuid(),
  credential: z.enum(["face", "fingerprint"]),
  deviceId: z.string().uuid(),
});

/**
 * Asks a device to enroll a member's face or fingerprint. The database builds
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
  const { error } = await supabase.rpc("queue_biometric_command", {
    p_kind: parsed.data.credential === "face" ? "enroll_face" : "enroll_fingerprint",
    p_device_id: parsed.data.deviceId,
    p_member_id: parsed.data.memberId,
    p_finger_id: 0,
  });
  if (error?.code === "55000") {
    // MyFitDesk has not read this device's users yet, so it cannot pick a number nobody on
    // it holds. Ask the device for them now (read-only); a second request while one is
    // already waiting is fine, and the caller tries the enrollment again in a moment.
    await supabase.rpc("queue_biometric_command", { p_kind: "sync_users", p_device_id: parsed.data.deviceId });
    return {
      error: null,
      notice: "Reading the users on the device first, so this member gets a number nobody else has. It starts by itself in about a minute.",
      panel: await getMemberEnrollmentPanel(supabase, parsed.data.memberId),
    };
  }
  if (error) return { error: enrollmentErrorMessage(error) };
  return { error: null, panel: await getMemberEnrollmentPanel(supabase, parsed.data.memberId) };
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

  const { error } = await supabase.from("staff_biometric_enrollments").upsert(
    {
      organization_id: ctx.organization.id,
      staff_membership_id: membershipId,
      integration_id: state.integration.id,
      essl_enrollment_id: normalized.value,
    },
    { onConflict: "integration_id,staff_membership_id" },
  );
  if (error) return { error: enrollmentConflictMessage(error) ?? "Couldn't save the enrollment ID." };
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
