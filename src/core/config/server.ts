import "server-only";
import { z } from "zod";
import { publicEnv } from "./public";

const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(1),
  // All optional: the WhatsApp integration degrades to a clear "not
  // configured" error at the point of use (see features/whatsapp) rather
  // than failing the whole app's env validation for deployments that never
  // set up Meta at all.
  META_APP_SECRET: z.string().min(1).optional(),
  META_VERIFY_TOKEN: z.string().min(1).optional(),
  META_GRAPH_API_VERSION: z.string().min(1).optional(),
  // Recommended production setup (Meta "Tech Provider"): one long-lived
  // System User token on MyFitDesk's own Business, granted access to every
  // connected gym's WABA through Embedded Signup. When set, this is used
  // for every org instead of a per-gym stored token — no per-gym token
  // refresh to manage. See CLAUDE.md for how to generate one.
  WHATSAPP_SYSTEM_USER_TOKEN: z.string().min(1).optional(),
  // MyFitDesk's OWN WhatsApp Business Account — the "managed" sender
  // (src/features/whatsapp/server/sender-resolution.ts) used when a gym has
  // NOT connected its own number via Embedded Signup, so it can still send
  // WhatsApp (consuming the same credits) through MyFitDesk's shared number.
  // Deliberately separate from the per-gym OWN_WABA path above — never
  // confuse the two. NEVER hard-code the real production WABA/phone-number
  // id anywhere in code; both are configured here, read only server-side.
  // See CLAUDE.md for the confirmed production WABA id and how the
  // corresponding Phone Number ID was resolved — this app has no way to
  // discover it on its own (Meta's API returns it, but only to a caller
  // that already holds a valid access token for this WABA).
  WHATSAPP_MANAGED_WABA_ID: z.string().min(1).optional(),
  WHATSAPP_MANAGED_PHONE_NUMBER_ID: z.string().min(1).optional(),
  // The access token used for managed sends. Optional on its own — when
  // unset, falls back to WHATSAPP_SYSTEM_USER_TOKEN above (in practice the
  // same Meta Business very plausibly owns both the Tech Provider System
  // User and the managed WABA, so one token may already cover both). Set
  // this explicitly only if the managed WABA needs a distinct token.
  WHATSAPP_MANAGED_ACCESS_TOKEN: z.string().min(1).optional(),
  // HMAC pepper for short-lived WhatsApp login codes. Keep independent of
  // Supabase/Meta credentials so a database-only leak cannot brute-force a
  // six-digit hash offline. Generate with `openssl rand -base64 32`.
  AUTH_OTP_PEPPER: z.string().min(32).optional(),
  // 32 bytes, base64-encoded (e.g. `openssl rand -base64 32`). Only
  // required when WHATSAPP_SYSTEM_USER_TOKEN is unset, since that's the
  // only case where a per-gym access token is ever written to the database.
  WHATSAPP_TOKEN_ENCRYPTION_KEY: z.string().min(1).optional(),
  // Neutral-named encryption key for any other at-rest secret (currently:
  // payment-gateway API credentials — see src/core/crypto/secret-box.ts).
  // Falls back to WHATSAPP_TOKEN_ENCRYPTION_KEY if unset.
  SECRET_ENCRYPTION_KEY: z.string().min(1).optional(),
  // All optional, same "degrade to a clear not-configured error" reasoning
  // as the WhatsApp vars above. Resend's SMTP credentials — see
  // src/features/email/transporter.ts. Never NEXT_PUBLIC_*.
  RESEND_SMTP_HOST: z.string().min(1).optional(),
  RESEND_SMTP_PORT: z.coerce.number().int().positive().optional(),
  RESEND_SMTP_USER: z.string().min(1).optional(),
  RESEND_SMTP_PASSWORD: z.string().min(1).optional(),
  // Both default in code (src/features/email/email.service.ts) to
  // no-reply@myfitdesk.app / "MyFitDesk" — set here only to override.
  EMAIL_FROM: z.string().min(1).optional(),
  EMAIL_FROM_NAME: z.string().min(1).optional(),
  // Shared secret for the reminder cron (src/app/api/cron/reminders) —
  // Vercel Cron sends this as `Authorization: Bearer <value>` when it's
  // set as a project env var named exactly CRON_SECRET (Vercel's own
  // documented convention). Optional: unset, the route just refuses every
  // request rather than failing the whole app's env validation.
  CRON_SECRET: z.string().min(1).optional(),
  // How many WhatsApp queue rows one drain pass claims per batch, and how
  // many batches one cron invocation runs before stopping — spec
  // requirement 5's "batch size and concurrency configurable". Both
  // optional with conservative defaults (see
  // src/app/api/cron/whatsapp-reminders) so a deployment that never sets
  // them still behaves safely.
  WHATSAPP_QUEUE_BATCH_SIZE: z.coerce.number().int().positive().max(200).optional(),
  WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN: z.coerce.number().int().positive().max(200).optional(),
  // Canonical HTTPS origin used in Meta template buttons. Because the same
  // URL must remain a valid browser fallback and may also be claimed by
  // Android App Links / iOS Universal Links, custom schemes are rejected.
  MYFITDESK_APP_BASE_URL: z
    .string()
    .url()
    .refine((value) => new URL(value).protocol === "https:", "Must use HTTPS")
    .optional(),
  // MyFitDesk's OWN Razorpay account — used to bill gym owners for their
  // SaaS package (features/billing/). This is the production path for that
  // flow, not a fallback.
  //
  // Do NOT confuse these with a gym's own gateway credentials: a gym
  // collecting from its members uses the account it connected in Settings
  // (payment_gateway_integrations), which is never read from env. Two
  // accounts, two directions of money — see
  // features/billing/server/platform-gateway.ts.
  //
  // Optional so a deployment that hasn't set up billing still boots; the
  // billing screen then says so instead of showing a button that fails.
  RAZORPAY_KEY_ID: z.string().min(1).optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Explicit rollout switch. Missing means off, including on production.
  PLATFORM_AUTOPAY_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  RAZORPAY_BILLING_ENVIRONMENT: z.enum(["test", "live"]).optional(),
  // Cloudflare R2 — the second member-avatar storage backend, selected via
  // AVATAR_STORAGE_PROVIDER (see src/core/storage/avatar-storage.ts). All
  // four optional together, same "degrade to a clear error at the point of
  // use" reasoning as the WhatsApp/email/SMS vars above: a deployment that
  // never sets these still boots and keeps serving avatars from Supabase
  // Storage, which stays the default provider. Never NEXT_PUBLIC_* — R2
  // credentials must never reach the browser (only
  // src/core/storage/providers/r2-avatar-provider.ts reads them).
  R2_ACCOUNT_ID: z.string().min(1).optional(),
  R2_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  R2_BUCKET_NAME: z.string().min(1).optional(),
  // Only needed for the gym-logo half of the LEGACY R2 bucket, not member
  // avatars. Member avatars are served through a short-lived presigned URL
  // (private bucket, resolved fresh on every render — see
  // r2-avatar-provider.ts); a gym logo is embedded as a literal <img src>
  // in transactional emails that may be opened days later, so it needs a
  // URL that stays valid indefinitely, which a presigned URL cannot
  // provide.
  //
  // Deliberately NOT R2_PUBLIC_URL_BASE below — the R2 storage migration
  // (see CLAUDE.md's "R2 storage migration" note) repurposes that variable
  // to mean the NEW myfitdesk-public bucket's CDN root. This legacy
  // provider still writes to the single OLD bucket (R2_BUCKET_NAME), so if
  // it built its URL from R2_PUBLIC_URL_BASE, simply setting that new var
  // would silently point every gym-logo URL at an object that only exists
  // in the new bucket — exactly the "presence of new credentials changes
  // production behavior" failure the migration's rollout-safety rules
  // forbid. Unset, the legacy gym-logo R2 provider refuses with a clear
  // error rather than emitting a URL that will 403 (which — before this
  // var existed — meant it fell back to Supabase Storage; nothing about
  // that changes here).
  R2_LEGACY_PUBLIC_URL_BASE: z.string().url().optional(),
  // "auto" (default) prefers R2 for every *new* avatar/ID-card/gym-logo/
  // expense-receipt write whenever R2 is actually configured, falling back
  // to Supabase Storage only when it isn't — see
  // src/core/storage/r2-client.ts's resolveStorageProvider(). "supabase" or
  // "r2" pins one side explicitly regardless of what's configured — useful
  // for a deployment that wants to keep reading data that only ever lived
  // in one provider. Not per-record; see avatar-storage.ts's own doc
  // comment.
  AVATAR_STORAGE_PROVIDER: z.enum(["auto", "supabase", "r2"]).default("auto"),

  // ---------------------------------------------------------------------
  // R2 storage migration — public/private bucket split (see CLAUDE.md's
  // "R2 storage migration" note for the full architecture and rollout
  // plan). All optional: a deployment that hasn't set any of these still
  // behaves exactly as it did before this migration (R2_STORAGE_ROLLOUT_MODE
  // resolves to "legacy" — see resolveR2RolloutMode() in r2-client.ts — and
  // every one of these public/private vars is simply never read).
  // ---------------------------------------------------------------------
  // The new public bucket (myfitdesk-public) — gym logos, inventory/
  // product images. Bucket-scoped credentials, distinct from the legacy
  // R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY pair; shares R2_ACCOUNT_ID (one
  // Cloudflare account, three buckets).
  R2_PUBLIC_BUCKET_NAME: z.string().min(1).optional(),
  R2_PUBLIC_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_PUBLIC_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  // The public bucket's durable public URL base (e.g.
  // https://cdn.myfitdesk.app) — read by src/core/storage/r2-object-key.ts's
  // buildPublicR2Url(), the ONLY place in the app allowed to turn a "public"
  // -classified object key into a CDN URL. This is the same variable name
  // the pre-migration code already used for the legacy gym-logo provider —
  // see R2_LEGACY_PUBLIC_URL_BASE above for why that provider was moved off
  // of it rather than left to share it.
  R2_PUBLIC_URL_BASE: z.string().url().optional(),
  // The new private bucket (myfitdesk-private) — member avatars, member ID
  // cards, expense receipts. No public URL base: every read goes through a
  // short-lived presigned GET URL (src/core/storage/r2-router.ts's
  // signR2TargetGetUrl()), minted only after the caller's own
  // organization/tenant authorization check has already passed.
  R2_PRIVATE_BUCKET_NAME: z.string().min(1).optional(),
  R2_PRIVATE_ACCESS_KEY_ID: z.string().min(1).optional(),
  R2_PRIVATE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  // "legacy" | "mirror" | "prefer-target" | "target" — see
  // resolveR2RolloutMode() in r2-client.ts. Deliberately NOT a z.enum: an
  // invalid or malformed value must degrade to "legacy" rather than fail
  // the whole app's env validation at boot (rollout-safety requirement —
  // merely deploying this code, or merely setting this var to something
  // unrecognized, must never change production storage behavior). Left as
  // a plain optional string here; resolveR2RolloutMode() does the
  // normalizing-with-safe-default at the point of use.
  R2_STORAGE_ROLLOUT_MODE: z.string().optional(),
});

