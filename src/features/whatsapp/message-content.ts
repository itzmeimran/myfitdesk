import type { WhatsAppTemplateMetadata } from "./server/graph-client";

type Payload = Record<string, unknown>;
type Values = string[] | Record<string, string>;

function record(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Payload : {};
}

/** Only substitute original send arguments. Never interpret braces in a recipient's value. */
function interpolate(body: string, values: unknown): string | null {
  let complete = true;
  const text = body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key: string) => {
    const value = Array.isArray(values)
      ? (/^[1-9]\d*$/.test(key) ? values[Number(key) - 1] : undefined)
      : Object.hasOwn(record(values), key) ? record(values)[key] : undefined;
    if (typeof value === "string") return value;
    complete = false;
    return "";
  });
  return complete ? text : null;
}

export function withMessageContent(
  payload: Payload | null, template: WhatsAppTemplateMetadata | null, values: Values,
  media?: { imageId?: string; document?: { filename: string }; buttonParameter?: string },
): Payload {
  const body = template?.components.find(c => c.type?.toUpperCase() === "BODY")?.text;
  if (!body || !template) return { ...payload, messageContent: null };
  const header = template.components.find(c => c.type?.toUpperCase() === "HEADER");
  const footer = template.components.find(c => c.type?.toUpperCase() === "FOOTER")?.text;
  const buttons = template.components.find(c => c.type?.toUpperCase() === "BUTTONS")?.buttons ?? [];
  const buttonLines = buttons.map((button, index) => {
    const target = typeof button.url === "string" ? button.url : button.phone_number;
    const url = typeof target === "string" && index === 0 && media?.buttonParameter !== undefined
      ? target.replace("{{1}}", () => media.buttonParameter!) : target;
    return [button.text, url].filter(value => typeof value === "string").join(" — ");
  });
  const positional = Array.isArray(values);
  const key = positional ? "variables" : "namedVariables";
  const broadcastKey = positional ? "positionalValues" : "namedVariables";
  const broadcast = record(payload?.broadcastTemplate);
  const bindings = JSON.stringify(payload?.[key]) === JSON.stringify(values) ? { source: key }
    : JSON.stringify(broadcast[broadcastKey]) === JSON.stringify(values) ? { source: broadcastKey, broadcast: true }
    : { values };
  return { ...payload, messageContent: {
    body, language: template.language,
    ...bindings,
    header: media?.document?.filename ?? (media?.imageId ? "Image" : header?.text && interpolate(header.text, values)),
    footer, buttons: buttonLines,
  } };
}

export type HistoricalRun = {
  message_template: string; meta_template_name: string | null; template_language: string | null;
  template_parameter_format: string | null; scheduled_at: string | null;
};

export function historyMessageContent(payload: Payload | null, name: string | null, run?: HistoricalRun): string | null {
  const snapshot = record(payload?.messageContent);
  const broadcast = record(payload?.broadcastTemplate);
  if (typeof snapshot.body === "string") {
    const source = snapshot.broadcast ? broadcast : record(payload);
    const values = typeof snapshot.source === "string" ? source[snapshot.source] : snapshot.values;
    const body = interpolate(snapshot.body, values);
    if (body === null) return null;
    return [snapshot.header, body, snapshot.footer, ...(Array.isArray(snapshot.buttons) ? snapshot.buttons : [])]
      .filter(line => typeof line === "string" && line.length).join("\n\n");
  }
  // Scheduled campaigns re-read the catalogue at expansion. Their initial
  // run body alone cannot establish which wording was selected later.
  if (payload && !("messageContent" in payload) && run && !run.scheduled_at && name &&
      run.meta_template_name === name && run.message_template && run.message_template !== name &&
      (!payload.broadcastTemplate || (broadcast.name === name && broadcast.language === run.template_language &&
        broadcast.parameterFormat === run.template_parameter_format))) {
    const named = run.template_parameter_format === "named";
    if (!named && run.template_parameter_format !== "positional") return null;
    const values = payload.broadcastTemplate ? broadcast[named ? "namedVariables" : "positionalValues"]
      : payload[named ? "namedVariables" : "variables"];
    return interpolate(run.message_template, values);
  }
  return null;
}
