"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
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

const reminderSettingsSchema = z.object({
  /** The master switch (migration 0069) — governs the automated WhatsApp
   * expiry-reminder ladder and post-expiry notice. The automatic payment
   * receipt it originally also gated has since been permanently disabled by
   * product decision (see receipt-delivery.ts), so this switch no longer
   * affects payments. */
  autoNotifications: z.boolean(),
  enabled: z.boolean(),
  days: z.coerce.number().int().min(1).max(60),
});

export type UpdateWhatsAppReminderSettingsState = { error: string | null };

/** Spec section 6 — per-org "remind N days before expiry" toggle. Requires
 * an already-connected integration (the same row it lives on): there's
 * nothing to schedule a reminder from until a number is connected. Bound to
 * a plain `<form action>` via useActionState, same shape as
 * updateReminderPreferences (features/settings/actions.ts). */
export async function updateWhatsAppReminderSettings(
  _prev: UpdateWhatsAppReminderSettingsState,
  formData: FormData,
): Promise<UpdateWhatsAppReminderSettingsState> {
  const parsed = reminderSettingsSchema.safeParse({
    autoNotifications: formData.get("autoNotifications") === "on",
    enabled: formData.get("enabled") === "on",
    days: formData.get("days"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Pick a number of days between 1 and 60." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change WhatsApp reminder settings." };
  }

  const supabase = await createClient();
  // A gym can configure reminder settings without having connected its own
  // WABA — MyFitDesk's managed sender (spec sections 4/9) covers it, once
  // configured on this deployment. resolveWhatsAppSender is the single
  // place that decides "own WABA, managed, or neither" — reused here so
  // this check can never disagree with what the reminder cron and the send
  // path itself will actually do.
  const sender = await resolveWhatsAppSender(supabase, ctx.organization.id);
  if (sender.mode === "none") {
    return { error: "Connect WhatsApp, or ask MyFitDesk to enable managed sending, before configuring expiry reminders." };
  }

  // Upsert, not update — a gym using ONLY the managed sender may have no
  // whatsapp_integrations row at all yet (one is only ever created today by
  // a successful Embedded Signup connect). This is the one place that row
  // gets created for a gym that has never connected anything, deliberately
  // with `status` left at its default ('disconnected') rather than implying
  // a WABA connection that doesn't exist.
  const { error } = await supabase.from("whatsapp_integrations").upsert(
    {
      organization_id: ctx.organization.id,
      auto_notifications_enabled: parsed.data.autoNotifications,
      // Expiry reminders are a sub-switch of the master one. Turning the
      // master off leaves this value untouched rather than clearing it, so
      // switching automation back on restores exactly what the gym had
      // configured instead of silently resetting it.
      expiry_reminder_enabled: parsed.data.enabled,
      expiry_reminder_days: parsed.data.days,
    },
    { onConflict: "organization_id" },
  );
  if (error) return { error: `Couldn't save the reminder settings: ${error.message}` };

  revalidatePath("/dashboard/whatsapp");
  // The Share receipt button's visibility is derived from these settings, so
  // the screens that render it have to re-read them.
  revalidatePath("/dashboard/payments");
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
