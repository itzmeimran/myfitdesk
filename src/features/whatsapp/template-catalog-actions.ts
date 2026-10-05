"use server";

import { refresh, updateTag } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { checkRateLimit } from "@/core/rate-limit";
import { resolveWhatsAppSender } from "./server/sender-resolution";
import { templateCatalogCacheTag } from "./template-catalog-cache";

export async function refreshWhatsAppMessageTemplates(): Promise<{ error: string | null }> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can refresh WhatsApp messages." };
  if (!(await checkRateLimit(`whatsapp:refresh-messages:${ctx.organization.id}`, 3, 60_000))) {
    return { error: "Messages were refreshed recently. Wait a minute and try again." };
  }

  try {
    const client = await createClient();
    const sender = await resolveWhatsAppSender(client, ctx.organization.id);
    if (sender.mode === "none" || !sender.wabaId) {
      return { error: "Connect WhatsApp before refreshing messages." };
    }
    // This owner explicitly requested fresh data. Expire only their resolved
    // sender's entry; the refreshed page then fetches its replacement once.
    // Refresh the router without invalidating unrelated cached page data.
    updateTag(templateCatalogCacheTag(sender.wabaId, sender.accessToken));
    refresh();
    return { error: null };
  } catch {
    return { error: "We couldn't refresh your messages. Try again shortly." };
  }
}
