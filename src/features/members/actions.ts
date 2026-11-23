"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext, type SessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { checkRateLimit } from "@/core/rate-limit";
import { planLimitError } from "@/features/billing/limits";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { toE164 } from "@/core/phone/normalize";
import { isSmsConfigured, smsEnv } from "@/core/sms/config";
import { sendTemplateSms } from "@/core/sms/msg91";
import { sendEmail } from "@/features/email/email.service";
import { welcomeMemberEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { createMemberSchema } from "@/features/members/member-schema";
import { setWhatsAppContactPreference } from "@/features/whatsapp/contact-preferences";
import { WHATSAPP_PERMISSION_STATUSES } from "@/features/whatsapp/permission-status";
import { enrollmentConflictMessage, normalizeEnrollmentId } from "@/features/smart-access/enrollment";
import { getSmartAccessState } from "@/features/smart-access/queries";
import { createNotification } from "@/features/notifications/create-notification";
import { processAvatarImage } from "@/core/storage/process-avatar-image";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import {
  memberAvatarKey,
  uploadMemberAvatar as uploadMemberAvatarObject,
  deleteMemberAvatarObject,
  getMemberAvatarUrl,
  getMemberAvatarUrls,
} from "@/core/storage/avatar-storage";
import { processIdCardImage } from "@/core/storage/process-id-card-image";
import {
  memberIdCardKey,
  uploadMemberIdCard as uploadMemberIdCardObject,
  deleteMemberIdCardObject,
  getMemberIdCardUrl,
} from "@/core/storage/id-card-storage";

/**
 * Temporarily off, by explicit request: enrollment currently sends a
 * "welcome" email the moment a member is created if they have an email on
 * file, and that's paused for now. Everything the email needs — the
 * template, `sendEmail()`, the `after()` scheduling — stays in place; this
 * is the one switch to flip back to `true` to resume sending it. Deliberately
 * scoped to just this trigger: `membership_created`/`payment_receipt`
 * (fired when a membership is sold/paid for, whether during onboarding or
 * later from a member's profile) are unrelated and keep sending as before.
 */
const ENROLLMENT_WELCOME_EMAIL_ENABLED = false;

export type CreateMemberState = { error: string | null; memberId?: string };

export async function createMember(
  _prev: CreateMemberState,
  formData: FormData,
): Promise<CreateMemberState> {
  const parsed = createMemberSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    branchId: formData.get("branchId"),
    gender: formData.get("gender") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const phoneE164 = toE164(parsed.data.phone);
  if (!phoneE164) {
    return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to add a member to yet." };
  }
  // A forged/unknown/archived branchId falls back to the caller's current
  // (already-active) branch, same resolution pattern as
  // getSessionContext's own ?branch= handling — a new member should never
  // be added to an archived branch.
  const branchId =
    ctx.branches.find((b) => b.id === parsed.data.branchId && b.status === "active")?.id ??
    ctx.currentBranch.id;

  const supabase = await createClient();

  const limitError = await planLimitError(supabase, ctx, "members");
  if (limitError) return { error: limitError };

  // Optional eSSL enrollment ID (Smart Access). Absent from every form that
  // doesn't render the field — including the Android app — so those callers
  // take the unchanged plain insert below.
  const enrollment = normalizeEnrollmentId(formData.get("esslEnrollmentId"));
  if (!enrollment.ok) return { error: enrollment.error };

  let data: { id: string } | null = null;
  let error: { code?: string; message: string } | null = null;
  if (enrollment.value) {
    const smartAccess = await getSmartAccessState(supabase, ctx.organization.id);
    if (!smartAccess.active) return { error: "Smart Access isn't active for this gym, so an enrollment ID can't be saved." };
    // Member + mapping in one database transaction: a duplicate enrollment
    // ID rolls the member back too, so nothing is half-created.
    const result = await supabase.rpc("create_member_with_biometric_enrollment", {
      p_org: ctx.organization.id,
      p_branch_id: branchId,
      p_first_name: parsed.data.firstName,
      p_last_name: parsed.data.lastName || null,
      p_phone_e164: phoneE164,
      p_email: parsed.data.email || null,
      p_gender: parsed.data.gender ?? null,
      p_enrollment_id: enrollment.value,
    });
    if (result.error) {
      const conflict = enrollmentConflictMessage(result.error);
      if (conflict) return { error: conflict };
      error = result.error;
    } else {
      data = { id: result.data as string };
    }
  } else {
    const result = await supabase
      .from("members")
      .insert({
        organization_id: ctx.organization.id,
        branch_id: branchId,
        first_name: parsed.data.firstName,
        last_name: parsed.data.lastName || null,
        phone_e164: phoneE164,
        email: parsed.data.email || null,
        gender: parsed.data.gender ?? null,
      })
      .select("id")
      .single();
    data = result.data;
    error = result.error;
  }

  if (error || !data) {
    // 23505 = unique_violation — most likely the per-org phone uniqueness constraint.
    if (error?.code === "23505") {
      return { error: "A member with this phone number already exists." };
    }
    return { error: `Couldn't add this member: ${error?.message ?? "unknown error"}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");
  // Plan usage (Members bar) changes with every member added — see
  // features/billing/plan-usage.ts.
  revalidatePath("/dashboard/billing");

  // The Add-Member form sells a membership right after this and that call
  // writes one combined notification for the whole enrolment; announcing here
  // too is what made one enrolment count three times on the badge.
  if (formData.get("deferNotification") !== "1") {
    const memberFullName = [parsed.data.firstName, parsed.data.lastName].filter(Boolean).join(" ");
    await createNotification(supabase, {
      organizationId: ctx.organization.id,
      branchId,
      type: "member_added",
      title: "New member added",
      description: memberFullName,
      entityType: "member",
      entityId: data.id,
      createdBy: ctx.userId,
    });
  }

  if (parsed.data.email && ENROLLMENT_WELCOME_EMAIL_ENABLED) {
    const memberName = [parsed.data.firstName, parsed.data.lastName].filter(Boolean).join(" ");
    const organizationId = ctx.organization.id;
    const gymName = ctx.organization.name;
    const email = parsed.data.email;
    const memberId = data.id;
    // Scheduled with after(): the request already returns success above —
    // this just keeps the serverless function alive long enough for the
    // send to finish, without making the member-creation request wait on
    // SMTP (Feature: don't block important requests on email).
    after(async () => {
      const { subject, html, text } = welcomeMemberEmail({
        memberName,
        gymName,
        gymInfo: gymContactInfoFromOrg(ctx.organization),
      });
      await sendEmail({ to: email, subject, html, text, organizationId, memberId, emailType: "welcome_member" });
    });
  }

  return { error: null, memberId: data.id };
}

const updateMemberSchema = z.object({
  memberId: z.string().uuid(),
  firstName: z.string().trim().min(1, "Enter a first name."),
  lastName: z.string().trim().nullish(),
  phone: z.string().trim().min(1, "Enter a mobile number."),
  email: z.string().trim().email("Enter a valid email.").nullish().or(z.literal("")),
  gender: z.enum(["male", "female"]).nullish(),
  whatsappPermissionStatus: z.enum(WHATSAPP_PERMISSION_STATUSES).optional(),
});

export type UpdateMemberState = { error: string | null; ok?: boolean };

export async function updateMember(
  _prev: UpdateMemberState,
  formData: FormData,
): Promise<UpdateMemberState> {
  const parsed = updateMemberSchema.safeParse({
    memberId: formData.get("memberId"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    gender: formData.get("gender") || null,
    whatsappPermissionStatus: formData.get("whatsappPermissionStatus") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const phoneE164 = toE164(parsed.data.phone);
  if (!phoneE164) {
    return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  // Mirrors the members_update RLS policy (app.is_owner_or_staff) — trainers
  // have read-only access to members, by design (see CLAUDE.md's roles
  // decision), so this is defense-in-depth, not the only gate.
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can edit members." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName || null,
      phone_e164: phoneE164,
      email: parsed.data.email || null,
      gender: parsed.data.gender ?? null,
    })
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    // 23505 = unique_violation — most likely the per-org phone uniqueness constraint.
    if (error.code === "23505") {
      return { error: "A member with this phone number already exists." };
    }
    // Migration 0075 not applied yet on this deployment — retry without the
    // new column rather than blocking every member edit on it.
    if (isMissingColumnError(error)) {
      const retry = await supabase
        .from("members")
        .update({
          first_name: parsed.data.firstName,
          last_name: parsed.data.lastName || null,
          phone_e164: phoneE164,
          email: parsed.data.email || null,
          gender: parsed.data.gender ?? null,
        })
        .eq("id", parsed.data.memberId)
        .eq("organization_id", ctx.organization.id);
      if (retry.error) return { error: `Couldn't update this member: ${retry.error.message}` };
    } else {
      return { error: `Couldn't update this member: ${error.message}` };
    }
  }

  if (parsed.data.whatsappPermissionStatus) {
    const preferenceError = await setWhatsAppContactPreference(supabase, {
      organizationId: ctx.organization.id,
      phoneE164,
      status: parsed.data.whatsappPermissionStatus,
      source: "manual_member",
      subjectType: "member",
      subjectId: parsed.data.memberId,
    });
    if (preferenceError) {
      return { error: `Member details were saved, but WhatsApp permission was not: ${preferenceError}` };
    }
  }

  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard");

  return { error: null, ok: true };
}

const transferMemberSchema = z.object({
  memberId: z.string().uuid(),
  branchId: z.string().uuid("Pick a branch."),
});

export type TransferMemberState = { error: string | null; ok?: boolean };

/**
 * Moves a member to another branch of the same gym (audit finding M-13).
 *
 * Nothing in the app could change `members.branch_id` before this: a member
 * who moved city, or a gym that opened a second location and wanted to
 * split its list, had to be deleted and re-created — losing their
 * membership history and their payment history along with it.
 *
 * What moves and what stays is the whole design here:
 *
 *  - **The member moves**, and so do **all their membership terms**. The
 *    dashboard counts Total from `members.branch_id` but Active/Expiring/
 *    Expired from `member_subscriptions.branch_id`, so moving one without
 *    the other leaves both branches with numbers that disagree — the new
 *    branch gaining a member with no membership, the old one keeping an
 *    active membership belonging to nobody.
 *  - **Payments do not move.** Money belongs to the branch that collected
 *    it; a transfer must not restate either branch's takings for a closed
 *    month. `payments.branch_id` is immutable at the database level anyway
 *    since migration 0042, so this is enforced, not merely intended.
 *
 * Owner-only. `subscriptions_update` (0005) has no WITH CHECK, so Postgres
 * reuses its USING clause for the new row — meaning the *target* branch
 * must also be in the caller's own branch list. That holds for an owner
 * (branch_id null = org-wide); a branch-scoped staff member is refused
 * outright by RLS (confirmed against a real Postgres: the term update
 * raises "new row violates row-level security policy", it does not match
 * zero rows). Either way this is not a write to leave half-applied, since
 * the member and their terms have to end up on the same branch.
 */
export async function transferMemberToBranch(
  _prev: TransferMemberState,
  formData: FormData,
): Promise<TransferMemberState> {
  const parsed = transferMemberSchema.safeParse({
    memberId: formData.get("memberId"),
    branchId: formData.get("branchId"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can move a member to another branch." };
  }

  const target = ctx.branches.find((b) => b.id === parsed.data.branchId);
  if (!target || target.status !== "active") {
    return { error: "That branch doesn't belong to this gym, or has been archived." };
  }

  const supabase = await createClient();
  const { data: member, error: loadError } = await supabase
    .from("members")
    .select("id, branch_id, first_name, last_name")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.memberId)
    .maybeSingle();

  if (loadError) return { error: `Couldn't load this member: ${loadError.message}` };
  if (!member) return { error: "Member not found." };
  if (member.branch_id === target.id) {
    return { error: "This member is already at that branch." };
  }

  const previousBranchId = member.branch_id;

  const { error: moveError } = await supabase
    .from("members")
    .update({ branch_id: target.id })
    .eq("organization_id", ctx.organization.id)
    .eq("id", member.id);
  if (moveError) {
    return { error: `Couldn't move this member: ${moveError.message}` };
  }

  const { error: termsError } = await supabase
    .from("member_subscriptions")
    .update({ branch_id: target.id })
    .eq("organization_id", ctx.organization.id)
    .eq("member_id", member.id);

  if (termsError) {
    // Put the member back rather than leaving the two tables disagreeing —
    // that split is exactly what makes a branch's tiles wrong, and it is
    // invisible until someone reconciles the numbers by hand.
    const { error: rollbackError } = await supabase
      .from("members")
      .update({ branch_id: previousBranchId })
      .eq("organization_id", ctx.organization.id)
      .eq("id", member.id);
    if (rollbackError) {
      return {
        error: `Couldn't move this member's memberships (${termsError.message}), and putting them back also failed. Check which branch they're on before continuing.`,
      };
    }
    return { error: `Couldn't move this member's memberships: ${termsError.message}` };
  }

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: target.id,
    type: "member_transferred",
    title: "Member moved branch",
    description: `${[member.first_name, member.last_name].filter(Boolean).join(" ")} moved to ${target.name}`,
    entityType: "member",
    entityId: member.id,
    createdBy: ctx.userId,
  });

  // Both branches' tiles and lists change, and the member's own page now
  // reads a different branch.
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${member.id}`);
  revalidatePath("/dashboard/branches");

  return { error: null, ok: true };
}

export type ReplaceMemberAvatarState = { url: string | null; error: string | null };

/**
 * The single shared "save a new avatar photo" path for both Create Member
 * (AddMemberForm) and Edit Member (MemberAvatarUpload). The original
 * file's bytes are sent here as a Server Action argument (Next.js supports
 * File values inside FormData; next.config.ts raises the framework's
 * default 1MB body limit to 6mb so a file up to MAX_AVATAR_UPLOAD_BYTES
 * plus multipart overhead fits), processed with Sharp
 * (process-avatar-image.ts) into a small, fixed-dimension WebP, and only
 * then uploaded through the storage-provider-independent service
 * (core/storage/avatar-storage.ts — Cloudflare R2 when configured, with
 * Supabase Storage retained only as the deployment fallback). Nothing here trusts the client past
 * "which member" and "which bytes" — size, real image content, and
 * org/member ownership are all re-checked here regardless of what the
 * browser already checked.
 *
 * The object key is deterministic (`memberAvatarKey` —
 * `{organization_id}/members/{member_id}.webp`), so a replace is an atomic
 * overwrite of the same key rather than a new file needing its predecessor
 * cleaned up — both providers' `upload()` either fully applies a PUT or
 * leaves the previous object untouched, never a partial write. `oldPath`
 * is still looked up and compared against the new key purely to catch a
 * pre-deterministic-key legacy value (`{org}/{member}/{timestamp}.webp`,
 * this app's format before this change) and clean it up on first repeat
 * upload; on every ordinary replace after that, `oldPath === newKey` and
 * this is a no-op. `members.avatar_url` now stores the same bare
 * provider-independent key as `avatar_path` (not a full URL) — the actual
 * displayable URL is resolved on read, per-request, via
 * `getMemberAvatarUrl()`, since a signed R2 URL cannot be persisted.
 */
export async function replaceMemberAvatar(
  memberId: string,
  formData: FormData,
): Promise<ReplaceMemberAvatarState> {
  const parsedId = z.string().uuid().safeParse(memberId);
  if (!parsedId.success) {
    return { url: null, error: "Couldn't save this photo." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { url: null, error: billingError };
  if (ctx.role === "trainer") {
    return { url: null, error: "Only an owner or staff member can edit members." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { url: null, error: "Choose an image to upload." };
  }
  if (!file.type.startsWith("image/")) {
    return { url: null, error: "Choose an image file." };
  }
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return { url: null, error: `Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.` };
  }

  const supabase = await createClient();

  // Re-derives ownership (and the current photo, if any) from the database
  // — never trusts a client-supplied organization id or storage path.
  const { data: existing, error: lookupError } = await supabase
    .from("members")
    .select("avatar_path")
    .eq("id", parsedId.data)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (lookupError && !isMissingColumnError(lookupError)) {
    return { url: null, error: `Couldn't find this member: ${lookupError.message}` };
  }
  if (!lookupError && !existing) {
    return { url: null, error: "Couldn't find this member." };
  }
  const oldPath = existing?.avatar_path ?? null;

  let processed;
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    processed = await processAvatarImage(bytes);
  } catch (err) {
    // Processing failed — nothing has been uploaded and nothing has been
    // touched, so the member's existing avatar (if any) is untouched.
    return { url: null, error: err instanceof Error ? err.message : "Couldn't process this image." };
  }

  const newKey = memberAvatarKey(ctx.organization.id, parsedId.data);
  const { error: uploadError } = await uploadMemberAvatarObject(
    supabase,
    newKey,
    processed.buffer,
    processed.contentType,
  );

  if (uploadError) {
    return { url: null, error: `Couldn't upload this photo: ${uploadError}` };
  }

  let updateError = (
    await supabase
      .from("members")
      .update({ avatar_url: newKey, avatar_path: newKey })
      .eq("id", parsedId.data)
      .eq("organization_id", ctx.organization.id)
  ).error;

  if (updateError && isMissingColumnError(updateError)) {
    // migration 0029 (adds members.avatar_path) not applied yet on this
    // deployment — degrade to the column that already exists, same
    // "missing column -> drop that field, keep going" fallback this app
    // uses elsewhere (e.g. payments.provider_order_id). Old-avatar cleanup
    // simply can't happen without a stored path, which is fine — it never
    // ran before this migration existed either.
    updateError = (
      await supabase
        .from("members")
        .update({ avatar_url: newKey })
        .eq("id", parsedId.data)
        .eq("organization_id", ctx.organization.id)
    ).error;
  }

  if (updateError) {
    // The new photo is uploaded but nothing points at it — remove the
    // orphan rather than leaving it in storage, and leave the member's
    // existing avatar exactly as it was.
    await deleteMemberAvatarObject(supabase, newKey);
    return { url: null, error: `Couldn't save this photo: ${updateError.message}` };
  }

  // See this function's doc comment: only a pre-deterministic-key legacy
  // path ever differs from newKey. A failure here is logged, not surfaced
  // — it leaves a harmless orphaned file, never a broken avatar.
  if (oldPath && oldPath !== newKey) {
    await deleteMemberAvatarObject(supabase, oldPath);
  }

  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${parsedId.data}`);

  const displayUrl = await getMemberAvatarUrl(supabase, ctx.organization.id, newKey);
  return { url: displayUrl, error: null };
}

/**
 * Clears a member's avatar (the "Remove photo" action) and deletes the
 * underlying file — by its stored path, never by parsing the public URL —
 * so this can never be pointed at another member's or another gym's file.
 * The database is updated first: if the best-effort storage delete that
 * follows fails, the member correctly shows no avatar (matching the DB)
 * with only a harmless orphaned file left behind, rather than the reverse
 * order risking a DB write failure after the file is already gone, which
 * would leave a broken image reference.
 */
export async function removeMemberAvatar(memberId: string): Promise<{ error: string | null }> {
  const parsed = z.string().uuid().safeParse(memberId);
  if (!parsed.success) {
    return { error: "Couldn't remove this photo." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can edit members." };
  }

  const supabase = await createClient();
  const { data: existing, error: lookupError } = await supabase
    .from("members")
    .select("avatar_path")
    .eq("id", parsed.data)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (lookupError && !isMissingColumnError(lookupError)) {
    return { error: `Couldn't remove this photo: ${lookupError.message}` };
  }

  let updateError = (
    await supabase
      .from("members")
      .update({ avatar_url: null, avatar_path: null })
      .eq("id", parsed.data)
      .eq("organization_id", ctx.organization.id)
  ).error;

  if (updateError && isMissingColumnError(updateError)) {
    updateError = (
      await supabase
        .from("members")
        .update({ avatar_url: null })
        .eq("id", parsed.data)
        .eq("organization_id", ctx.organization.id)
    ).error;
  }

  if (updateError) {
    return { error: `Couldn't remove this photo: ${updateError.message}` };
  }

  const oldPath = existing?.avatar_path ?? null;
  if (oldPath) {
    await deleteMemberAvatarObject(supabase, oldPath);
  }

  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${parsed.data}`);

  return { error: null };
}

/**
 * Resolves private avatar objects for the Android app without exposing an
 * R2 key as an authorization primitive. The caller supplies only member
 * IDs; organization ownership is re-derived from the bearer-token session
 * and constrained again in the query. A small batch limit prevents this
 * read helper from becoming an unbounded presigning endpoint.
 */
export async function resolveMemberAvatarUrls(memberIds: string[]): Promise<Record<string, string | null>> {
  const parsed = z.array(z.string().uuid()).max(100).safeParse(memberIds);
  if (!parsed.success || parsed.data.length === 0) return {};

  const ctx = await getSessionContext();
  const supabase = await createClient();
  const ids = [...new Set(parsed.data)];
  let { data: members, error } = await supabase
    .from("members")
    .select("id, avatar_url, avatar_path")
    .eq("organization_id", ctx.organization.id)
    .is("deleted_at", null)
    .in("id", ids);

  if (error && isMissingColumnError(error)) {
    const fallback = await supabase
      .from("members")
      .select("id, avatar_url")
      .eq("organization_id", ctx.organization.id)
      .is("deleted_at", null)
      .in("id", ids);
    members = fallback.data?.map((member) => ({ ...member, avatar_path: null })) ?? null;
    error = fallback.error;
  }
  if (error) throw new Error(`Couldn't load member photos: ${error.message}`);

  const rows = members ?? [];
  const urls = await getMemberAvatarUrls(
    supabase,
    ctx.organization.id,
    rows.map((member) => member.avatar_path ?? member.avatar_url),
  );
  return Object.fromEntries(rows.map((member, index) => [member.id, urls[index] ?? null]));
}

