import "server-only";
import { S3Client } from "@aws-sdk/client-s3";
import { serverEnv } from "@/core/config/server";

/**
 * The three R2 buckets this app can write to. "legacy" is the single
 * pre-migration bucket (R2_BUCKET_NAME) that today holds every asset kind
 * mixed together — member avatars, ID cards, gym logos, inventory product
 * images and expense receipts all in one place. "public" and "private" are
 * the two buckets the R2 storage migration introduces (see CLAUDE.md's "R2
 * storage migration" note): "public" for gym logos and product images,
 * served through a durable CDN URL; "private" for member avatars, ID cards
 * and expense receipts, served only through short-lived presigned GET URLs.
 * Each target has its own bucket name and its own bucket-scoped
 * credentials — "public" and "private" share R2_ACCOUNT_ID with "legacy"
 * (one Cloudflare account, three buckets), never its access key/secret, so
 * a leaked public-bucket key can never read or write the private bucket.
 */
export type R2Target = "legacy" | "public" | "private";

/**
 * The four rollout modes the R2 storage migration moves through, in the
 * order described in CLAUDE.md's "R2 storage migration" note:
 *
 *  - "legacy" — current production behavior only. Every read and write
 *    goes to the single legacy bucket, exactly as before this migration.
 *    This is the ONLY mode production runs today, and the default whenever
 *    R2_STORAGE_ROLLOUT_MODE is missing or unrecognized.
 *  - "mirror" — reads stay on the legacy bucket; writes go to the legacy
 *    bucket AND the domain's new public/private bucket (best-effort,
 *    logged on failure, never blocking).
 *  - "prefer-target" — writes stay mirrored exactly as in "mirror"; reads
 *    try the new bucket first and fall back to legacy when the object
 *    isn't there yet (observably — see r2-router.ts's RoutedReadResult).
 *  - "target" — the new public/private buckets become authoritative for
 *    both reads and writes. The legacy bucket is no longer written to, but
 *    is never touched/deleted by this migration either.
 */
export type R2RolloutMode = "legacy" | "mirror" | "prefer-target" | "target";

const ROLLOUT_MODES: readonly R2RolloutMode[] = ["legacy", "mirror", "prefer-target", "target"];

/** The pure normalization rule, factored out so it's directly unit
 * testable with arbitrary input strings — no env var, no module reload, no
 * process.env mutation required. A missing or malformed value degrades to
 * "legacy" here, at the point of use, rather than failing the whole app's
 * env validation at boot — the rollout-safety guarantee the R2 storage
 * migration plan requires: merely deploying this code, or merely setting
 * this var to something unrecognized, must never change production
 * storage behavior. `resolveR2RolloutMode()` below is the only production
 * call site. */
export function normalizeR2RolloutMode(raw: string | null | undefined): R2RolloutMode {
  const trimmed = raw?.trim().toLowerCase();
  if (trimmed && (ROLLOUT_MODES as readonly string[]).includes(trimmed)) {
    return trimmed as R2RolloutMode;
  }
  return "legacy";
}

/** R2_STORAGE_ROLLOUT_MODE, normalized. */
export function resolveR2RolloutMode(): R2RolloutMode {
  return normalizeR2RolloutMode(serverEnv.R2_STORAGE_ROLLOUT_MODE);
}

export interface R2TargetConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/** Pure completeness check, factored out so "missing configuration" is
 * directly unit testable against a plain object — no env var required. */
export function isR2TargetConfigComplete(cfg: Partial<R2TargetConfig>): cfg is R2TargetConfig {
  return Boolean(cfg.accountId && cfg.accessKeyId && cfg.secretAccessKey && cfg.bucket);
}

function readTargetConfig(target: R2Target): Partial<R2TargetConfig> {
  const accountId = serverEnv.R2_ACCOUNT_ID;
  if (target === "legacy") {
    return {
      accountId,
      accessKeyId: serverEnv.R2_ACCESS_KEY_ID,
      secretAccessKey: serverEnv.R2_SECRET_ACCESS_KEY,
      bucket: serverEnv.R2_BUCKET_NAME,
    };
  }
  if (target === "public") {
    return {
      accountId,
      accessKeyId: serverEnv.R2_PUBLIC_ACCESS_KEY_ID,
      secretAccessKey: serverEnv.R2_PUBLIC_SECRET_ACCESS_KEY,
      bucket: serverEnv.R2_PUBLIC_BUCKET_NAME,
    };
  }
  return {
    accountId,
    accessKeyId: serverEnv.R2_PRIVATE_ACCESS_KEY_ID,
    secretAccessKey: serverEnv.R2_PRIVATE_SECRET_ACCESS_KEY,
    bucket: serverEnv.R2_PRIVATE_BUCKET_NAME,
  };
}

