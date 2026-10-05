import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  getTemplateBodyParameterCount,
  getTemplateBodyParameterNames,
  listWhatsAppTemplates,
  type WhatsAppTemplateMetadata,
} from "@/features/whatsapp/server/graph-client";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { cachedTemplateCatalog } from "./template-catalog-cache";

export type LiveWhatsAppTemplate = {
  id: string | null;
  name: string;
  language: string;
  status: string;
  category: "utility" | "marketing" | "authentication";
  parameterFormat: "named" | "positional";
  parameterNames: string[];
  parameterCount: number;
  body: string;
  headerFormat: string | null;
  sendableByMyFitDesk: boolean;
};

export type LiveTemplateCatalog =
  | { ok: true; senderMode: "own_waba" | "managed"; templates: LiveWhatsAppTemplate[]; fetchedAt: string }
  | { ok: false; error: string; templates: []; fetchedAt: string };

function categoryOf(value: string | undefined): LiveWhatsAppTemplate["category"] {
  const normalized = String(value ?? "UTILITY").toLowerCase();
  if (normalized === "marketing" || normalized === "authentication") return normalized;
  return "utility";
}

function bodyOf(template: WhatsAppTemplateMetadata): string {
  return String(template.components.find((component) => String(component.type).toUpperCase() === "BODY")?.text ?? "");
}

function headerFormatOf(template: WhatsAppTemplateMetadata): string | null {
  const header = template.components.find((component) => String(component.type).toUpperCase() === "HEADER");
  return header?.format ? String(header.format).toUpperCase() : null;
}

function hasUnsupportedParameters(template: WhatsAppTemplateMetadata): boolean {
  return template.components.some((component) => {
    const type = String(component.type).toUpperCase();
    if (type === "BODY") return false;
    return /{{[^}]+}}/.test(JSON.stringify(component));
  });
}

/** Send/schedule checks stay live by default. Display callers can opt into
 * the persistent catalog cache without caching their RLS/sender resolution. */
export async function getLiveWhatsAppTemplateCatalog(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  options: { cached?: boolean } = {},
): Promise<LiveTemplateCatalog> {
  const fetchedAt = new Date().toISOString();
  const sender = await resolveWhatsAppSender(supabase, organizationId);
  if (sender.mode === "none") return { ok: false, error: sender.reason, templates: [], fetchedAt };
  if (!sender.wabaId) {
    return {
      ok: false,
      error: "The WhatsApp Business Account ID is not configured, so templates cannot be synced from Meta.",
      templates: [],
      fetchedAt,
    };
  }

  try {
    const wabaId = sender.wabaId;
    const accessToken = sender.accessToken;
    // Errors must throw inside the cache loader: caching an error result
    // would replace a working catalog during a temporary Meta outage.
    const load = async () => ({
      templates: await listWhatsAppTemplates(wabaId, accessToken),
      fetchedAt: new Date().toISOString(),
    });
    const loaded = options.cached
      ? await cachedTemplateCatalog(wabaId, accessToken, load)
      : await load();
    return {
      ok: true,
      senderMode: sender.mode,
      fetchedAt: loaded.fetchedAt,
      templates: loaded.templates
        .map((template) => {
          const parameterNames = getTemplateBodyParameterNames(template);
          const parameterCount =
            template.parameterFormat === "named" ? parameterNames.length : getTemplateBodyParameterCount(template);
          return {
            id: template.id ?? null,
            name: template.name,
            language: template.language,
            status: template.status.toUpperCase(),
            category: categoryOf(template.category),
            parameterFormat: template.parameterFormat,
            parameterNames,
            parameterCount,
            body: bodyOf(template),
            headerFormat: headerFormatOf(template),
            // Generic text-only broadcasts can use every approved live
            // template. Existing automated flows still require their narrow
            // internal mapping because they generate their own variables.
            sendableByMyFitDesk:
              template.status.toUpperCase() === "APPROVED" &&
              categoryOf(template.category) !== "authentication" &&
              !["IMAGE", "VIDEO", "DOCUMENT"].includes(headerFormatOf(template) ?? "") &&
              !hasUnsupportedParameters(template),
          } satisfies LiveWhatsAppTemplate;
        })
        .sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language)),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Couldn't load templates from Meta.",
      templates: [],
      fetchedAt,
    };
  }
}
