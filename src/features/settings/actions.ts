"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { GEO } from "@/features/settings/geo";
import { toE164 } from "@/core/phone/normalize";
import { MAX, RANGE, emailField, labelField, lineField } from "@/core/validation/limits";

const updateGymProfileSchema = z.object({
  name: labelField("Name this gym."),
  timezone: z.string().trim().min(1, "Enter a timezone.").max(64, "That isn't a timezone."),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .length(3, "Use a 3-letter currency code, e.g. INR."),
  contactPhone: lineField(MAX.phone).nullish(),
  contactEmail: emailField().min(1, "Enter a contact email."),
  opensAt: lineField(8).nullish(),
  closesAt: lineField(8).nullish(),
  address: z
    .string()
    .trim()
    .min(10, "Add a building or street for clarity.")
    .max(MAX.line, `Keep this under ${MAX.line} characters.`),
  country: labelField("Select a country."),
  state: labelField("Select a state."),
  city: labelField("Select a city."),
  postalCode: z.string().trim().regex(/^[0-9]{6}$/, "Enter 6 digits."),
});

/**
 * `values` echoes back what was submitted. React resets an uncontrolled field
 * once a form Action completes, so without this a rejected save wiped the
 * address, contact email and opening hours the owner had just typed, while the
 * controlled city/postal-code fields kept theirs — losing real work on a
 * twelve-field form and giving no hint that it had happened.
 */
export type UpdateGymProfileState = {
  fieldErrors: Record<string, string>;
  formError: string | null;
  values?: Record<string, string>;
};

export async function updateGymProfile(
  _prev: UpdateGymProfileState,
  formData: FormData,
): Promise<UpdateGymProfileState> {
  const submitted: Record<string, string> = {};
  for (const key of [
    "name", "timezone", "currency", "contactPhone", "contactEmail",
    "opensAt", "closesAt", "address", "country", "state", "city", "postalCode",
  ]) {
    const v = formData.get(key);
    submitted[key] = typeof v === "string" ? v : "";
  }
  const parsed = updateGymProfileSchema.safeParse({
    name: formData.get("name"),
    timezone: formData.get("timezone"),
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
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string" && !fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { fieldErrors, formError: null, values: submitted };
  }

  const { country, state, city } = parsed.data;
  const states = GEO[country];
  if (!states) return { fieldErrors: { country: "Select a country from the list." }, formError: null, values: submitted };
  // States/UTs are a genuinely fixed, enumerable set (36 for India), so
  // this stays a strict membership check. Cities are not — see P4.6: the
  // form's city field is free text with GEO's list only as suggestions, so
  // the server only requires *some* non-empty value for a valid state, not
  // exact membership in the curated list. A curated-list requirement here
  // would have made this the actual, permanent enforcement point for "your
  // city doesn't exist" even after the client-side dropdown was relaxed.
  if (!(state in states)) {
    return { fieldErrors: { state: "Select a state from the list." }, formError: null, values: submitted };
  }
  // `city` itself is already guaranteed non-empty by the schema's
  // `.min(1)` above — no further check needed now that it's free text.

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
    return { fieldErrors: { contactPhone: "That doesn't look like a valid mobile number." }, formError: null, values: submitted };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { fieldErrors: {}, formError: "Only an owner can edit gym settings.", values: submitted };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      name: parsed.data.name,
      default_timezone: parsed.data.timezone,
      default_currency: parsed.data.currency,
      contact_phone: contactPhoneE164,
      contact_email: parsed.data.contactEmail,
      opens_at: parsed.data.opensAt || null,
      closes_at: parsed.data.closesAt || null,
      address_line: parsed.data.address,
      country,
      state,
      city,
      postal_code: parsed.data.postalCode,
    })
    .eq("id", ctx.organization.id);

  if (error) {
    return { fieldErrors: {}, formError: `Couldn't save these details: ${error.message}`, values: submitted };
  }

  revalidatePath("/dashboard", "layout");
  return { fieldErrors: {}, formError: null };
}

const setGymLogoSchema = z.object({
  logoUrl: z.string().url().max(2048, "That URL is too long.").nullable(),
});

/** Persists the public URL uploadGymLogo() already wrote to Supabase
 * Storage — the upload itself happens client-side (see
 * src/core/storage/upload-gym-logo.ts), this just records it on the org
 * row. Owner-only, same gate as every other gym-profile field
 * (updateGymProfile above); also enforced at the storage layer itself by
 * the gym-logos bucket's own RLS policies (migration 0018), so a
 * non-owner can't upload a replacement file even if they called the
 * storage API directly. Pass null to remove an existing logo. */
export async function setGymLogo(logoUrl: string | null): Promise<{ error: string | null }> {
  const parsed = setGymLogoSchema.safeParse({ logoUrl });
  if (!parsed.success) {
    return { error: "Couldn't save this logo." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change the gym's logo." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({ logo_url: parsed.data.logoUrl })
    .eq("id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save this logo: ${error.message}` };
  }

  revalidatePath("/dashboard", "layout");
  return { error: null };
}

const updateReminderPreferencesSchema = z.object({
  renewalRemindersEnabled: z.coerce.boolean(),
  paymentRemindersEnabled: z.coerce.boolean(),
  weeklyDigestEnabled: z.coerce.boolean(),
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
    weeklyDigestEnabled: formData.get("weeklyDigestEnabled") === "on",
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
      weekly_digest_enabled: parsed.data.weeklyDigestEnabled,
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

export type UpdateMembershipPolicyState = { error: string | null };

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
  return { error: null };
}
