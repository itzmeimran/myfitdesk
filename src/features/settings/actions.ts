"use server";

import { revalidatePath } from "next/cache";
import { APP_TIME_ZONE } from "@/core/dates/timezone";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import type { Database } from "@/core/db/database.types";
import { GEO } from "@/features/settings/geo";
import { toE164 } from "@/core/phone/normalize";
import { MAX, RANGE, emailField, gstPercentField, labelField, lineField } from "@/core/validation/limits";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { processLogoImage } from "@/core/storage/process-logo-image";
import { gymLogoKey, uploadGymLogoObject, deleteGymLogoObject } from "@/core/storage/gym-logo-storage";
import { verifySettingsPassword } from "./verify-password";
import { isMissingColumnError } from "@/core/db/missing-table";

// Gym identity fields (name, address/city/state/country/postal code) are
// collected once — mandatorily, at onboarding — and locked afterward
// (organizations_lock_identity_fields, the database trigger that actually
// enforces this). GymProfileForm renders an already-set one as read-only
// text with no <input>, so the browser never submits it at all; these stay
// `.nullish()` here to match, and are validated/included in the update only
// when genuinely present (see the handler below) — an existing gym that
// onboarded before this feature existed, and so still has these columns
// null, can still fill them in once from this same form.
const updateGymProfileSchema = z.object({
  name: labelField("Name this gym.").nullish(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .length(3, "Use a 3-letter currency code, e.g. INR."),
  contactPhone: lineField(MAX.phone).nullish(),
  contactEmail: z.union([emailField(), z.literal("")]),
  opensAt: lineField(8).nullish(),
  closesAt: lineField(8).nullish(),
  address: z
    .string()
    .trim()
    .min(10, "Add a building or street for clarity.")
    .max(MAX.line, `Keep this under ${MAX.line} characters.`)
    .nullish(),
  country: labelField("Select a country.").nullish(),
  state: labelField("Select a state.").nullish(),
  city: labelField("Select a city.").nullish(),
  postalCode: z.string().trim().regex(/^[0-9]{6}$/, "Enter 6 digits.").nullish(),
  // Optional and always editable (unlike the name, it isn't an identity
  // field). Whitespace is collapsed so a pasted line can't carry stray line
  // breaks onto a receipt; blank means "no tagline" and is stored as null.
  tagline: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(MAX.tagline, `Keep the tagline under ${MAX.tagline} characters.`))
    .nullish(),
});

export type UpdateGymProfileState = {
  fieldErrors: Record<string, string>;
  formError: string | null;
  ok?: boolean;
};

