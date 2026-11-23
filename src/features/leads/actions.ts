"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { retryTransientWrite } from "@/core/db/query-retry";
import { toE164 } from "@/core/phone/normalize";
import { emailField, labelField, lineField, phoneField } from "@/core/validation/limits";
import { findLeadDuplicate, type LeadDuplicateMatch } from "./queries";
import { logLeadActivity } from "./log-activity";
import { LEAD_STATUS_LABEL, LOST_REASONS, lostReasonLabel, type LostReasonValue } from "./labels";
import { setWhatsAppContactPreference } from "@/features/whatsapp/contact-preferences";
import { WHATSAPP_PERMISSION_STATUSES } from "@/features/whatsapp/permission-status";

const LEAD_SOURCES = [
  "walk_in",
  "instagram",
  "facebook",
  "website",
  "whatsapp",
  "referral",
  "advertisement",
  "other",
] as const;
const LEAD_STATUSES = ["new", "contacted", "follow_up", "trial", "converted", "lost"] as const;
const LOST_REASON_VALUES = LOST_REASONS.map((r) => r.value) as [LostReasonValue, ...LostReasonValue[]];

function requireOwnerOrStaff(role: string): string | null {
  return role === "owner" || role === "staff" ? null : "Only an owner or staff member can manage leads.";
}

// A lead can't be followed up on at all without a way to reach them, and
// email is easy to mistype/abandon (no OTP-style verification anywhere in
// this flow) while a mobile number is how every actual follow-up in this
// app happens (call/WhatsApp/SMS reminders). Mobile is therefore mandatory;
// email stays optional on top of it. This is form-level only, not a DB
// constraint — existing rows created before this rule existed keep
// whatever phone/email they already have, no backfill needed.
const leadSchema = z.object({
  name: labelField("Name this lead."),
  phone: phoneField("Enter a mobile number — a lead can't be followed up without one."),
  email: z.union([emailField(), z.literal("")]).optional(),
  age: z.coerce.number().int().min(1).max(119).nullish(),
  gender: z.enum(["male", "female", "other"]).nullish(),
  source: z.enum(LEAD_SOURCES),
  interestedPlanId: z.string().uuid().nullish(),
  interestedService: lineField(120).optional(),
  assignedStaffId: z.string().uuid().nullish(),
  expectedJoiningDate: z.string().nullish(),
  followUpDate: z.string().nullish(),
  notes: lineField(500).optional(),
  referredByMemberId: z.string().uuid().nullish(),
  referredByName: lineField(120).optional(),
});

export type LeadDuplicateWarning = LeadDuplicateMatch;
export type LeadFormState = { error: string | null; duplicate?: LeadDuplicateWarning | null };

