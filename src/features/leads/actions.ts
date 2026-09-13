"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toE164 } from "@/core/phone/normalize";
import { emailField, labelField, lineField } from "@/core/validation/limits";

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

function requireOwnerOrStaff(role: string): string | null {
  return role === "owner" || role === "staff" ? null : "Only an owner or staff member can manage leads.";
}

const leadSchema = z.object({
  name: labelField("Name this lead."),
  phone: lineField(24).optional(),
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
});

export type LeadFormState = { error: string | null };

export async function createLead(_prev: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const parsed = leadSchema.safeParse({
    name: formData.get("name"),
    phone: formData.get("phone") || undefined,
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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  let phoneE164: string | null = null;
  if (parsed.data.phone?.trim()) {
    phoneE164 = toE164(parsed.data.phone.trim());
    if (!phoneE164) return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) return { error: "No branch selected." };
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();
  const { error } = await supabase.from("leads").insert({
    organization_id: ctx.organization.id,
    branch_id: ctx.currentBranch.id,
    name: parsed.data.name,
    phone_e164: phoneE164,
    email: parsed.data.email || null,
    age: parsed.data.age ?? null,
    gender: parsed.data.gender ?? null,
    source: parsed.data.source,
    interested_plan_id: parsed.data.interestedPlanId || null,
    interested_service: parsed.data.interestedService || null,
    assigned_staff_id: parsed.data.assignedStaffId || null,
    expected_joining_date: parsed.data.expectedJoiningDate || null,
    follow_up_date: parsed.data.followUpDate || null,
    notes: parsed.data.notes || null,
    created_by: ctx.userId,
  });

  if (error) {
    return { error: `Couldn't add this lead: ${error.message}` };
  }

  revalidatePath("/dashboard/leads");
  return { error: null };
}

const updateLeadSchema = leadSchema.extend({ leadId: z.string().uuid() });

export async function updateLead(_prev: LeadFormState, formData: FormData): Promise<LeadFormState> {
  const parsed = updateLeadSchema.safeParse({
    leadId: formData.get("leadId"),
    name: formData.get("name"),
    phone: formData.get("phone") || undefined,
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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  let phoneE164: string | null = null;
  if (parsed.data.phone?.trim()) {
    phoneE164 = toE164(parsed.data.phone.trim());
    if (!phoneE164) return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();
  const { error } = await supabase
    .from("leads")
    .update({
      name: parsed.data.name,
      phone_e164: phoneE164,
      email: parsed.data.email || null,
      age: parsed.data.age ?? null,
      gender: parsed.data.gender ?? null,
      source: parsed.data.source,
      interested_plan_id: parsed.data.interestedPlanId || null,
      interested_service: parsed.data.interestedService || null,
      assigned_staff_id: parsed.data.assignedStaffId || null,
      expected_joining_date: parsed.data.expectedJoiningDate || null,
      follow_up_date: parsed.data.followUpDate || null,
      notes: parsed.data.notes || null,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.leadId);

  if (error) {
    return { error: `Couldn't update this lead: ${error.message}` };
  }

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${parsed.data.leadId}`);
  return { error: null };
}

/** Changes just the status, stamping last_contacted_at whenever it moves
 * out of "new" — a lightweight, frequent action (a phone call, a follow-up
 * visit), so it's a plain void action rather than round-tripping the whole
 * edit form. Never used for "converted" — see convertLead below, which
 * additionally records what the lead became. */
export async function updateLeadStatus(formData: FormData): Promise<void> {
  const leadId = z.string().uuid().parse(formData.get("leadId"));
  const status = z.enum(LEAD_STATUSES).parse(formData.get("status"));
  if (status === "converted") {
    throw new Error("Use the Convert action to mark a lead converted — it needs to link the new member.");
  }

  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const roleError = requireOwnerOrStaff(ctx.role);
  if (roleError) throw new Error(roleError);

  const supabase = await createClient();
  const update: { status: (typeof LEAD_STATUSES)[number]; last_contacted_at?: string } = { status };
  if (status !== "new") update.last_contacted_at = new Date().toISOString();

  const { error } = await supabase
    .from("leads")
    .update(update)
    .eq("organization_id", ctx.organization.id)
    .eq("id", leadId);

  if (error) throw new Error(`Couldn't update this lead's status: ${error.message}`);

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
  const { data, error } = await supabase
    .from("leads")
    .update({
      status: "converted",
      converted_at: new Date().toISOString(),
      converted_member_id: memberId,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", leadId)
    // Defense-in-depth against a double-submit racing ahead of the page's
    // own `lead.status !== "converted"` gate (LeadDetailView): only the
    // first call to actually flip an as-yet-unconverted lead updates
    // anything, so a second, near-simultaneous conversion attempt for the
    // same lead is a silent no-op here rather than overwriting which member
    // the lead is linked to.
    .is("converted_member_id", null)
    .select("id");

  if (error) throw new Error(`Couldn't link this lead to the new member: ${error.message}`);
  if (!data || data.length === 0) {
    throw new Error("This lead has already been converted to a member.");
  }

  revalidatePath("/dashboard/leads");
  revalidatePath(`/dashboard/leads/${leadId}`);
}
