"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";

export type SetExpiredReminderResult = { error: string | null };

/**
 * The Expiry Watch page's own switch — independent of, and simpler than,
 * `updateWhatsAppReminderSettings` (features/whatsapp/actions.ts), which
 * covers the master switch plus the before-expiry ladder. This is a single
 * boolean write, called imperatively from the toggle the instant it's
 * flipped (mirrors `setHideFinancialAmounts`'s fire-and-forget shape) rather
 * than bound to a form with its own submit button — there is nothing else
 * on this control to batch a save with.
 */
export async function setExpiredReminderEnabled(enabled: boolean): Promise<SetExpiredReminderResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only the gym owner can change this." };
  }

  const supabase = await createClient();
  const { data: integration, error: loadError } = await supabase
    .from("whatsapp_integrations")
    .select("status, auto_notifications_enabled")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (loadError) {
    if (isMissingTableError(loadError) || isMissingColumnError(loadError)) {
      return { error: "WhatsApp isn't set up on this deployment yet." };
    }
    return { error: `Couldn't load the WhatsApp connection: ${loadError.message}` };
  }
  if (!integration || integration.status !== "connected") {
    return { error: "Connect WhatsApp before turning this on." };
  }
  if (enabled && !integration.auto_notifications_enabled) {
    return { error: 'Turn on "Send WhatsApp automatically" in WhatsApp settings first.' };
  }

  const { error } = await supabase
    .from("whatsapp_integrations")
    .update({ expired_reminder_enabled: enabled })
    .eq("organization_id", ctx.organization.id);

  if (error) {
    if (isMissingColumnError(error)) return { error: "This isn't available on this deployment yet." };
    return { error: `Couldn't save this: ${error.message}` };
  }

  revalidatePath("/dashboard/expiry-watch");
  return { error: null };
}
