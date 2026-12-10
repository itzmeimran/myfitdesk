"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { encryptSecret } from "@/core/crypto/secret-box";
import { randomInt } from "node:crypto";
import {
  MetaGraphError,
  exchangeCodeForToken,
  getLongLivedToken,
  getPhoneNumberDetails,
  getWabaDetails,
  getWabaOwnerBusinessId,
  registerPhoneNumber,
  subscribeAppToWaba,
  unsubscribeAppFromWaba,
} from "@/features/whatsapp/server/graph-client";
import { resolveSendCredentials } from "@/features/whatsapp/server/token";
import { loadWhatsAppSecret, saveWhatsAppSecret } from "@/features/whatsapp/server/secrets";
import { describeMetaError } from "@/features/whatsapp/errors";
import { checkRateLimit } from "@/core/rate-limit";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";

export type WhatsAppActionResult = { error: string | null };

function describeUnexpectedError(err: unknown, fallback: string): string {
  if (err instanceof MetaGraphError) return describeMetaError(err.code, err.message);
  return fallback;
}

/** Meta's "this number is already registered" outcome — a success for our
 * purposes, since the goal is only that the number can send. */
const ALREADY_REGISTERED_CODE = 133005;

/** Six-digit two-step verification PIN for phone registration. Generated
 * with crypto.randomInt (never Math.random — same rule audit finding M-8
 * applied to staff temp passwords) and deliberately not stored: this app
 * never needs to re-assert it, and keeping a credential it has no use for
 * would be storage it would then have to protect. An owner who needs to
 * change the PIN does it in WhatsApp Manager. */
function generateTwoStepPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

const connectSchema = z.object({
  code: z.string().trim().min(1),
  wabaId: z.string().trim().min(1),
  phoneNumberId: z.string().trim().min(1),
});

/**
 * Completes Embedded Signup: exchanges the one-time `code` the Facebook JS
 * SDK handed back for a long-lived access token, confirms that token
 * actually covers the WABA/phone number the popup reported (never trust
 * what a client-side script says without checking against Meta), subscribes
 * this app to the WABA's webhooks, and stores the result.
 *
 * `code`/`wabaId`/`phoneNumberId` come from the client, but the organization
 * this gets attached to never does — it's always ctx.organization.id from
 * getSessionContext(), resolved from the signed-in owner's session.
 */
export async function connectWhatsAppAccount(input: {
  code: string;
  wabaId: string;
  phoneNumberId: string;
}): Promise<WhatsAppActionResult> {
  const parsed = connectSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Meta didn't return the details we need. Try connecting again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can connect WhatsApp." };
  }

  if (!(await checkRateLimit(`whatsapp:connect:${ctx.organization.id}`, 5, 10 * 60 * 1000))) {
    return { error: "Too many connection attempts. Wait a few minutes and try again." };
  }

  try {
    const shortLived = await exchangeCodeForToken(parsed.data.code);
    const longLived = await getLongLivedToken(shortLived.accessToken);

    const [waba, phoneNumber] = await Promise.all([
      getWabaDetails(parsed.data.wabaId, longLived.accessToken),
      getPhoneNumberDetails(parsed.data.phoneNumberId, longLived.accessToken),
    ]);

    await subscribeAppToWaba(parsed.data.wabaId, longLived.accessToken);

    // Informational only — a Business Portfolio this token can't read must
    // not abort an otherwise-good connection.
    let businessId: string | null = null;
    try {
      businessId = await getWabaOwnerBusinessId(parsed.data.wabaId, longLived.accessToken);
    } catch {
      businessId = null;
    }

    // Embedded Signup associates the number with the WABA but does not
    // enable it for Cloud API sending — without this step every send fails
    // with Meta error 133010. Deliberately not fatal: a number that is
    // already registered, or that has a two-step PIN the owner set
    // elsewhere, is a perfectly usable connection, and refusing to save it
    // would leave the gym with no way back. The outcome is recorded so
    // Settings can say so plainly instead of the owner discovering it from
    // a failed reminder.
    let phoneRegisteredAt: string | null = null;
    let registrationNote: string | null = null;
    try {
      await registerPhoneNumber(parsed.data.phoneNumberId, longLived.accessToken, generateTwoStepPin());
      phoneRegisteredAt = new Date().toISOString();
    } catch (err) {
      const code = err instanceof MetaGraphError ? err.code : undefined;
      if (code === ALREADY_REGISTERED_CODE) {
        phoneRegisteredAt = new Date().toISOString();
      } else {
        registrationNote =
          err instanceof MetaGraphError
            ? `This number is connected but not yet registered for sending: ${describeMetaError(code, err.message)}`
            : "This number is connected but not yet registered for sending.";
      }
    }

    const supabase = await createClient();
    const { error } = await supabase.from("whatsapp_integrations").upsert(
      {
        organization_id: ctx.organization.id,
        status: "connected",
        waba_id: waba.id,
        phone_number_id: phoneNumber.id,
        business_name: waba.name,
        business_id: businessId,
        phone_number_e164: phoneNumber.displayPhoneNumber,
        phone_registered_at: phoneRegisteredAt,
        token_expires_at: longLived.expiresIn ? new Date(Date.now() + longLived.expiresIn * 1000).toISOString() : null,
        last_error: registrationNote,
        connected_by: ctx.userId,
        connected_at: new Date().toISOString(),
        disconnected_at: null,
      },
      { onConflict: "organization_id" },
    );

    if (error) {
      if (error.code === "23505") {
        return { error: "This WhatsApp number is already connected to another gym on MyFitDesk." };
      }
      return { error: `Couldn't save the WhatsApp connection: ${error.message}` };
    }

    // The token goes to its own owner-only table (migration 0046) — the
    // integration row above is readable by staff, and RLS is row-level, so
    // anything stored on it is readable by anyone who can read the row.
    const secretError = await saveWhatsAppSecret(supabase, ctx.organization.id, {
      access_token_encrypted: encryptSecret(longLived.accessToken),
    });
    if (secretError) {
      await supabase
        .from("whatsapp_integrations")
        .update({ status: "error", last_error: "The access token couldn't be stored." })
        .eq("organization_id", ctx.organization.id);
      return { error: `Couldn't save the WhatsApp access token: ${secretError}` };
    }
  } catch (err) {
    return { error: describeUnexpectedError(err, "Couldn't complete the WhatsApp connection. Try again.") };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}