function targetEnvVarLabel(target: R2Target): string {
  switch (target) {
    case "legacy":
      return "R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME";
    case "public":
      return "R2_ACCOUNT_ID / R2_PUBLIC_ACCESS_KEY_ID / R2_PUBLIC_SECRET_ACCESS_KEY / R2_PUBLIC_BUCKET_NAME";
    case "private":
      return "R2_ACCOUNT_ID / R2_PRIVATE_ACCESS_KEY_ID / R2_PRIVATE_SECRET_ACCESS_KEY / R2_PRIVATE_BUCKET_NAME";
  }
}

/** Each target is validated independently — a deployment can have the
 * legacy bucket configured and nothing else (today's production), or the
 * new public/private buckets configured and the legacy bucket retired
 * (post-cleanup), without either affecting the other's readiness check. */
export function isR2TargetConfigured(target: R2Target): boolean {
  return isR2TargetConfigComplete(readTargetConfig(target));
}

export function requireR2TargetConfig(target: R2Target): R2TargetConfig {
  const c = readTargetConfig(target);
  if (!isR2TargetConfigComplete(c)) {
    throw new Error(
      `Cloudflare R2 (${target}) isn't configured for this deployment (set ${targetEnvVarLabel(target)}).`,
    );
  }
  return c;
}

// One cached S3Client per target — credentials don't change at runtime and
// the client holds no per-request state. Keyed by target, invalidated by
// access-key-id so a credential rotation (env var changed, process
// restarted) never silently reuses a stale client. Never let one target's
// client be substituted for another's — that would be exactly the "silently
// substitute public storage for private storage" failure the migration
// plan forbids, which is why this is a Map keyed by target rather than a
// single slot.
const clientCache = new Map<R2Target, { client: S3Client; accessKeyId: string }>();

export function r2Client(target: R2Target = "legacy"): { client: S3Client; bucket: string } {
  const cfg = requireR2TargetConfig(target);
  const cached = clientCache.get(target);
  if (cached && cached.accessKeyId === cfg.accessKeyId) {
    return { client: cached.client, bucket: cfg.bucket };
  }
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // Required by R2's S3 implementation (AWS S3 itself defaults to
    // virtual-hosted-style addressing).
    forcePathStyle: true,
  });
  clientCache.set(target, { client, accessKeyId: cfg.accessKeyId });
  return { client, bucket: cfg.bucket };
}

// --- Back-compat wrappers. Every pre-migration call site
// (`r2Client()`, `isR2Configured()`, `requireR2Config()`) keeps working
// completely unchanged — all three always resolve against the legacy
// bucket, exactly as they did before this file supported more than one
// target. Nothing about their behavior changed. ---

export function isR2Configured(): boolean {
  return isR2TargetConfigured("legacy");
}

export function requireR2Config(): R2TargetConfig {
  return requireR2TargetConfig("legacy");
}

/**
 * Resolves the app-wide `AVATAR_STORAGE_PROVIDER` switch into an actual
 * provider choice for one dual-provider storage module (member avatars, ID
 * cards, gym logos, expense receipts). "auto" (the default) prefers R2
 * whenever it's actually usable — Supabase Storage is the fallback for a
 * deployment that hasn't finished setting up R2, never the other way round.
 * An explicit "r2" or "supabase" in env always wins, for a deployment that
 * wants to pin one side (e.g. to keep reading data that only ever lived in
 * Supabase). `r2Ready` lets a caller require more than the four core R2
 * vars — gym logos also need R2_LEGACY_PUBLIC_URL_BASE, which member
 * avatars and ID cards don't (see gym-logo-storage.ts).
 *
 * This switch is entirely independent of `resolveR2RolloutMode()` above:
 * this one decides Supabase vs. "the R2 world"; the rollout mode only ever
 * matters once "the R2 world" has already been chosen, and decides *which*
 * R2 bucket(s) within it.
 */
export function resolveStorageProvider(r2Ready: boolean = isR2Configured()): "r2" | "supabase" {
  const explicit = serverEnv.AVATAR_STORAGE_PROVIDER;
  if (explicit === "r2") return "r2";
  if (explicit === "supabase") return "supabase";
  return r2Ready ? "r2" : "supabase";
}