export async function createLead(_prev: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const parsed = leadSchema.safeParse({
    name: formData.get("name"),
    phone: formData.get("phone"),
    email: formData.get("email") || "",
    age: formData.get("age") || null,
    gender: formData.get("gender") || null,
    source: formData.get("source"),
    interestedPlanId: formData.get("interestedPlanId") || null,
    interestedService: formData.get("interestedService") || undefined,
    assignedStaffId: formData.get("assignedStaffId") || null,
    expectedJoiningDate: formData.get("expectedJoiningDate") || null,
    followUpDate: formData.get("followUpDate") || null,
    notes: formData.get("notes") || undefined,
    referredByMemberId: formData.get("referredByMemberId") || null,
    referredByName: formData.get("referredByName") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  // Mandatory (leadSchema's `phoneField` already refused an empty value),
  // so this is a format check, not a presence check.
  const phoneE164 = toE164(parsed.data.phone.trim());
  if (!phoneE164) return { error: "That doesn't look like a valid mobile number." };
  const email = parsed.data.email?.trim() || null;

  // Everything from here on talks to Supabase, which — as documented
  // extensively elsewhere in this app (core/db/retryable-error.ts,
  // core/db/query-retry.ts) — occasionally fails for purely transient
  // reasons (a clock-skew JWT rejection, a cold-start connection blip).
  // `createLead` is bound through useActionState to a plain <form action>,
  // which has no client-side try/catch of its own — an uncaught throw here
  // (including from getSessionContext()) bubbles straight to
  // dashboard/error.tsx, which resets the whole page and discards whatever
  // the person had typed. Catching it here and returning a normal
  // `{ error }` instead is what makes a transient blip show as "try again"
  // in the form rather than "the page reloaded and my lead is gone".
  try {
    const ctx = await getSessionContext();
    const billingError = billingWriteError(ctx);
    if (billingError) return { error: billingError };
    if (!ctx.currentBranch) return { error: "No branch selected." };
    const roleError = requireOwnerOrStaff(ctx.role);
    if (roleError) return { error: roleError };

    const supabase = await createClient();

    // Phase 8: warn before creating a duplicate, unless the caller has
    // already seen the warning and chosen to proceed anyway
    // (`confirmDuplicate`). This runs server-side regardless of what the
    // frontend does, so it can't be skipped by posting directly.
    const confirmDuplicate = formData.get("confirmDuplicate") === "1";
    if (!confirmDuplicate) {
      const duplicate = await findLeadDuplicate(supabase, ctx.organization.id, { phoneE164, email });
      if (duplicate) return { error: null, duplicate };
    }

    const { data, error } = await retryTransientWrite(
      () =>
        supabase
          .from("leads")
          .insert({
            organization_id: ctx.organization.id,
            branch_id: ctx.currentBranch!.id,
            name: parsed.data.name,
            phone_e164: phoneE164,
            email,
            age: parsed.data.age ?? null,
            gender: parsed.data.gender ?? null,
            source: parsed.data.source,
            interested_plan_id: parsed.data.interestedPlanId || null,
            interested_service: parsed.data.interestedService || null,
            assigned_staff_id: parsed.data.assignedStaffId || null,
            expected_joining_date: parsed.data.expectedJoiningDate || null,
            follow_up_date: parsed.data.followUpDate || null,
            notes: parsed.data.notes || null,
            referred_by_member_id: parsed.data.referredByMemberId || null,
            referred_by_name: parsed.data.referredByName || null,
            created_by: ctx.userId,
          })
          .select("id")
          .single(),
      "leads: createLead insert",
    );

    if (error) {
      return { error: `Couldn't add this lead: ${error.message}` };
    }

    await logLeadActivity(supabase, {
      organizationId: ctx.organization.id,
      branchId: ctx.currentBranch.id,
      leadId: data.id,
      activityType: "created",
      description: "Lead created",
      createdBy: ctx.userId,
    });

    revalidatePath("/dashboard/leads");
    return { error: null };
  } catch (err) {
    // A redirect()/notFound() thrown by getSessionContext (e.g. mid-onboarding,
    // a forced password reset) must keep propagating untouched — only an
    // unexpected failure should be turned into a friendly form error.
    unstable_rethrow(err);
    console.error("[leads] createLead failed unexpectedly", err);
    return { error: "Something went wrong saving this lead. Please try again." };
  }
}

const updateLeadSchema = leadSchema.and(z.object({
  leadId: z.string().uuid(),
  whatsappPermissionStatus: z.enum(WHATSAPP_PERMISSION_STATUSES),
}));

export async function updateLead(_prev: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const parsed = updateLeadSchema.safeParse({
    leadId: formData.get("leadId"),
    name: formData.get("name"),
    phone: formData.get("phone"),
    email: formData.get("email") || "",
    age: formData.get("age") || null,
    gender: formData.get("gender") || null,
    source: formData.get("source"),
    interestedPlanId: formData.get("interestedPlanId") || null,
    interestedService: formData.get("interestedService") || undefined,
    assignedStaffId: formData.get("assignedStaffId") || null,
    expectedJoiningDate: formData.get("expectedJoiningDate") || null,
    followUpDate: formData.get("followUpDate") || null,
    notes: formData.get("notes") || undefined,
    referredByMemberId: formData.get("referredByMemberId") || null,
    referredByName: formData.get("referredByName") || undefined,
    whatsappPermissionStatus: formData.get("whatsappPermissionStatus"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  // Mandatory (leadSchema's `phoneField` already refused an empty value),
  // so this is a format check, not a presence check.
  const phoneE164 = toE164(parsed.data.phone.trim());
  if (!phoneE164) return { error: "That doesn't look like a valid mobile number." };
  const email = parsed.data.email?.trim() || null;

  // Same reasoning as createLead above: this is bound to a plain <form
  // action> with no client-side try/catch, so an uncaught throw here would
  // bubble to the error boundary and discard the edit instead of showing a
  // retryable message in the form.
  try {
    const ctx = await getSessionContext();
    const billingError = billingWriteError(ctx);
    if (billingError) return { error: billingError };
    const roleError = requireOwnerOrStaff(ctx.role);
    if (roleError) return { error: roleError };

    const supabase = await createClient();

    const { data: before } = await retryTransientWrite(
      () =>
        supabase
          .from("leads")
          .select("name, phone_e164, email, assigned_staff_id, follow_up_date, expected_joining_date, interested_plan_id, whatsapp_permission_status")
          .eq("organization_id", ctx.organization.id)
          .eq("id", parsed.data.leadId)
          .maybeSingle(),
      "leads: updateLead before-read",
    );

    const { error } = await retryTransientWrite(
      () =>
        supabase
          .from("leads")
          .update({
            name: parsed.data.name,
            phone_e164: phoneE164,
            email,
            age: parsed.data.age ?? null,
            gender: parsed.data.gender ?? null,
            source: parsed.data.source,
            interested_plan_id: parsed.data.interestedPlanId || null,
            interested_service: parsed.data.interestedService || null,
            assigned_staff_id: parsed.data.assignedStaffId || null,
            expected_joining_date: parsed.data.expectedJoiningDate || null,
            follow_up_date: parsed.data.followUpDate || null,
            notes: parsed.data.notes || null,
            referred_by_member_id: parsed.data.referredByMemberId || null,
            referred_by_name: parsed.data.referredByName || null,
          })
          .eq("organization_id", ctx.organization.id)
          .eq("id", parsed.data.leadId),
      "leads: updateLead update",
    );

    if (error) {
      return { error: `Couldn't update this lead: ${error.message}` };
    }

    const preferenceError = await setWhatsAppContactPreference(supabase, {
      organizationId: ctx.organization.id,
      phoneE164,
      status: parsed.data.whatsappPermissionStatus,
      source: "manual_lead",
      subjectType: "lead",
      subjectId: parsed.data.leadId,
    });
    if (preferenceError) {
      return { error: `Lead details were saved, but WhatsApp permission was not: ${preferenceError}` };
    }

    if (before) {
      const changed: string[] = [];
      if (before.name !== parsed.data.name) changed.push("Name");
      if ((before.phone_e164 ?? null) !== phoneE164) changed.push("Mobile number");
      if ((before.email ?? null) !== email) changed.push("Email");
      if ((before.assigned_staff_id ?? null) !== (parsed.data.assignedStaffId || null)) changed.push("Assigned to");
      if ((before.follow_up_date ?? null) !== (parsed.data.followUpDate || null)) changed.push("Follow-up date");
      if ((before.expected_joining_date ?? null) !== (parsed.data.expectedJoiningDate || null))
        changed.push("Expected joining");
      if ((before.interested_plan_id ?? null) !== (parsed.data.interestedPlanId || null)) changed.push("Interested plan");
      if ((before.whatsapp_permission_status ?? "unknown") !== parsed.data.whatsappPermissionStatus)
        changed.push("WhatsApp permission");
      if (changed.length > 0 && ctx.currentBranch) {
        await logLeadActivity(supabase, {
          organizationId: ctx.organization.id,
          branchId: ctx.currentBranch.id,
          leadId: parsed.data.leadId,
          activityType: "edited",
          description: `Lead edited — ${changed.join(", ")}`,
          createdBy: ctx.userId,
        });
      }
    }

    revalidatePath("/dashboard/leads");
    revalidatePath(`/dashboard/leads/${parsed.data.leadId}`);
    return { error: null };
  } catch (err) {
    unstable_rethrow(err);
    console.error("[leads] updateLead failed unexpectedly", err);
    return { error: "Something went wrong saving this lead. Please try again." };
  }
}

/** Changes just the status, stamping last_contacted_at whenever it moves
 * out of "new" — a lightweight, frequent action (a phone call, a follow-up
 * visit), so it's a plain void action rather than round-tripping the whole
 * edit form. Never used for "converted" (see convertLead) or "lost" (see
 * markLeadLost) — both need to record more than a bare status flip. */
export async function updateLeadStatus(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));
  const status = z.enum(LEAD_STATUSES).parse(formData.get("status"));
  if (status === "converted") {
    throw new Error("Use the Convert action to mark a lead converted — it needs to link the new member.");
  }
  if (status === "lost") {
    throw new Error("Use the Mark lost action — it needs a reason.");
  }

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();

  const { data: before } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .select("status, branch_id")
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId)
        .maybeSingle(),
    "leads: updateLeadStatus before-read",
  );

  const update: { status: (typeof LEAD_STATUSES)[number]; last_contacted_at?: string } = { status };
  if (status !== "new") update.last_contacted_at = new Date().toISOString();

  const { error } = await retryTransientWrite(
    () => supabase.from("leads").update(update).eq("organization_id", ctx.organization.id).eq("id", leadId),
    "leads: updateLeadStatus update",
  );

  if (error) throw new Error(`Couldn't update this lead's status: ${error.message}`);

  if (before && before.status !== status) {
    await logLeadActivity(supabase, {
      organizationId: ctx.organization.id,
      branchId: before.branch_id,
      leadId,
      activityType: "status_changed",
      description: `Status changed — ${LEAD_STATUS_LABEL[before.status]} → ${LEAD_STATUS_LABEL[status]}`,
      metadata: { from: before.status, to: status },
      createdBy: ctx.userId,
    });
  }

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}

/** Phase 6: "Lost" always goes through here, never a bare status flip — the
 * reason is the whole point of asking. */
export async function markLeadLost(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));
  const reason = z.enum(LOST_REASON_VALUES).parse(formData.get("reason"));
  const note = lineField(300).optional().parse(formData.get("note") || undefined);

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();
  const { data: before, error: beforeError } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .select("branch_id")
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId)
        .maybeSingle(),
    "leads: markLeadLost before-read",
  );
  // A transient blip on this lookup used to be indistinguishable from a
  // genuinely missing lead — "This lead couldn't be found" on the very row
  // you're looking at, which only cleared on a manual retry. Now that the
  // lookup itself retries, surface the real cause if it still fails.
  if (beforeError) throw new Error(`Couldn't mark this lead lost: ${beforeError.message}`);
  if (!before) throw new Error("This lead couldn't be found.");

  const { error } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .update({
          status: "lost",
          lost_reason: reason,
          lost_reason_note: note || null,
          last_contacted_at: new Date().toISOString(),
        })
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId),
    "leads: markLeadLost update",
  );

  if (error) throw new Error(`Couldn't mark this lead lost: ${error.message}`);

  const label = lostReasonLabel(reason) ?? reason;
  await logLeadActivity(supabase, {
    organizationId: ctx.organization.id,
    branchId: before.branch_id,
    leadId,
    activityType: "marked_lost",
    description: note ? `Marked lost — ${label}: ${note}` : `Marked lost — ${label}`,
    metadata: { reason, note: note || null },
    createdBy: ctx.userId,
  });

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}

