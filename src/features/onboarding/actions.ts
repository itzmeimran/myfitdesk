"use server";

import { redirect } from "next/navigation";
import { APP_TIME_ZONE } from "@/core/dates/timezone";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { slugify } from "@/core/text/slugify";
import { toE164 } from "@/core/phone/normalize";
import { MAX, labelField, lineField, nameField, passwordField } from "@/core/validation/limits";
import { GEO } from "@/features/settings/geo";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { processLogoImage } from "@/core/storage/process-logo-image";
import { gymLogoKey, uploadGymLogoObject, deleteGymLogoObject } from "@/core/storage/gym-logo-storage";

const finishSignupSchema = z.object({
  firstName: nameField("Enter your first name."),
  lastName: lineField(MAX.name).nullish(),
  gymName: labelField("Name your gym."),
  phone: lineField(MAX.phone).nullish(),
  // Gym identity, collected here rather than left entirely for Settings —
  // req 16 — but every one of these (including the logo) stays editable
  // afterward from Settings' own gym-profile form: there is no DB trigger
  // locking them, so "get it exactly right now or never" doesn't apply. The
  // logo specifically is optional (spec: don't make it mandatory) since it
  // can be added later with zero cost to anything else in the app.
  contactPhone: lineField(MAX.phone).min(1, "Enter the gym's contact phone number."),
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

export type FinishSignupState = { error: string | null };

// Entirely RLS-scoped — the actual privileged work (creating the org, gym,
// branch and this user's owner membership) happens inside the
// complete_gym_signup SQL function, a narrowly-scoped SECURITY DEFINER RPC
// (see supabase/migrations/0004_gym_signup.sql), not the service client.
// The RPC itself is deliberately NOT extended with the new identity fields
// below — the org row it creates has them null, and this function fills
// them in with one ordinary RLS-scoped UPDATE right afterward (the caller
// is already that org's owner by then), which is far lower-risk than
// changing a signature at the center of the signup flow.
export async function completeGymSignup(
  _prev: FinishSignupState,
  formData: FormData,
): Promise<FinishSignupState> {
  const parsed = finishSignupSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    gymName: formData.get("gymName"),
    phone: formData.get("phone"),
    contactPhone: formData.get("contactPhone"),
    address: formData.get("address"),
    country: formData.get("country"),
    state: formData.get("state"),
    city: formData.get("city"),
    postalCode: formData.get("postalCode"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  let ownerPhone: string | null = null;
  const trimmedPhone = parsed.data.phone?.trim();
  if (trimmedPhone) {
    ownerPhone = toE164(trimmedPhone);
    if (!ownerPhone) {
      return { error: "Enter a valid phone number." };
    }
  }

  const gymContactPhone = toE164(parsed.data.contactPhone.trim());
  if (!gymContactPhone) {
    return { error: "Enter a valid contact phone number for the gym." };
  }
  // Gym contact phone is required while the separate owner phone is
  // optional. When they are the same real-world number (the common case),
  // use the required value as the owner's WhatsApp login identifier rather
  // than leaving the owner membership without any phone login at all.
  ownerPhone ??= gymContactPhone;

  const { country, city, postalCode, address } = parsed.data;
  const states = GEO[country];
  if (!states) return { error: "Select a country from the list." };
  // State is typed (or filled from the PIN code), so match it to the known
  // list ignoring case and store the canonical spelling Settings expects.
  const state = Object.keys(states).find((name) => name.toLowerCase() === parsed.data.state.trim().toLowerCase());
  if (!state) return { error: "Enter a valid state, e.g. Karnataka." };

  // The logo is optional (spec: "do not make logo mandatory") — it can be
  // added or changed any time afterward from Settings' gym-profile form, so
  // there is nothing lost by skipping it here. Validated and processed
  // BEFORE the org is created only when one was actually provided, so a bad
  // file never leaves a half-onboarded account.
  const logoFile = formData.get("logo");
  const hasLogo = logoFile instanceof File && logoFile.size > 0;
  let processedLogo: Awaited<ReturnType<typeof processLogoImage>> | null = null;
  if (hasLogo) {
    if (!logoFile.type.startsWith("image/")) {
      return { error: "Choose an image file for the logo." };
    }
    if (logoFile.size > MAX_AVATAR_UPLOAD_BYTES) {
      return { error: `Logo file size must be less than ${AVATAR_MAX_SIZE_LABEL}.` };
    }
    try {
      const bytes = Buffer.from(await logoFile.arrayBuffer());
      processedLogo = await processLogoImage(bytes);
    } catch (err) {
      return { error: err instanceof Error ? err.message : "That doesn't look like a valid logo image." };
    }
  }

  const supabase = await createClient();

  // slugify() appends a random suffix each call, so retrying on a collision
  // just needs a fresh call — no extra bookkeeping.
  let orgId: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data, error } = await supabase.rpc("complete_gym_signup", {
      p_org_name: parsed.data.gymName,
      p_org_slug: slugify(parsed.data.gymName),
      p_gym_name: parsed.data.gymName,
      p_first_name: parsed.data.firstName,
      p_last_name: parsed.data.lastName?.trim() || null,
      p_branch_name: "Main Branch",
      p_owner_phone: ownerPhone,
    });

    if (!error) {
      orgId = data;
      break;
    }
    // Only a generated organization slug can be fixed by trying again.
    // Other unique violations (such as a phone linked to another login)
    // need their own message, otherwise the retry hides the actual cause.
    const isSlugCollision =
      error.code === "23505" && error.message.includes('"organizations_slug_key"');
    if (!isSlugCollision) {
      if (error.code === "23505" && error.message === "This mobile number is already linked to another login.") {
        return {
          error: "This owner phone number is already linked to another account. Sign in to that account, or enter a different owner phone number. If owner phone is blank, we use the gym contact phone.",
        };
      }
      return { error: error.message };
    }
  }

  if (!orgId) {
    return { error: "Couldn't create your gym — try again." };
  }

  // The org now exists and this session is already its owner (the RPC just
  // inserted that membership), so an ordinary RLS-scoped update — not the
  // service client — is what sets the rest of its identity. Uploaded only
  // now that a real org id exists, same deferred-upload reasoning as a
  // member's avatar/ID card. Skipped entirely when no logo was provided —
  // Settings can add one any time afterward.
  let uploadedLogoUrl: string | null = null;
  let uploadError: string | null = null;
  const logoObjectKey = gymLogoKey(orgId);
  if (processedLogo) {
    const result = await uploadGymLogoObject(supabase, logoObjectKey, processedLogo.buffer, processedLogo.contentType);
    uploadedLogoUrl = result.url;
    uploadError = result.error;
  }
  // A failed logo upload doesn't strand the new owner outside their own
  // account — the org and membership already exist; they can retry the
  // logo once from Settings (still open at this point, since the profile
  // update below hasn't set it yet).
  const { error: profileError } = await supabase
    .from("organizations")
    .update({
      contact_phone: gymContactPhone,
      address_line: address,
      country,
      state,
      city,
      postal_code: postalCode,
      // logo_url must be the resolved URL uploadGymLogoObject() returns
      // (a full Supabase public URL, or an R2 CDN URL), never the bare
      // object key — every reader of this column (GymLogoUpload, emails)
      // renders it directly as an <img src>/href with no resolution step.
      ...(uploadError || !uploadedLogoUrl ? {} : { logo_url: uploadedLogoUrl }),
      // Every gym uses IST, regardless of the owner's browser timezone.
      default_timezone: APP_TIME_ZONE,
    })
    .eq("id", orgId);

  if (profileError) {
    if (uploadedLogoUrl && !uploadError) await deleteGymLogoObject(supabase, logoObjectKey);
    return { error: `Your gym was created, but its details couldn't be saved: ${profileError.message}. Finish this from Settings.` };
  }

  // Onboarding -> Select Subscription -> Payment/Trial -> Dashboard.
  // The 14-day trial already started the instant complete_gym_signup
  // created the organization row (migration 0028's
  // create_default_subscription trigger) — this next screen doesn't
  // start it, it just lets the new owner buy a package now or continue
  // on the trial they already have. Only the owner who just signed up
  // reaches this redirect; staff/trainers never call this action.
  redirect("/onboarding/subscription");
}

const setInitialPasswordSchema = z
  .object({
    password: passwordField("Use at least 8 characters."),
    confirmPassword: z.string().max(MAX.password),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type SetInitialPasswordState = { error: string | null };

/** For an owner-provisioned staff/trainer login (dashboard/staff/actions.ts,
 * createStaffLogin) — replaces the temp password the owner set with one
 * only this person knows, then clears must_change_password so future
 * sign-ins land straight on the dashboard. */
export async function setInitialPassword(
  _prev: SetInitialPasswordState,
  formData: FormData,
): Promise<SetInitialPasswordState> {
  const parsed = setInitialPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const supabase = await createClient();
  const { error: updateError } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (updateError) {
    return { error: updateError.message };
  }

  const { error: rpcError } = await supabase.rpc("clear_must_change_password");
  if (rpcError) {
    return { error: rpcError.message };
  }

  redirect("/dashboard");
}