export async function updateGymProfile(
  _prev: UpdateGymProfileState,
  formData: FormData,
): Promise<UpdateGymProfileState> {
  const parsed = updateGymProfileSchema.safeParse({
    name: formData.get("name"),
    currency: formData.get("currency"),
    contactPhone: formData.get("contactPhone"),
    contactEmail: formData.get("contactEmail"),
    opensAt: formData.get("opensAt"),
    closesAt: formData.get("closesAt"),
    address: formData.get("address"),
    country: formData.get("country"),
    state: formData.get("state"),
    city: formData.get("city"),
    postalCode: formData.get("postalCode"),
    tagline: formData.get("tagline"),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string" && !fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors, formError: null };
  }

  const { country, state, city } = parsed.data;
  // Only validated when actually present — a locked field (already set,
  // rendered read-only, never submitted) comes back null here and is simply
  // left out of the update below, same reasoning as every other
  // conditionally-rendered field in this app that switched to `.nullish()`.
  if (country) {
    const states = GEO[country];
    if (!states) return { fieldErrors: { country: "Select a country from the list." }, formError: null };
    // States/UTs are a genuinely fixed, enumerable set (36 for India), so
    // this stays a strict membership check. Cities are not — see P4.6: the
    // form's city field is free text with GEO's list only as suggestions, so
    // the server only requires *some* non-empty value for a valid state, not
    // exact membership in the curated list. A curated-list requirement here
    // would have made this the actual, permanent enforcement point for "your
    // city doesn't exist" even after the client-side dropdown was relaxed.
    if (state && !(state in states)) {
      return { fieldErrors: { state: "Select a state from the list." }, formError: null };
    }
  }
  // `city` itself is already guaranteed non-empty (when present) by the
  // schema's `.min(1)` above — no further check needed now that it's free text.

  // P3.6: the contact-phone field went through PhoneInputIN (a bare 10-digit
  // box, same as every member/staff phone field) once this was consolidated
  // — before that it was a plain text input storing whatever the owner
  // typed, unvalidated and unnormalized, unlike every other phone number in
  // this schema. Normalize the same way member/staff phones already are
  // (toE164, "IN") so this one doesn't drift back into being the odd one
  // out. Optional field, so only validated when actually provided.
  const trimmedPhone = parsed.data.contactPhone?.trim();
  const contactPhoneE164 = trimmedPhone ? toE164(trimmedPhone) : null;
  if (trimmedPhone && !contactPhoneE164) {
    return { fieldErrors: { contactPhone: "That doesn't look like a valid mobile number." }, formError: null };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { fieldErrors: {}, formError: "Only an owner can edit gym settings." };
  }

  if (parsed.data.currency !== ctx.organization.default_currency) {
    return { fieldErrors: {}, formError: "Contact support to change your gym's currency." };
  }
  if (parsed.data.contactEmail !== (ctx.email ?? "")) {
    return { fieldErrors: { contactEmail: "Use the email you signed in with." }, formError: null };
  }

  const supabase = await createClient();
  // The owner's registration phone is also their WhatsApp sign-in identity.
  // Keep it aligned with the contact number they manage on this form. Scope
  // the row by the authenticated user as well as the organization so a
  // co-owner editing the gym profile never changes another owner's login.
  // An empty contact number does not remove an existing login method.
  const { data: ownerMembership, error: ownerMembershipError } = await supabase
    .from("staff_memberships")
    .select("id, phone_e164")
    .eq("organization_id", ctx.organization.id)
    .eq("user_id", ctx.userId)
    .eq("role", "owner")
    .maybeSingle();

  if (ownerMembershipError || !ownerMembership) {
    return { fieldErrors: {}, formError: "Couldn't load the owner's WhatsApp login number." };
  }

  const shouldSyncOwnerPhone = Boolean(contactPhoneE164 && ownerMembership.phone_e164 !== contactPhoneE164);
  if (shouldSyncOwnerPhone) {
    if (!ctx.email) {
      return { fieldErrors: { contactPhone: "Contact support to securely change your phone login number." }, formError: null };
    }
    const verificationError = await verifySettingsPassword(ctx.userId, ctx.email, String(formData.get("currentPassword") ?? ""));
    if (verificationError) return { fieldErrors: { currentPassword: verificationError }, formError: null };
    const { error: ownerPhoneError } = await supabase
      .from("staff_memberships")
      .update({ phone_e164: contactPhoneE164 })
      .eq("id", ownerMembership.id)
      .eq("organization_id", ctx.organization.id)
      .eq("user_id", ctx.userId);

    if (ownerPhoneError) {
      const isIdentityConflict =
        ownerPhoneError.code === "23505" || ownerPhoneError.message.includes("already linked to another login");
      return isIdentityConflict
        ? {
            fieldErrors: { contactPhone: "This mobile number is already linked to another login." },
            formError: null,
          }
        : { fieldErrors: {}, formError: `Couldn't update the WhatsApp login number: ${ownerPhoneError.message}` };
    }
  }

  // Gym identity fields (name/address/city/state/country/postal code) are
  // locked once set (organizations_lock_identity_fields, the DB trigger)
  // and GymProfileForm never renders a submittable input for an
  // already-set one — so a present value here always means "this is being
  // set for the first time" and is safe to include. Every other field is
  // ordinary and always included.
  const update: Database["public"]["Tables"]["organizations"]["Update"] = {
    default_timezone: APP_TIME_ZONE,
    default_currency: parsed.data.currency,
    contact_phone: contactPhoneE164,
    contact_email: parsed.data.contactEmail || null,
  };
  // The web form no longer shows opening hours, so they arrive absent (null)
  // and must be left as they are. A client that does send them (the Android
  // app) still sets or clears them.
  if (parsed.data.opensAt != null) update.opens_at = parsed.data.opensAt || null;
  if (parsed.data.closesAt != null) update.closes_at = parsed.data.closesAt || null;
  if (parsed.data.name) update.name = parsed.data.name;
  if (parsed.data.address) update.address_line = parsed.data.address;
  if (country) update.country = country;
  if (state) update.state = state;
  if (city) update.city = city;
  if (parsed.data.postalCode) update.postal_code = parsed.data.postalCode;
  // Only touched when the form actually sent the field, so a caller that
  // doesn't know about taglines (the Android app posts this same action
  // through /api/mobile/actions) can never clear one by omission.
  const taglineSubmitted = formData.has("tagline");
  if (taglineSubmitted) update.tagline = parsed.data.tagline || null;

  let { error } = await supabase.from("organizations").update(update).eq("id", ctx.organization.id);
  let taglineUnsupported = false;
  if (error && taglineSubmitted && isMissingColumnError(error)) {
    // Migration 0112 not applied on this database yet: save everything else
    // rather than nothing, and say so if a tagline was actually entered.
    delete update.tagline;
    taglineUnsupported = Boolean(parsed.data.tagline);
    ({ error } = await supabase.from("organizations").update(update).eq("id", ctx.organization.id));
  }

  if (error) {
    // Avoid changing the owner's login when the gym profile itself could not
    // be saved (for example, if a locked identity field was submitted).
    if (shouldSyncOwnerPhone) {
      const { error: rollbackError } = await supabase
        .from("staff_memberships")
        .update({ phone_e164: ownerMembership.phone_e164 })
        .eq("id", ownerMembership.id)
        .eq("organization_id", ctx.organization.id)
        .eq("user_id", ctx.userId);
      if (rollbackError) {
        console.error("[settings] Failed to restore owner login number after profile update failure", {
          code: rollbackError.code || "unknown",
        });
      }
    }
    return { fieldErrors: {}, formError: `Couldn't save these details: ${error.message}` };
  }

  revalidatePath("/dashboard", "layout");
  if (taglineUnsupported) {
    return {
      fieldErrors: { tagline: "Your other details were saved, but taglines aren't available yet. Try again later." },
      formError: null,
    };
  }
  return { fieldErrors: {}, formError: null, ok: true };
}

export type ReplaceGymLogoState = { url: string | null; error: string | null };

/**
 * Uploads and persists a gym's logo, server-side end to end — replaces the
 * old two-step "resize in the browser, upload straight to Supabase Storage,
 * then a Server Action just records the URL" pipeline
 * (core/storage/upload-gym-logo.ts, now deleted), which is exactly the
 * shape member-avatar uploads moved off of in the earlier R2 hardening pass
 * and for the same two reasons: a client-side upload can only ever target
 * Supabase Storage's own client SDK, never R2 (whose credentials must stay
 * server-only), and nothing server-side ever re-validated that the uploaded
 * bytes were really an image. Mirrors replaceMemberAvatar's own shape
 * (features/members/actions.ts) closely — same size cap, same Sharp
 * validate-by-decoding step, same "processed but not yet uploaded" failure
 * safety — with `fit: "contain"` instead of a square crop (see
 * process-logo-image.ts) and a durable, provider-appropriate URL
 * (core/storage/gym-logo-storage.ts) rather than a resolved-per-request one,
 * since this URL gets embedded directly in emails.
 *
 * Owner-only, same gate as every other gym-profile field (updateGymProfile
 * above); also enforced at the storage layer by the gym-logos bucket's own
 * RLS policies (migration 0018) for the Supabase provider.
 */
export async function replaceGymLogo(formData: FormData): Promise<ReplaceGymLogoState> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { url: null, error: "Only an owner can change the gym's logo." };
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

  let processed;
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    processed = await processLogoImage(bytes);
  } catch (err) {
    // Nothing has been uploaded — the existing logo, if any, is untouched.
    return { url: null, error: err instanceof Error ? err.message : "Couldn't process this image." };
  }

  const supabase = await createClient();
  const key = gymLogoKey(ctx.organization.id);
  const { url: baseUrl, error: uploadError } = await uploadGymLogoObject(
    supabase,
    key,
    processed.buffer,
    processed.contentType,
  );
  if (uploadError || !baseUrl) {
    return { url: null, error: uploadError ?? "Couldn't upload this logo." };
  }
  // The object key is deterministic, so a replace overwrites the same URL and
  // browsers/CDNs keep serving the old image. A version query makes every
  // upload a new URL (and so a fresh fetch) while the file itself is unchanged.
  const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}v=${Date.now()}`;

  const { error: updateError } = await supabase
    .from("organizations")
    .update({ logo_url: url })
    .eq("id", ctx.organization.id);

  if (updateError) {
    // Uploaded but nothing points at it yet — remove the orphan rather than
    // leaving it in storage, and leave the org's existing logo as it was.
    await deleteGymLogoObject(supabase, key);
    return { url: null, error: `Couldn't save this logo: ${updateError.message}` };
  }

  revalidatePath("/dashboard", "layout");
  return { url, error: null };
}