/** Phase 4: sets or moves a follow-up date, clearing any earlier completion
 * so a rescheduled follow-up isn't shown as already done. Logs
 * "scheduled" the first time a lead gets a follow-up date and
 * "rescheduled" every time after. */
export async function scheduleFollowUp(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));
  const followUpDate = z.string().min(1, "Choose a follow-up date.").parse(formData.get("followUpDate"));

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();
  const { data: before, error: beforeError } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .select("branch_id, follow_up_date")
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId)
        .maybeSingle(),
    "leads: scheduleFollowUp before-read",
  );
  if (beforeError) throw new Error(`Couldn't schedule this follow-up: ${beforeError.message}`);
  if (!before) throw new Error("This lead couldn't be found.");

  const { error } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .update({ follow_up_date: followUpDate, follow_up_completed_at: null })
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId),
    "leads: scheduleFollowUp update",
  );

  if (error) throw new Error(`Couldn't schedule this follow-up: ${error.message}`);

  const wasRescheduled = Boolean(before.follow_up_date);
  await logLeadActivity(supabase, {
    organizationId: ctx.organization.id,
    branchId: before.branch_id,
    leadId,
    activityType: wasRescheduled ? "follow_up_rescheduled" : "follow_up_scheduled",
    description: wasRescheduled
      ? `Follow-up rescheduled to ${followUpDate}`
      : `Follow-up scheduled for ${followUpDate}`,
    metadata: { followUpDate },
    createdBy: ctx.userId,
  });

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}