export type ReplaceMemberIdCardState = { url: string | null; error: string | null };

/**
 * Upload/replace a member's optional ID card photo — the same shape as
 * replaceMemberAvatar just above (validate -> process with Sharp -> upload
 * under a deterministic key -> point the row at it -> best-effort delete the
 * previous file), on its own small storage module (core/storage/
 * id-card-storage.ts) so the two photos can never be confused for one
 * another. The ID card is optional throughout: a member with none simply
 * has both columns null, same as an avatar-less member today.
 */
export async function replaceMemberIdCard(
  memberId: string,
  formData: FormData,
): Promise<ReplaceMemberIdCardState> {
  const parsedId = z.string().uuid().safeParse(memberId);
  if (!parsedId.success) {
    return { url: null, error: "Couldn't save this ID card." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { url: null, error: billingError };
  if (ctx.role === "trainer") {
    return { url: null, error: "Only an owner or staff member can edit members." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return { url: null, error: "Choose a file to upload." };
  }
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf && !file.type.startsWith("image/")) {
    return { url: null, error: "Choose a JPG, PNG or PDF file." };
  }
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
    return { url: null, error: `File size must be less than ${AVATAR_MAX_SIZE_LABEL}.` };
  }

  const supabase = await createClient();

  const { data: existing, error: lookupError } = await supabase
    .from("members")
    .select("id_card_path")
    .eq("id", parsedId.data)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (lookupError) {
    return { url: null, error: `Couldn't find this member: ${lookupError.message}` };
  }
  if (!existing) {
    return { url: null, error: "Couldn't find this member." };
  }
  const oldPath = existing.id_card_path;

  let buffer: Buffer;
  let contentType: string;
  if (isPdf) {
    // A PDF is a document, not a photo — stored exactly as uploaded, no
    // Sharp involved (Sharp cannot process PDFs). A minimal signature check
    // stands in for "real content validation" the way Sharp's own decode
    // does for images: a renamed non-PDF is rejected rather than trusted.
    buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") {
      return { url: null, error: "That doesn't look like a valid PDF." };
    }
    contentType = "application/pdf";
  } else {
    try {
      const bytes = Buffer.from(await file.arrayBuffer());
      const processed = await processIdCardImage(bytes);
      buffer = processed.buffer;
      contentType = processed.contentType;
    } catch (err) {
      return { url: null, error: err instanceof Error ? err.message : "Couldn't process this image." };
    }
  }

  const newKey = memberIdCardKey(ctx.organization.id, parsedId.data, isPdf ? "pdf" : "webp");
  const { error: uploadError } = await uploadMemberIdCardObject(supabase, newKey, buffer, contentType);
  if (uploadError) {
    return { url: null, error: `Couldn't upload this ID card: ${uploadError}` };
  }

  const { error: updateError } = await supabase
    .from("members")
    .update({ id_card_url: newKey, id_card_path: newKey })
    .eq("id", parsedId.data)
    .eq("organization_id", ctx.organization.id);

  if (updateError) {
    // Uploaded but nothing points at it yet — remove the orphan, leave the
    // member's existing ID card (if any) untouched.
    await deleteMemberIdCardObject(supabase, newKey);
    return { url: null, error: `Couldn't save this ID card: ${updateError.message}` };
  }

  if (oldPath && oldPath !== newKey) {
    await deleteMemberIdCardObject(supabase, oldPath);
  }

  revalidatePath(`/dashboard/members/${parsedId.data}`);

  const displayUrl = await getMemberIdCardUrl(supabase, ctx.organization.id, newKey);
  return { url: displayUrl, error: null };
}