export async function disconnectWhatsAppAccount(): Promise<WhatsAppActionResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can disconnect WhatsApp." };
  }

  const supabase = await createClient();
  const { data: integration, error: loadError } = await supabase
    .from("whatsapp_integrations")
    .select("waba_id")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (loadError) {
    return { error: `Couldn't load the current connection: ${loadError.message}` };
  }
  if (!integration) {
    return { error: null };
  }

  try {
    if (integration.waba_id) {
      const secret = await loadWhatsAppSecret(supabase, ctx.organization.id);
      const { accessToken } = await resolveSendCredentials(secret);
      await unsubscribeAppFromWaba(integration.waba_id, accessToken);
    }
  } catch {
    // Best-effort: the owner asked to disconnect, so we still clear the
    // stored credential below even if Meta's unsubscribe call itself fails
    // (e.g. the token already expired) — we must not leave a live
    // credential sitting in our database either way.
  }

  const { error } = await supabase
    .from("whatsapp_integrations")
    .update({
      status: "disconnected",
      waba_id: null,
      phone_number_id: null,
      business_name: null,
      phone_number_e164: null,
      token_expires_at: null,
      last_error: null,
      disconnected_at: new Date().toISOString(),
    })
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't disconnect WhatsApp: ${error.message}` };
  }

  const secretError = await saveWhatsAppSecret(supabase, ctx.organization.id, {
    access_token_encrypted: null,
  });
  if (secretError) {
    return { error: `Disconnected, but the stored access token couldn't be cleared: ${secretError}` };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}

/** Verifies the stored credential still works by fetching the phone
 * number's own details — deliberately not a real send, so testing the
 * connection never costs a template message or risks a 24h-window error. */
export async function testWhatsAppConnection(): Promise<WhatsAppActionResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can test the WhatsApp connection." };
  }

  if (!(await checkRateLimit(`whatsapp:test:${ctx.organization.id}`, 10, 5 * 60 * 1000))) {
    return { error: "Too many test attempts. Wait a few minutes and try again." };
  }

  const supabase = await createClient();
  const { data: integration, error: loadError } = await supabase
    .from("whatsapp_integrations")
    .select("status, phone_number_id")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (loadError) {
    return { error: `Couldn't load the current connection: ${loadError.message}` };
  }
  if (!integration || integration.status !== "connected" || !integration.phone_number_id) {
    return { error: "WhatsApp isn't connected yet." };
  }

  try {
    const secret = await loadWhatsAppSecret(supabase, ctx.organization.id);
    const { accessToken } = await resolveSendCredentials(secret);
    await getPhoneNumberDetails(integration.phone_number_id, accessToken);
  } catch (err) {
    const message = describeUnexpectedError(err, "Couldn't reach WhatsApp.");
    await supabase
      .from("whatsapp_integrations")
      .update({ status: "error", last_error: message })
      .eq("organization_id", ctx.organization.id);
    revalidatePath("/dashboard/settings");
    return { error: message };
  }

  // A test that succeeds after a prior error clears that error state too.
  await supabase
    .from("whatsapp_integrations")
    .update({ status: "connected", last_error: null })
    .eq("organization_id", ctx.organization.id);

  revalidatePath("/dashboard/settings");
  return { error: null };
}

const preferenceSchema = z.discriminatedUnion("key", [
  z.object({
    key: z.enum(["autoNotifications", "receipt", "invoice", "welcome", "expiryReminder", "expiredReminder"]),
    value: z.boolean(),
  }),
  z.object({ key: z.literal("reminderDays"), value: z.number().int().min(1).max(60) }),
]);

export type SetWhatsAppAutomationPreferenceInput = z.input<typeof preferenceSchema>;
export type SetWhatsAppAutomationPreferenceResult = { error: string | null };

