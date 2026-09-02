import "server-only";
import { smsEnv } from "./config";

export type SendTemplateSmsResult = { ok: true } | { ok: false; error: string };

/**
 * Sends one DLT-approved template SMS via MSG91's Flow API
 * (https://control.msg91.com/api/v5/flow/). India requires transactional
 * SMS to go through a pre-approved DLT template — this is not a free-text
 * send. `variables` keys must exactly match the placeholder names configured
 * on the MSG91 template (whatever you named them when creating it in the
 * MSG91 dashboard), or MSG91 rejects the request.
 */
export async function sendTemplateSms({
  mobile,
  templateId,
  variables,
}: {
  /** E.164, e.g. "+919876543210". */
  mobile: string;
  templateId: string;
  variables: Record<string, string>;
}): Promise<SendTemplateSmsResult> {
  if (!smsEnv.MSG91_AUTH_KEY) {
    return { ok: false, error: "MSG91 is not configured (missing MSG91_AUTH_KEY)." };
  }

  const mobileDigits = mobile.replace(/^\+/, "");

  let res: Response;
  try {
    res = await fetch("https://control.msg91.com/api/v5/flow/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authkey: smsEnv.MSG91_AUTH_KEY,
      },
      body: JSON.stringify({
        template_id: templateId,
        sender: smsEnv.MSG91_SENDER_ID,
        short_url: "0",
        recipients: [
          {
            mobiles: mobileDigits,
            ...variables,
          },
        ],
      }),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "MSG91 request failed." };
  }

  const body: unknown = await res.json().catch(() => null);
  const message =
    body && typeof body === "object" && "message" in body ? String(body.message) : null;
  const type = body && typeof body === "object" && "type" in body ? String(body.type) : null;

  if (!res.ok || type === "error") {
    return { ok: false, error: message ?? `MSG91 request failed (${res.status}).` };
  }

  return { ok: true };
}