/** Phase 4: marks the current follow-up done without changing its date —
 * the date stays as the record of when it was due. */
export async function completeFollowUp(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();
  const { data: before, error: beforeError } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .select("branch_id")
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId)
        .maybeSingle(),
    "leads: completeFollowUp before-read",
  );
  if (beforeError) throw new Error(`Couldn't complete this follow-up: ${beforeError.message}`);
  if (!before) throw new Error("This lead couldn't be found.");

  const { error } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .update({ follow_up_completed_at: new Date().toISOString() })
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId),
    "leads: completeFollowUp update",
  );

  if (error) throw new Error(`Couldn't complete this follow-up: ${error.message}`);

  await logLeadActivity(supabase, {
    organizationId: ctx.organization.id,
    branchId: before.branch_id,
    leadId,
    activityType: "follow_up_completed",
    description: "Follow-up completed",
    createdBy: ctx.userId,
  });

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}

/**
 * Marks a lead converted once a real member has been created for it — the
 * member creation itself goes through the exact same AddMemberForm every
 * other "add a member" entry point uses (ConvertLeadSheet), so this only
 * ever runs after a member genuinely exists. Preserves the lead row rather
 * than deleting it (Phase 6's own rule: "Do not delete the original lead
 * information").
 */
export async function convertLead(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));
  const memberId = z.string().uuid().parse(formData.get("memberId"));

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();
  const { data, error } = await retryTransientWrite(
    () =>
      supabase
        .from("leads")
        .update({
          status: "converted",
          converted_at: new Date().toISOString(),
          converted_member_id: memberId,
        })
        .eq("organization_id", ctx.organization.id)
        .eq("id", leadId)
        // Defense-in-depth against a double-submit racing ahead of the
        // page's own `lead.status !== "converted"` gate (LeadDetailView):
        // only the first call to actually flip an as-yet-unconverted lead
        // updates anything, so a second, near-simultaneous conversion
        // attempt for the same lead is a silent no-op here rather than
        // overwriting which member the lead is linked to.
        .is("converted_member_id", null)
        .select("id, branch_id"),
    "leads: convertLead update",
  );

  if (error) throw new Error(`Couldn't link this lead to the new member: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("This lead has already been converted to a member.");
  }

  await logLeadActivity(supabase, {
    organizationId: ctx.organization.id,
    branchId: data[0].branch_id,
    leadId,
    activityType: "converted",
    description: "Converted to member",
    metadata: { memberId },
    createdBy: ctx.userId,
  });

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}
