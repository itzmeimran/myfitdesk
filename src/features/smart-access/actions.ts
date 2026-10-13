"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { buildAttendance, resolveAttendanceRange, type AttendanceResult } from "./attendance-calendar";
import { enrollmentConflictMessage, normalizeEnrollmentId } from "./enrollment";
import { getSmartAccessState, listStaffPunchesForDay, loadMemberAttendanceInputs, type StaffDayPunches } from "./queries";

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