/** Clears a member's ID card and deletes the underlying file, same
 * DB-first-then-best-effort-storage-delete ordering as removeMemberAvatar. */
export async function removeMemberIdCard(memberId: string): Promise<{ error: string | null }> {
  const parsed = z.string().uuid().safeParse(memberId);
  if (!parsed.success) {
    return { error: "Couldn't remove this ID card." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can edit members." };
  }

  const supabase = await createClient();
  const { data: existing, error: lookupError } = await supabase
    .from("members")
    .select("id_card_path")
    .eq("id", parsed.data)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (lookupError) {
    return { error: `Couldn't remove this ID card: ${lookupError.message}` };
  }

  const { error: updateError } = await supabase
    .from("members")
    .update({ id_card_url: null, id_card_path: null })
    .eq("id", parsed.data)
    .eq("organization_id", ctx.organization.id);

  if (updateError) {
    return { error: `Couldn't remove this ID card: ${updateError.message}` };
  }

  const oldPath = existing?.id_card_path ?? null;
  if (oldPath) {
    await deleteMemberIdCardObject(supabase, oldPath);
  }

  revalidatePath(`/dashboard/members/${parsed.data}`);

  return { error: null };
}

const deleteMemberSchema = z.object({
  memberId: z.string().uuid(),
});

export type DeleteMemberState = { error: string | null; ok?: boolean };

/**
 * Soft-delete only — every FK into members (subscriptions, payments,
 * whatsapp/email logs) is `on delete restrict`, so a real DELETE would fail
 * anyway once a member has any history. Setting deleted_at is what every
 * read path (listMembers, listMembersWithStatus, getMemberById) already
 * filters on, so this makes the member disappear everywhere without losing
 * their payment/membership records.
 *
 * The avatar file is deliberately left in storage here, matching that same
 * "don't lose their record" reasoning: this app has no permanent-deletion
 * path at all (restoreMember is the only way back), so a soft-deleted
 * member's photo could still be needed if they're restored. There's nothing
 * to hook a "delete the avatar" step onto without one.
 */
export async function deleteMember(
  _prev: DeleteMemberState,
  formData: FormData,
): Promise<DeleteMemberState> {
  const parsed = deleteMemberSchema.safeParse({ memberId: formData.get("memberId") });
  if (!parsed.success) {
    return { error: "Couldn't archive this member." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can archive members." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({ status: "left", deleted_at: new Date().toISOString() })
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't archive this member: ${error.message}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/billing");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard/notifications");
  revalidatePath("/dashboard/whatsapp");
  revalidatePath("/dashboard/expiry-watch");

  // The web form is submitted from the member's own page, which is now a 404.
  // Revalidating re-renders the current route before any client-side
  // navigation can run, so the user saw "page not found" for a successful
  // archive. Redirecting from the action replaces that re-render. Only an
  // internal members path is honoured, and callers that don't send one (the
  // mobile API) keep getting the plain `{ ok: true }` result.
  const redirectTo = formData.get("redirectTo");
  if (
    typeof redirectTo === "string" &&
    redirectTo.startsWith("/dashboard/members") &&
    !redirectTo.startsWith("//") &&
    !redirectTo.includes("\\")
  ) {
    redirect(redirectTo);
  }

  return { error: null, ok: true };
}

/**
 * Undoes deleteMember — clears deleted_at and puts the member back to
 * "active" so every read path (which all filter deleted_at is null) picks
 * them back up. Their payment/membership history was never touched by the
 * soft-delete in the first place.
 *
 * Returns the message to show rather than throwing. The web form used to bind
 * a throwing action straight to a `<form>`, so any refusal (a trainer, a
 * phone number now held by someone else) escaped to `dashboard/error.tsx`,
 * which retries twice behind a skeleton before showing a generic error card —
 * an apparent hang for what is an ordinary, explainable "no".
 */
async function restoreMemberCore(ctx: SessionContext, memberId: string): Promise<string | null> {
  if (ctx.role === "trainer") {
    return "Only an owner or staff member can restore members.";
  }

  const supabase = await createClient();

  // members_org_phone_uq is a PARTIAL unique index — `where deleted_at is
  // null` — so deleting a member frees their phone number for reuse, and
  // restoring them puts it back into contention (audit M-5). If someone was
  // added with that number in between, the restore fails on a 23505 whose
  // raw text ("duplicate key value violates unique constraint
  // members_org_phone_uq") tells the person at the desk nothing about what
  // to do. Look first, so the answer names the member actually in the way.
  const { data: restoring } = await supabase
    .from("members")
    .select("phone_e164")
    .eq("id", memberId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (restoring?.phone_e164) {
    const { data: clash } = await supabase
      .from("members")
      .select("id, first_name, last_name")
      .eq("organization_id", ctx.organization.id)
      .eq("phone_e164", restoring.phone_e164)
      .is("deleted_at", null)
      .neq("id", memberId)
      .maybeSingle();

    if (clash) {
      const clashName = [clash.first_name, clash.last_name].filter(Boolean).join(" ").trim();
      return (
        `That mobile number is now on ${clashName || "another member"}'s record. ` +
        "Change one of the two numbers, then restore."
      );
    }
  }

  const { error } = await supabase
    .from("members")
    .update({ status: "active", deleted_at: null })
    .eq("id", memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    // The check above closes the window it can, but two restores racing —
    // or a member added between the check and this write — still lands
    // here, and a raw constraint name is not an answer.
    if (error.code === "23505") {
      return "That mobile number belongs to another member now. Change one of the two numbers, then restore.";
    }
    return `Couldn't restore this member: ${error.message}`;
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/members/deleted");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/billing");
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard/notifications");
  revalidatePath("/dashboard/whatsapp");
  revalidatePath("/dashboard/expiry-watch");
  return null;
}

export type RestoreMemberState = { error: string | null };

/** The web form's restore: every refusal comes back as `{ error }` so the
 * button can show it in place (`RestoreMemberButton`). */
export async function restoreMemberAction(
  _prev: RestoreMemberState,
  formData: FormData,
): Promise<RestoreMemberState> {
  const parsed = z.string().uuid().safeParse(formData.get("memberId"));
  if (!parsed.success) return { error: "Couldn't tell which member to restore." };

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  return { error: await restoreMemberCore(ctx, parsed.data) };
}

/** Throwing variant, kept for the mobile API (`members.restore`), where a
 * thrown Error is already turned into a 422 `{ error, code: "failed" }`. */
export async function restoreMember(formData: FormData): Promise<void> {
  const memberId = z.string().uuid().parse(formData.get("memberId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  const error = await restoreMemberCore(ctx, memberId);
  if (error) throw new Error(error);
}

const sendRenewalReminderSmsSchema = z.object({
  memberId: z.string().uuid(),
});

export type SendRenewalReminderSmsState = { error: string | null; sent?: boolean };

/**
 * Sends a real SMS via MSG91 (not a device deep link) reminding a member
 * their membership is expiring. Requires MSG91_AUTH_KEY, MSG91_SENDER_ID
 * and MSG91_RENEWAL_TEMPLATE_ID to be set — see .env.example.
 *
 * The `name`/`gym` keys below must match the variable placeholder names on
 * the actual MSG91 DLT template configured for MSG91_RENEWAL_TEMPLATE_ID —
 * rename them here (or rename the template's variables to match) once the
 * real template is set up in the MSG91 dashboard.
 */
export async function sendRenewalReminderSms(
  _prev: SendRenewalReminderSmsState,
  formData: FormData,
): Promise<SendRenewalReminderSmsState> {
  const parsed = sendRenewalReminderSmsSchema.safeParse({
    memberId: formData.get("memberId"),
  });
  if (!parsed.success) {
    return { error: "Couldn't send this reminder." };
  }

  if (!isSmsConfigured) {
    return {
      error:
        "SMS sending isn't set up yet — add MSG91_AUTH_KEY, MSG91_SENDER_ID and MSG91_RENEWAL_TEMPLATE_ID to .env.local.",
    };
  }

  const ctx = await getSessionContext();

  // Three guards this had none of (audit M-6). Sending an SMS spends the
  // gym's own MSG91 credits and puts a message in front of a member, so it
  // is a write in every sense that matters even though it stores nothing.
  //
  // Trainers are read-only on members everywhere else in this app
  // (app.is_owner_or_staff gates the RLS), and nothing made this the
  // exception.
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can send a reminder." };
  }
  // A gym in billing read-only should not be spending on outbound messages.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  // Shared limiter (migration 0039), so this is a real per-organization cap
  // rather than a per-instance one. Without it a held-down button, or a
  // script, bills the gym for as many messages as it can issue requests.
  const allowed = await checkRateLimit(`sms:${ctx.organization.id}`, 30, 60_000);
  if (!allowed) {
    return { error: "Too many reminders just went out. Wait a minute and try again." };
  }

  const supabase = await createClient();
  const { data: member, error } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164")
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (error || !member) {
    return { error: "Couldn't find this member." };
  }
  if (!member.phone_e164) {
    return { error: "This member has no phone number on file." };
  }

  const name = `${member.first_name} ${member.last_name ?? ""}`.trim();
  const result = await sendTemplateSms({
    mobile: member.phone_e164,
    templateId: smsEnv.MSG91_RENEWAL_TEMPLATE_ID!,
    variables: { name, gym: ctx.organization.name },
  });

  if (!result.ok) {
    return { error: result.error };
  }
  return { error: null, sent: true };
}
