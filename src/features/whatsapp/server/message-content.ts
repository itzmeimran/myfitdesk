import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { getWhatsAppTemplateMetadata } from "./graph-client";

/** A catalogue outage must not retry a send or substitute a different language. */
export async function readContentTemplate(
  sender: { wabaId?: string | null; accessToken: string }, name: string, language: string,
) {
  if (!sender.wabaId) return null;
  try {
    const template = await getWhatsAppTemplateMetadata({
      wabaId: sender.wabaId, accessToken: sender.accessToken, templateName: name, preferredLanguage: language,
    });
    return template.language === language ? template : null;
  } catch {
    return null;
  }
}

export class MessageAlreadySettled extends Error {}

export async function saveDispatchContent(
  client: SupabaseClient<Database>, row: { id: string; organization_id: string }, payload: Record<string, unknown>,
) {
  const { data, error } = await client.from("whatsapp_messages").update({ payload })
    .eq("organization_id", row.organization_id).eq("id", row.id).eq("status", "processing")
    .select("id").maybeSingle();
  if (error) throw new Error("Could not record the message before dispatch.");
  if (!data) throw new MessageAlreadySettled("This message is no longer processing.");
}
