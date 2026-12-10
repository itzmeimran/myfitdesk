import "server-only";
import { publicEnv } from "@/core/config/public";
import { serverEnv } from "@/core/config/server";

/**
 * Thin wrapper around Meta's Graph API / WhatsApp Cloud API. Pure HTTP —
 * no database access, no knowledge of organizations/tenants. Keeping Meta's
 * API shape isolated here (rather than scattered through actions/queries)
 * is what makes the rest of this feature testable and what let webhook
 * parsing (server/webhook.ts) stay free of it entirely.
 */

export class MetaGraphError extends Error {
  code?: number;
  errorSubcode?: number;
  details?: string;

  constructor(message: string, code?: number, errorSubcode?: number, details?: string) {
    super(message);
    this.name = "MetaGraphError";
    this.code = code;
    this.errorSubcode = errorSubcode;
    this.details = details;
  }
}

function graphVersion(): string {
  return serverEnv.META_GRAPH_API_VERSION ?? "v21.0";
}

function graphBase(): string {
  return `https://graph.facebook.com/${graphVersion()}`;
}

function requireAppCredentials(): { appId: string; appSecret: string } {
  if (!publicEnv.NEXT_PUBLIC_META_APP_ID || !serverEnv.META_APP_SECRET) {
    throw new MetaGraphError("WhatsApp isn't configured on this server yet.");
  }
  return { appId: publicEnv.NEXT_PUBLIC_META_APP_ID, appSecret: serverEnv.META_APP_SECRET };
}

