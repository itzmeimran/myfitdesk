import "server-only";
import { z } from "zod";

const smsEnvSchema = z.object({
  MSG91_AUTH_KEY: z.string().trim().min(1).optional(),
  MSG91_SENDER_ID: z.string().trim().min(1).optional(),
  MSG91_RENEWAL_TEMPLATE_ID: z.string().trim().min(1).optional(),
});

const parsed = smsEnvSchema.safeParse({
  MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY,
  MSG91_SENDER_ID: process.env.MSG91_SENDER_ID,
  MSG91_RENEWAL_TEMPLATE_ID: process.env.MSG91_RENEWAL_TEMPLATE_ID,
});

if (!parsed.success) {
  throw new Error(
    `Invalid MSG91 environment variables:\n${parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n")}`,
  );
}

/**
 * Server-only, and deliberately all-optional unlike serverEnv — MSG91 isn't
 * needed to boot the app, only to actually send SMS. Callers must check
 * `isSmsConfigured` (or handle sendTemplateSms's "not configured" result)
 * rather than assuming these are set.
 */
export const smsEnv = parsed.data;

export const isSmsConfigured = Boolean(
  smsEnv.MSG91_AUTH_KEY && smsEnv.MSG91_SENDER_ID && smsEnv.MSG91_RENEWAL_TEMPLATE_ID,
);