const parsed = serverEnvSchema.safeParse({
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  META_APP_SECRET: process.env.META_APP_SECRET,
  META_VERIFY_TOKEN: process.env.META_VERIFY_TOKEN,
  META_GRAPH_API_VERSION: process.env.META_GRAPH_API_VERSION,
  WHATSAPP_SYSTEM_USER_TOKEN: process.env.WHATSAPP_SYSTEM_USER_TOKEN,
  WHATSAPP_MANAGED_WABA_ID: process.env.WHATSAPP_MANAGED_WABA_ID,
  WHATSAPP_MANAGED_PHONE_NUMBER_ID: process.env.WHATSAPP_MANAGED_PHONE_NUMBER_ID,
  WHATSAPP_MANAGED_ACCESS_TOKEN: process.env.WHATSAPP_MANAGED_ACCESS_TOKEN,
  AUTH_OTP_PEPPER: process.env.AUTH_OTP_PEPPER,
  WHATSAPP_TOKEN_ENCRYPTION_KEY: process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY,
  SECRET_ENCRYPTION_KEY: process.env.SECRET_ENCRYPTION_KEY,
  RESEND_SMTP_HOST: process.env.RESEND_SMTP_HOST,
  RESEND_SMTP_PORT: process.env.RESEND_SMTP_PORT,
  RESEND_SMTP_USER: process.env.RESEND_SMTP_USER,
  RESEND_SMTP_PASSWORD: process.env.RESEND_SMTP_PASSWORD,
  EMAIL_FROM: process.env.EMAIL_FROM,
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
  CRON_SECRET: process.env.CRON_SECRET,
  WHATSAPP_QUEUE_BATCH_SIZE: process.env.WHATSAPP_QUEUE_BATCH_SIZE,
  WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN: process.env.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN,
  MYFITDESK_APP_BASE_URL: process.env.MYFITDESK_APP_BASE_URL,
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
  PLATFORM_AUTOPAY_ENABLED: process.env.PLATFORM_AUTOPAY_ENABLED,
  RAZORPAY_BILLING_ENVIRONMENT: process.env.RAZORPAY_BILLING_ENVIRONMENT,
  R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
  R2_LEGACY_PUBLIC_URL_BASE: process.env.R2_LEGACY_PUBLIC_URL_BASE,
  AVATAR_STORAGE_PROVIDER: process.env.AVATAR_STORAGE_PROVIDER,
  R2_PUBLIC_BUCKET_NAME: process.env.R2_PUBLIC_BUCKET_NAME,
  R2_PUBLIC_ACCESS_KEY_ID: process.env.R2_PUBLIC_ACCESS_KEY_ID,
  R2_PUBLIC_SECRET_ACCESS_KEY: process.env.R2_PUBLIC_SECRET_ACCESS_KEY,
  R2_PUBLIC_URL_BASE: process.env.R2_PUBLIC_URL_BASE,
  R2_PRIVATE_BUCKET_NAME: process.env.R2_PRIVATE_BUCKET_NAME,
  R2_PRIVATE_ACCESS_KEY_ID: process.env.R2_PRIVATE_ACCESS_KEY_ID,
  R2_PRIVATE_SECRET_ACCESS_KEY: process.env.R2_PRIVATE_SECRET_ACCESS_KEY,
  R2_STORAGE_ROLLOUT_MODE: process.env.R2_STORAGE_ROLLOUT_MODE,
});