/** Clears the gym's logo and deletes the underlying file. The key is
 * deterministic (gymLogoKey), so — unlike member avatars, which have to
 * carry a legacy fallback for a pre-deterministic-key file — there's never
 * a stored path to look up first. */
export async function removeGymLogo(): Promise<{ error: string | null }> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change the gym's logo." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ logo_url: null })
    .eq("id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't remove this logo: ${error.message}` };
  }

  await deleteGymLogoObject(supabase, gymLogoKey(ctx.organization.id));

  revalidatePath("/dashboard", "layout");
  return { error: null };
}

const updateReminderPreferencesSchema = z.object({
  renewalRemindersEnabled: z.coerce.boolean(),
  paymentRemindersEnabled: z.coerce.boolean(),
  defaultChannel: z.enum(["WhatsApp", "SMS"]),
});

export type UpdateReminderPreferencesState = { error: string | null };

export async function updateReminderPreferences(
  _prev: UpdateReminderPreferencesState,
  formData: FormData,
): Promise<UpdateReminderPreferencesState> {
  const parsed = updateReminderPreferencesSchema.safeParse({
    renewalRemindersEnabled: formData.get("renewalRemindersEnabled") === "on",
    paymentRemindersEnabled: formData.get("paymentRemindersEnabled") === "on",
    defaultChannel: formData.get("defaultChannel"),
  });

  if (!parsed.success) {
    return { error: "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change reminder settings." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("notification_preferences").upsert(
    {
      organization_id: ctx.organization.id,
      renewal_reminders_enabled: parsed.data.renewalRemindersEnabled,
      payment_reminders_enabled: parsed.data.paymentRemindersEnabled,
      default_channel: parsed.data.defaultChannel,
    },
    { onConflict: "organization_id" },
  );

  if (error) {
    return { error: `Couldn't save reminder settings: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}

const updateMembershipPolicySchema = z.object({
  gracePeriodDays: z.coerce
    .number()
    .int()
    .min(RANGE.gracePeriodDays.min)
    .max(RANGE.gracePeriodDays.max),
  weekStart: z.enum(["Monday", "Sunday"]),
});

export type UpdateMembershipPolicyState = { error: string | null; ok?: boolean };

export async function updateMembershipPolicy(
  _prev: UpdateMembershipPolicyState,
  formData: FormData,
): Promise<UpdateMembershipPolicyState> {
  const parsed = updateMembershipPolicySchema.safeParse({
    gracePeriodDays: formData.get("gracePeriodDays"),
    weekStart: formData.get("weekStart"),
  });

  if (!parsed.success) {
    return { error: "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change membership policy." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      grace_period_days: parsed.data.gracePeriodDays,
      week_start: parsed.data.weekStart,
    })
    .eq("id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save membership policy: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard", "layout");
  return { error: null, ok: true };
}

const updateGstSettingsSchema = z.object({
  gstEnabled: z.coerce.boolean(),
  gstDefaultPercent: gstPercentField(),
});

export type UpdateGstSettingsState = { error: string | null; ok?: boolean };

/** GST OFF by default and never mandatory (Phase 4's own rule) — this only
 * sets the org-wide default percent a plan/product falls back to when it has
 * gst_enabled but no percent override of its own. Turning it off here does
 * not clear any individual plan/product's own gst_enabled flag; it only
 * stops the org default from applying to ones that rely on it. */
export async function updateGstSettings(
  _prev: UpdateGstSettingsState,
  formData: FormData,
): Promise<UpdateGstSettingsState> {
  const parsed = updateGstSettingsSchema.safeParse({
    gstEnabled: formData.get("gstEnabled") === "on",
    gstDefaultPercent: formData.get("gstDefaultPercent"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change GST settings." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      gst_enabled: parsed.data.gstEnabled,
      gst_default_percent: parsed.data.gstDefaultPercent,
    })
    .eq("id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save GST settings: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/plans");
  revalidatePath("/dashboard", "layout");
  return { error: null, ok: true };
}