/** The one `whatsapp_integrations` column each preference lives in. */
function preferenceColumns(pref: z.infer<typeof preferenceSchema>) {
  switch (pref.key) {
    case "autoNotifications":
      return { auto_notifications_enabled: pref.value };
    case "receipt":
      return { receipt_enabled: pref.value };
    case "welcome":
      return { welcome_enabled: pref.value };
    case "invoice":
      return { invoice_enabled: pref.value };
    case "expiryReminder":
      return { expiry_reminder_enabled: pref.value };
    case "expiredReminder":
      return { expired_reminder_enabled: pref.value };
    case "reminderDays":
      return { expiry_reminder_days: pref.value };
  }
}

/**
 * Saves ONE automatic-WhatsApp preference the instant it's changed — the
 * single write path behind every switch on the Automations tab (master,
 * payment receipt, expiry reminders, expired notice) and the reminder-days
 * field. Called imperatively from the controls, so there is no Save button and
 * nothing to batch a change with; each control rolls itself back if this
 * returns an error.
 *
 * Rules, all enforced here rather than in the UI (which only greys things out):
 *  - owner only;
 *  - enabling requires a positive credit balance; the database also guards
 *    against credits running out between this check and the save;
 *  - turning anything ON needs a way to send (own number or MyFitDesk's
 *    managed sender) — turning things OFF is always allowed, so a gym can
 *    always stop automation even if its connection later breaks;
 *  - the four sub-switches and the days field need the master on first. Turning
 *    the master OFF leaves every sub-switch's value untouched, so switching
 *    automation back on restores exactly what the gym had configured.
 *
 * One column per call, upserted: a gym using only the managed sender may have
 * no `whatsapp_integrations` row yet, and this is where it gets created
 * (status left at its default 'disconnected' — it never implies a WABA
 * connection that doesn't exist).
 */
export async function setWhatsAppAutomationPreference(
  input: SetWhatsAppAutomationPreferenceInput,
): Promise<SetWhatsAppAutomationPreferenceResult> {
  const parsed = preferenceSchema.safeParse(input);
  if (!parsed.success) {
    return { error: input.key === "reminderDays" ? "Enter a number of days between 1 and 60." : "That setting isn't valid." };
  }
  const { key, value } = parsed.data;

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only the gym owner can change WhatsApp automation." };

  const supabase = await createClient();
  const turningOn = typeof value === "boolean" ? value : true;
  // An expired gym may still turn automation off, but it cannot enable or
  // reconfigure future member-facing activity until the package is renewed.
  const billingError = billingWriteError(ctx);
  if (billingError && turningOn) return { error: billingError };

  if (turningOn) {
    try {
      const { balance } = await getWhatsAppCreditSummary(supabase, ctx.organization.id);
      if (balance <= 0) return { error: "Add WhatsApp credits before turning on automation." };
    } catch {
      return { error: "Couldn't check your WhatsApp credits. Please try again." };
    }
    const sender = await resolveWhatsAppSender(supabase, ctx.organization.id);
    if (sender.mode === "none") {
      return { error: "Connect WhatsApp, or ask MyFitDesk to enable managed sending, before turning this on." };
    }
  }

  if (key !== "autoNotifications" && turningOn) {
    const { data: current, error: loadError } = await supabase
      .from("whatsapp_integrations")
      .select("auto_notifications_enabled")
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    if (loadError) {
      if (isMissingTableError(loadError) || isMissingColumnError(loadError)) {
        return { error: "WhatsApp automation isn't available on this deployment yet." };
      }
      return { error: `Couldn't load the WhatsApp settings: ${loadError.message}` };
    }
    if (!current?.auto_notifications_enabled) {
      return { error: 'Turn on "Send WhatsApp automatically" first.' };
    }
  }

  const { error } = await supabase.from("whatsapp_integrations").upsert(
    { organization_id: ctx.organization.id, ...preferenceColumns(parsed.data) },
    { onConflict: "organization_id" },
  );
  if (error) {
    if (error.code === "23514" && error.message.includes("WhatsApp credits")) {
      return { error: "Add WhatsApp credits before turning on automation." };
    }
    if (isMissingColumnError(error)) return { error: "This setting isn't available on this deployment yet." };
    return { error: `Couldn't save this: ${error.message}` };
  }

  revalidatePath("/dashboard/whatsapp");
  // The Share-receipt button's visibility and the Expiry Watch banner both
  // derive from these settings, so the screens that render them re-read them.
  revalidatePath("/dashboard/payments");
  revalidatePath("/dashboard/expiry-watch");
  return { error: null };
}

// Real, paid credit purchases (₹1,000 → 5,000 credits, ₹5,000 → 25,000
// credits, through MyFitDesk's own Razorpay account) live in
// src/app/dashboard/whatsapp/credit-actions.ts — outside
// features/**, since verifying and settling a payment needs the service
// client, the same reason dashboard/billing/actions.ts lives there. The
// manual, unpaid "Add credits" top-up that used to live here is gone: once
// real packages existed, a free top-up button would have been exactly the
// kind of unpaid backdoor migration 0065 closes at the database level too.