if (!parsed.success) {
  throw new Error(
    `Invalid server environment variables:\n${parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n")}`,
  );
}

/**
 * Server-only. The `import "server-only"` above turns an accidental import
 * from a 'use client' file into a build error, not a runtime leak.
 * SUPABASE_SECRET_KEY bypasses RLS — never pass it to a component prop,
 * never log it, never expose it through an API response.
 */
export const serverEnv = {
  SUPABASE_URL: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
  SUPABASE_SECRET_KEY: parsed.data.SUPABASE_SECRET_KEY,
  META_APP_SECRET: parsed.data.META_APP_SECRET,
  META_VERIFY_TOKEN: parsed.data.META_VERIFY_TOKEN,
  META_GRAPH_API_VERSION: parsed.data.META_GRAPH_API_VERSION,
  WHATSAPP_SYSTEM_USER_TOKEN: parsed.data.WHATSAPP_SYSTEM_USER_TOKEN,
  WHATSAPP_MANAGED_WABA_ID: parsed.data.WHATSAPP_MANAGED_WABA_ID,
  WHATSAPP_MANAGED_PHONE_NUMBER_ID: parsed.data.WHATSAPP_MANAGED_PHONE_NUMBER_ID,
  WHATSAPP_MANAGED_ACCESS_TOKEN: parsed.data.WHATSAPP_MANAGED_ACCESS_TOKEN,
  AUTH_OTP_PEPPER: parsed.data.AUTH_OTP_PEPPER,
  WHATSAPP_TOKEN_ENCRYPTION_KEY: parsed.data.WHATSAPP_TOKEN_ENCRYPTION_KEY,
  SECRET_ENCRYPTION_KEY: parsed.data.SECRET_ENCRYPTION_KEY,
  RESEND_SMTP_HOST: parsed.data.RESEND_SMTP_HOST,
  RESEND_SMTP_PORT: parsed.data.RESEND_SMTP_PORT,
  RESEND_SMTP_USER: parsed.data.RESEND_SMTP_USER,
  RESEND_SMTP_PASSWORD: parsed.data.RESEND_SMTP_PASSWORD,
  EMAIL_FROM: parsed.data.EMAIL_FROM,
  EMAIL_FROM_NAME: parsed.data.EMAIL_FROM_NAME,
  CRON_SECRET: parsed.data.CRON_SECRET,
  WHATSAPP_QUEUE_BATCH_SIZE: parsed.data.WHATSAPP_QUEUE_BATCH_SIZE,
  WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN: parsed.data.WHATSAPP_QUEUE_MAX_BATCHES_PER_RUN,
  MYFITDESK_APP_BASE_URL: parsed.data.MYFITDESK_APP_BASE_URL,
  RAZORPAY_KEY_ID: parsed.data.RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET: parsed.data.RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: parsed.data.RAZORPAY_WEBHOOK_SECRET,
  PLATFORM_AUTOPAY_ENABLED: parsed.data.PLATFORM_AUTOPAY_ENABLED,
  RAZORPAY_BILLING_ENVIRONMENT: parsed.data.RAZORPAY_BILLING_ENVIRONMENT,
  R2_ACCOUNT_ID: parsed.data.R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID: parsed.data.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: parsed.data.R2_SECRET_ACCESS_KEY,
  R2_BUCKET_NAME: parsed.data.R2_BUCKET_NAME,
  R2_LEGACY_PUBLIC_URL_BASE: parsed.data.R2_LEGACY_PUBLIC_URL_BASE,
  AVATAR_STORAGE_PROVIDER: parsed.data.AVATAR_STORAGE_PROVIDER,
  R2_PUBLIC_BUCKET_NAME: parsed.data.R2_PUBLIC_BUCKET_NAME,
  R2_PUBLIC_ACCESS_KEY_ID: parsed.data.R2_PUBLIC_ACCESS_KEY_ID,
  R2_PUBLIC_SECRET_ACCESS_KEY: parsed.data.R2_PUBLIC_SECRET_ACCESS_KEY,
  R2_PUBLIC_URL_BASE: parsed.data.R2_PUBLIC_URL_BASE,
  R2_PRIVATE_BUCKET_NAME: parsed.data.R2_PRIVATE_BUCKET_NAME,
  R2_PRIVATE_ACCESS_KEY_ID: parsed.data.R2_PRIVATE_ACCESS_KEY_ID,
  R2_PRIVATE_SECRET_ACCESS_KEY: parsed.data.R2_PRIVATE_SECRET_ACCESS_KEY,
  R2_STORAGE_ROLLOUT_MODE: parsed.data.R2_STORAGE_ROLLOUT_MODE,
};