function authHeader(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

// Meta's own API has no documented SLA, and the underlying fetch() has no
// default timeout of its own — an unresponsive Meta endpoint or a network
// stall would otherwise hang until the *platform* kills the serverless
// function outright, which never runs a catch block and never gets to
// record a failure. That's what previously left whatsapp_messages rows
// stuck showing "Sending" forever: a hung callMeta() call plus a request
// that could then never be retried. 20s is comfortably inside every
// caller's own function timeout (the shortest is a Server Action's
// default) while still generous for a real Graph API round trip.
const GRAPH_FETCH_TIMEOUT_MS = 20_000;

async function graphFetch(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GRAPH_FETCH_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${graphBase()}${path}`, {
      ...init,
      // Meta is the source of truth for approval and template shape. Make
      // that explicit so framework fetch caching can never turn the live
      // Templates screen into a stale catalogue.
      cache: init?.cache ?? "no-store",
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new MetaGraphError("WhatsApp didn't respond in time. Try again.");
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const error = json.error as
    | { message?: string; code?: number; error_subcode?: number; error_data?: { details?: string } }
    | undefined;

  if (!response.ok || error) {
    throw new MetaGraphError(
      error?.message ?? `Meta API request failed (HTTP ${response.status}).`,
      error?.code,
      error?.error_subcode,
      error?.error_data?.details,
    );
  }
  return json;
}

export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string; expiresIn: number | null }> {
  const { appId, appSecret } = requireAppCredentials();
  const params = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const json = await graphFetch(`/oauth/access_token?${params.toString()}`);
  return { accessToken: json.access_token as string, expiresIn: (json.expires_in as number) ?? null };
}

/** Exchanges a short-lived token (~1-2h) for a long-lived one (~60 days) —
 * the short-lived token returned directly from the Embedded Signup code
 * exchange isn't what should be stored. */
export async function getLongLivedToken(shortLivedToken: string): Promise<{ accessToken: string; expiresIn: number | null }> {
  const { appId, appSecret } = requireAppCredentials();
  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortLivedToken,
  });
  const json = await graphFetch(`/oauth/access_token?${params.toString()}`);
  return { accessToken: json.access_token as string, expiresIn: (json.expires_in as number) ?? null };
}

/** Required so Meta actually delivers webhook events (status/inbound) for
 * this WABA to this app's webhook endpoint. */
export async function subscribeAppToWaba(wabaId: string, accessToken: string): Promise<void> {
  await graphFetch(`/${wabaId}/subscribed_apps`, { method: "POST", headers: authHeader(accessToken) });
}

export async function unsubscribeAppFromWaba(wabaId: string, accessToken: string): Promise<void> {
  await graphFetch(`/${wabaId}/subscribed_apps`, { method: "DELETE", headers: authHeader(accessToken) });
}

export async function getWabaDetails(wabaId: string, accessToken: string): Promise<{ id: string; name: string | null }> {
  const json = await graphFetch(`/${wabaId}?fields=id,name`, { headers: authHeader(accessToken) });
  return { id: json.id as string, name: (json.name as string) ?? null };
}

export type PhoneNumberDetails = {
  id: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
};

export async function getPhoneNumberDetails(phoneNumberId: string, accessToken: string): Promise<PhoneNumberDetails> {
  const json = await graphFetch(`/${phoneNumberId}?fields=id,display_phone_number,verified_name,quality_rating`, {
    headers: authHeader(accessToken),
  });
  return {
    id: json.id as string,
    displayPhoneNumber: (json.display_phone_number as string) ?? null,
    verifiedName: (json.verified_name as string) ?? null,
    qualityRating: (json.quality_rating as string) ?? null,
  };
}

/**
 * Registers a phone number for Cloud API use. A number that has just come
 * through Embedded Signup is associated with the WABA but **not yet
 * enabled for sending** — until it is registered, every send fails (Meta
 * error 133010, "Phone number not registered"). This is a distinct step
 * from verifying the number itself, which the owner already completed
 * inside the signup flow.
 *
 * `pin` is the number's six-digit two-step verification PIN. Meta requires
 * one on registration; for a number newly created through Embedded Signup
 * there is no pre-existing PIN, so this app sets its own and stores nothing
 * — a number that already has a PIN the owner chose elsewhere will be
 * rejected here (error 133005/`two_step_pin_mismatch`), which the caller
 * surfaces rather than guessing at.
 */
export async function registerPhoneNumber(phoneNumberId: string, accessToken: string, pin: string): Promise<void> {
  await graphFetch(`/${phoneNumberId}/register`, {
    method: "POST",
    headers: { ...authHeader(accessToken), "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", pin }),
  });
}

/** The Business Portfolio that owns this WABA. Stored so a support
 * conversation with Meta can identify the gym's business without another
 * round trip, and so a future Tech Provider flow has the id it needs. */
export async function getWabaOwnerBusinessId(wabaId: string, accessToken: string): Promise<string | null> {
  const json = await graphFetch(`/${wabaId}?fields=owner_business_info`, { headers: authHeader(accessToken) });
  const owner = json.owner_business_info as { id?: string } | undefined;
  return typeof owner?.id === "string" ? owner.id : null;
}

export type WhatsAppTemplateComponent = {
  type?: string;
  format?: string;
  text?: string;
  example?: {
    body_text_named_params?: Array<{ param_name?: string }>;
  };
  buttons?: Array<Record<string, unknown>>;
};

export type WhatsAppTemplateMetadata = {
  id?: string;
  name: string;
  language: string;
  status: string;
  category?: "AUTHENTICATION" | "MARKETING" | "UTILITY" | string;
  parameterFormat: "named" | "positional";
  components: WhatsAppTemplateComponent[];
};

function parseTemplateMetadata(row: Record<string, unknown>): WhatsAppTemplateMetadata {
  const format = String(row.parameter_format ?? "POSITIONAL").toLowerCase();
  return {
    id: typeof row.id === "string" ? row.id : undefined,
    name: String(row.name ?? ""),
    language: String(row.language ?? ""),
    status: String(row.status ?? "UNKNOWN"),
    category: typeof row.category === "string" ? row.category : undefined,
    parameterFormat: format === "named" ? "named" : "positional",
    components: Array.isArray(row.components) ? (row.components as WhatsAppTemplateComponent[]) : [],
  };
}

/**
 * Live template catalogue for one WABA. Nothing is cached: the Templates tab
 * calls this during request-time rendering so an approval, pause or rejection
 * in WhatsApp Manager is reflected on the next page load/refresh.
 */
export async function listWhatsAppTemplates(wabaId: string, accessToken: string): Promise<WhatsAppTemplateMetadata[]> {
  const rows: WhatsAppTemplateMetadata[] = [];
  let after: string | null = null;

  for (let page = 0; page < 10; page += 1) {
    const query = new URLSearchParams({
      fields: "id,name,status,category,language,parameter_format,components",
      limit: "100",
    });
    if (after) query.set("after", after);

    const json = await graphFetch(`/${wabaId}/message_templates?${query.toString()}`, {
      headers: authHeader(accessToken),
    });
    const pageRows = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : [];
    rows.push(...pageRows.map(parseTemplateMetadata).filter((row) => row.name.length > 0));

    const paging = json.paging as { cursors?: { after?: string }; next?: string } | undefined;
    const nextAfter = paging?.cursors?.after;
    if (!paging?.next || !nextAfter || nextAfter === after) break;
    after = nextAfter;
  }

  return rows;
}

/**
 * Reads the template definition from the WABA that will actually send it.
 * Meta identifies a template by WABA + name + language, and the live
 * definition is also the only authoritative source for its parameter count.
 */
export async function getWhatsAppTemplateMetadata(params: {
  wabaId: string;
  accessToken: string;
  templateName: string;
  preferredLanguage?: string;
}): Promise<WhatsAppTemplateMetadata> {
  const template = await getWhatsAppTemplateMetadataAnyStatus({ ...params, approvedOnly: true });
  if (template.status.toUpperCase() !== "APPROVED") {
    throw new MetaGraphError(
      `The WhatsApp template "${params.templateName}" is ${template.status.toUpperCase()}, not APPROVED.`,
      132001,
    );
  }
  return template;
}

/**
 * Live metadata for a template even when it is pending, rejected, paused or
 * disabled. Owner automations use this before enqueue dispatch so an
 * unavailable template becomes an explicit, diagnosable skip rather than a
 * blind send attempt. Category also comes from this live definition; this is
 * especially important for subscription_expiry_reminder, which Meta may
 * classify as MARKETING.
 */
export async function getWhatsAppTemplateMetadataAnyStatus(params: {
  wabaId: string;
  accessToken: string;
  templateName: string;
  preferredLanguage?: string;
  /** Internal compatibility switch used by the existing approved-only
   * sender so a pending preferred language cannot hide an approved variant. */
  approvedOnly?: boolean;
}): Promise<WhatsAppTemplateMetadata> {
  const query = new URLSearchParams({
    // category is required by the OTP sender's fail-closed AUTHENTICATION
    // check. Omitting it made every otherwise-valid login_otp lookup parse
    // with category=undefined and abort before the send call.
    fields: "name,status,category,language,parameter_format,components",
    name: params.templateName,
    limit: "100",
  });
  const json = await graphFetch(`/${params.wabaId}/message_templates?${query.toString()}`, {
    headers: authHeader(params.accessToken),
  });
  const rows = Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : [];
  const matching = rows.filter(
    (row) =>
      row.name === params.templateName &&
      (!params.approvedOnly || String(row.status ?? "").toUpperCase() === "APPROVED"),
  );
  const row =
    matching.find((candidate) => candidate.language === params.preferredLanguage) ??
    matching.find((candidate) => String(candidate.language ?? "").toLowerCase().startsWith("en")) ??
    matching[0];

  if (!row) {
    throw new MetaGraphError(
      `The WhatsApp template "${params.templateName}" was not found on the configured managed WABA.`,
      132001,
    );
  }

  return parseTemplateMetadata(row);
}

export function getTemplateBodyParameterNames(template: WhatsAppTemplateMetadata): string[] {
  const body = template.components.find((component) => String(component.type ?? "").toUpperCase() === "BODY");
  const fromExample = body?.example?.body_text_named_params
    ?.map((parameter) => parameter.param_name)
    .filter((name): name is string => Boolean(name));
  if (fromExample?.length) return [...new Set(fromExample)];

  const names = [...String(body?.text ?? "").matchAll(/\{\{([a-z0-9_]+)\}\}/gi)].map((match) => match[1]);
  return [...new Set(names)];
}

export function getTemplateBodyParameterCount(template: WhatsAppTemplateMetadata): number {
  const body = template.components.find((component) => String(component.type ?? "").toUpperCase() === "BODY");
  const positions = [...String(body?.text ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]));
  return positions.length ? Math.max(...positions) : 0;
}

/**
 * Every phone number id currently registered under this WABA — the only way
 * to confirm a configured phone number and a configured WABA actually
 * belong to the same WhatsApp Business Account. Templates are approved per
 * WABA but sent from a specific phone number; if the two configured ids
 * (WHATSAPP_MANAGED_WABA_ID, WHATSAPP_MANAGED_PHONE_NUMBER_ID) don't
 * actually pair up, a live template lookup against the WABA can succeed
 * while the send itself still fails with a template-not-found-shaped error
 * from the phone number's own (different) WABA — exactly the confusing
 * "the template exists, but sending says it doesn't" shape this function
 * exists to catch before it costs a credit.
 */
export async function getWabaPhoneNumberIds(wabaId: string, accessToken: string): Promise<string[]> {
  const json = await graphFetch(`/${wabaId}/phone_numbers?fields=id&limit=100`, { headers: authHeader(accessToken) });
  const rows = Array.isArray(json.data) ? (json.data as Array<{ id?: string }>) : [];
  return rows.map((row) => row.id).filter((id): id is string => typeof id === "string");
}

export function templateHasImageHeader(template: WhatsAppTemplateMetadata): boolean {
  return template.components.some(
    (component) =>
      String(component.type ?? "").toUpperCase() === "HEADER" &&
      String(component.format ?? "").toUpperCase() === "IMAGE",
  );
}

export function templateHasDocumentHeader(template: WhatsAppTemplateMetadata): boolean {
  return template.components.some(
    (component) =>
      String(component.type ?? "").toUpperCase() === "HEADER" &&
      String(component.format ?? "").toUpperCase() === "DOCUMENT",
  );
}

/** A PDF (or other file) already uploaded with `uploadWhatsAppMedia`, shown as
 * the template's DOCUMENT header. `filename` is what the recipient sees. */
export type WhatsAppHeaderDocument = { id: string; filename: string };

function documentHeaderComponent(document: WhatsAppHeaderDocument): Record<string, unknown> {
  return { type: "header", parameters: [{ type: "document", document: { id: document.id, filename: document.filename } }] };
}

export async function sendTemplateMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
  headerImageId?: string;
  headerDocument?: WhatsAppHeaderDocument;
  /** Dynamic URL-button suffix for button index 0. Omit for templates whose
   * HTTPS URL is fully static in WhatsApp Manager. */
  urlButtonParameter?: string;
  /** Returned unchanged in Meta status webhooks. Owner queue rows use their
   * durable row ID so a webhook can reconcile a send even if the worker
   * exits after Meta accepts it but before the response is persisted. */
  bizOpaqueCallbackData?: string;
}): Promise<{ metaMessageId: string }> {
  const components: Record<string, unknown>[] = [];
  if (params.headerImageId) {
    components.push({ type: "header", parameters: [{ type: "image", image: { id: params.headerImageId } }] });
  }
  if (params.headerDocument) components.push(documentHeaderComponent(params.headerDocument));
  if (params.bodyParameters.length) {
    components.push({ type: "body", parameters: params.bodyParameters.map((text) => ({ type: "text", text })) });
  }
  if (params.urlButtonParameter !== undefined) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: params.urlButtonParameter }],
    });
  }

  const json = await graphFetch(`/${params.phoneNumberId}/messages`, {
    method: "POST",
    headers: { ...authHeader(params.accessToken), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: params.to,
      type: "template",
      ...(params.bizOpaqueCallbackData ? { biz_opaque_callback_data: params.bizOpaqueCallbackData } : {}),
      template: {
        name: params.templateName,
        language: { code: params.languageCode },
        components: components.length ? components : undefined,
      },
    }),
  });

  const messages = json.messages as Array<{ id?: string }> | undefined;
  const metaMessageId = messages?.[0]?.id;
  if (!metaMessageId) {
    throw new MetaGraphError("Meta accepted the request but returned no message id.");
  }
  return { metaMessageId };
}

/**
 * Sends a template message using Meta's NAMED parameter format — each body
 * parameter carries its own `parameter_name`, matching the variable names
 * the template was actually approved with, rather than filling `{{1}}`,
 * `{{2}}`, … positionally. Required for `membership_expiry_reminder` (see
 * meta-managed-templates.ts) and for any future managed template that Meta
 * approves with named variables.
 *
 * A deliberately separate function from `sendTemplateMessage` above rather
 * than a shared one with a format flag: every existing caller of that
 * function passes a plain `string[]` and must keep working completely
 * unchanged (spec: "existing OWN_WABA behavior is not broken") — branching
 * inside one function on the shape of `bodyParameters` would make that
 * contract implicit instead of explicit at the call site.
 */
export async function sendNamedTemplateMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  languageCode: string;
  namedParameters: Record<string, string>;
  headerText?: { parameter_name: string; text: string };
  /** A media id already uploaded via `uploadWhatsAppMedia` — required only
   * for a template whose approved definition has an IMAGE header (see
   * `ManagedTemplateMapping.headerImage` in meta-managed-templates.ts).
   * Omitted for every other named-parameter template. */
  headerImageId?: string;
  /** A PDF header for a DOCUMENT-header template (the product-sale invoice). */
  headerDocument?: WhatsAppHeaderDocument;
  urlButtonParameter?: string;
  bizOpaqueCallbackData?: string;
}): Promise<{ metaMessageId: string }> {
  const components: Record<string, unknown>[] = [];
  if (params.headerText) components.push({ type: "header", parameters: [{ type: "text", ...params.headerText }] });
  if (params.headerDocument) components.push(documentHeaderComponent(params.headerDocument));
  if (params.headerImageId) {
    components.push({
      type: "header",
      parameters: [{ type: "image", image: { id: params.headerImageId } }],
    });
  }
  components.push({
    type: "body",
    parameters: Object.entries(params.namedParameters).map(([parameter_name, text]) => ({
      type: "text",
      parameter_name,
      text,
    })),
  });
  if (params.urlButtonParameter !== undefined) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: params.urlButtonParameter }],
    });
  }

  const json = await graphFetch(`/${params.phoneNumberId}/messages`, {
    method: "POST",
    headers: { ...authHeader(params.accessToken), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: params.to,
      type: "template",
      ...(params.bizOpaqueCallbackData ? { biz_opaque_callback_data: params.bizOpaqueCallbackData } : {}),
      template: {
        name: params.templateName,
        language: { code: params.languageCode },
        components,
      },
    }),
  });

  const messages = json.messages as Array<{ id?: string }> | undefined;
  const metaMessageId = messages?.[0]?.id;
  if (!metaMessageId) {
    throw new MetaGraphError("Meta accepted the request but returned no message id.");
  }
  return { metaMessageId };
}

/** Authentication templates require the same code in the BODY and the
 * Copy Code URL button component. Keeping this Cloud API shape here avoids
 * teaching auth routes about Meta payload details. */
export async function sendAuthenticationTemplateMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  templateName: string;
  languageCode: string;
  code: string;
  callbackId?: string;
}): Promise<{ metaMessageId: string }> {
  const json = await graphFetch(`/${params.phoneNumberId}/messages`, {
    method: "POST",
    headers: { ...authHeader(params.accessToken), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: params.to,
      ...(params.callbackId ? { biz_opaque_callback_data: params.callbackId } : {}),
      type: "template",
      template: {
        name: params.templateName,
        language: { code: params.languageCode },
        components: [
          { type: "body", parameters: [{ type: "text", text: params.code }] },
          {
            type: "button",
            sub_type: "url",
            index: "0",
            parameters: [{ type: "text", text: params.code }],
          },
        ],
      },
    }),
  });

  const metaMessageId = (json.messages as Array<{ id?: string }> | undefined)?.[0]?.id;
  if (!metaMessageId) throw new MetaGraphError("Meta accepted the request but returned no message id.");
  return { metaMessageId };
}

/**
 * Uploads a binary (here, always the rendered receipt PNG) to Meta's Media
 * API and returns its media id — the id a template's IMAGE header
 * component references (`{ type: "image", image: { id } }`), never a URL.
 *
 * Uploading bytes directly, rather than pointing Meta at a public URL, is
 * the deliberate choice: this app's other stored images (member avatars,
 * receipts) are either private (R2) or simply don't have a public,
 * permanent address, and a payment receipt is not something that should be
 * reachable by anyone who guesses a URL anyway. The media id this returns
 * is single-use for one outbound message; nothing here stores it.
 */
export async function uploadWhatsAppMedia(
  phoneNumberId: string,
  accessToken: string,
  file: Buffer,
  mimeType: string,
  filename = "receipt.png",
): Promise<{ mediaId: string }> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("file", new Blob([new Uint8Array(file)], { type: mimeType }), filename);

  // Keep media uploads under the same timeout/error handling as every
  // other Graph request. This used to call fetch() directly with no
  // timeout, so a stalled receipt-image upload could outlive the
  // serverless invocation. The process was then killed before the queue
  // row could be put back, leaving it in `processing` until stale-lock
  // recovery ran much later.
  const json = await graphFetch(`/${phoneNumberId}/media`, {
    method: "POST",
    headers: authHeader(accessToken),
    body: form,
  });
  const mediaId = json.id as string | undefined;
  if (!mediaId) {
    throw new MetaGraphError("Meta accepted the media upload but returned no media id.");
  }
  return { mediaId };
}
