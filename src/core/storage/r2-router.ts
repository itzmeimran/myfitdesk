import "server-only";
import {
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2Client, type R2RolloutMode } from "./r2-client";
import { validateR2ObjectKey } from "./r2-object-key";

/** The two bucket classifications the R2 storage migration introduces.
 * Every `R2Target` (r2-client.ts) is either "legacy" (untouched by this
 * module) or one of these two. */
export type StorageDomain = "public" | "private";

// ---------------------------------------------------------------------
// Raw S3 operations against a "public" or "private" target bucket. Thin
// wrappers, no rollout-mode logic at all — that lives in the routed*
// functions below, which take these (or equivalents for the legacy bucket)
// as injectable callbacks so the actual mode-selection logic is unit
// testable with fake async functions and no network access whatsoever.
// ---------------------------------------------------------------------

export async function uploadToR2Target(
  domain: StorageDomain,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<void> {
  validateR2ObjectKey(key);
  const { client, bucket } = r2Client(domain);
  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
  );
  EXISTS_CACHE.delete(`${domain}:${key}`);
}

export async function removeFromR2Target(domain: StorageDomain, key: string): Promise<void> {
  validateR2ObjectKey(key);
  const { client, bucket } = r2Client(domain);
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  EXISTS_CACHE.delete(`${domain}:${key}`);
}

// A HeadObject is a billed network call per image per render. Presence rarely
// changes, so remember answers briefly per server instance: found for 10 min,
// missing for 30 s (so a fresh upload is picked up quickly). Bounded size.
const EXISTS_CACHE = new Map<string, { exists: boolean; until: number }>();
const EXISTS_CACHE_MAX = 5000;

export async function existsInR2Target(domain: StorageDomain, key: string): Promise<boolean> {
  validateR2ObjectKey(key);
  const cacheKey = `${domain}:${key}`;
  const hit = EXISTS_CACHE.get(cacheKey);
  if (hit && hit.until > Date.now()) return hit.exists;
  const remember = (exists: boolean) => {
    if (EXISTS_CACHE.size >= EXISTS_CACHE_MAX) EXISTS_CACHE.clear();
    EXISTS_CACHE.set(cacheKey, { exists, until: Date.now() + (exists ? 600_000 : 30_000) });
    return exists;
  };
  const { client, bucket } = r2Client(domain);
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return remember(true);
  } catch (err) {
    const name = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
    const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (name === "NotFound" || name === "NoSuchKey" || status === 404) return remember(false);
    throw err;
  }
}

/** Never persisted, never cached — re-signed fresh on every call, per the
 * migration plan's "presigned URLs must NEVER be persisted" rule. Signing
 * itself is local HMAC work with no network round trip. */
export async function signR2TargetGetUrl(
  domain: StorageDomain,
  key: string,
  ttlSeconds: number,
): Promise<string> {
  validateR2ObjectKey(key);
  const { client, bucket } = r2Client(domain);
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: ttlSeconds,
  });
}

// ---------------------------------------------------------------------
// Pure rollout-mode orchestration. Every parameter that touches storage is
// injected, so the mode-selection logic itself — legacy stays legacy,
// mirror writes both with legacy authoritative, prefer-target reads
// target-first with an observable fallback, target reads/writes only the
// new bucket — is testable with fake async functions and no S3 client, no
// network, no AWS credentials at all.
// ---------------------------------------------------------------------

export interface RoutedWriteOutcome {
  error: string | null;
}

export interface RoutedWriteResult {
  /** The write this call must succeed for the caller to consider the
   * operation successful — the legacy bucket in every mode except
   * "target", the target bucket once "target" is authoritative. null on
   * success. */
  error: string | null;
  /** The OTHER (mirrored) write's outcome in "mirror"/"prefer-target"
   * mode. Never blocks the caller — a failed mirror write is only ever
   * logged by the domain module that called this, per the plan's "a failed
   * mirror write must be visible/logged for retry; do not silently pretend
   * it succeeded" rule. undefined in "legacy"/"target" mode, where there is
   * no second write to report on. */
  mirrorError?: string | null;
}

export interface RoutedWriteDeps {
  legacyWrite: (key: string, buffer: Buffer, contentType: string) => Promise<RoutedWriteOutcome>;
  targetWrite: (key: string, buffer: Buffer, contentType: string) => Promise<RoutedWriteOutcome>;
}

/**
 * Decides which bucket(s) a WRITE goes to for the given rollout mode, and
 * performs it. `legacyWrite` is always the app's existing, unmodified write
 * path (whatever that domain did before this migration — the legacy R2
 * bucket, or Supabase Storage); `targetWrite` is the new public/private
 * bucket's write. In "legacy" mode `targetWrite` is never even called, so a
 * deployment that hasn't configured the new buckets at all still works
 * exactly as before this migration.
 */
export async function routedWrite(
  mode: R2RolloutMode,
  key: string,
  buffer: Buffer,
  contentType: string,
  deps: RoutedWriteDeps,
): Promise<RoutedWriteResult> {
  if (mode === "legacy") {
    return { error: (await deps.legacyWrite(key, buffer, contentType)).error };
  }
  if (mode === "target") {
    return { error: (await deps.targetWrite(key, buffer, contentType)).error };
  }
  // "mirror" and "prefer-target" both mirror writes: legacy stays
  // authoritative (its error is what the caller sees / what blocks the
  // request); the target write is best-effort and its failure is reported,
  // never swallowed, never thrown back at the caller.
  const legacyResult = await deps.legacyWrite(key, buffer, contentType);
  const targetResult = await deps
    .targetWrite(key, buffer, contentType)
    .catch((err): RoutedWriteOutcome => ({ error: err instanceof Error ? err.message : String(err) }));
  return { error: legacyResult.error, mirrorError: targetResult.error };
}

export interface RoutedRemoveDeps {
  legacyRemove: (key: string) => Promise<void>;
  targetRemove: (key: string) => Promise<void>;
}

export interface RoutedRemoveResult {
  error: string | null;
  mirrorError?: string | null;
}

export async function routedRemove(
  mode: R2RolloutMode,
  key: string,
  deps: RoutedRemoveDeps,
): Promise<RoutedRemoveResult> {
  const toOutcome = async (fn: () => Promise<void>): Promise<string | null> => {
    try {
      await fn();
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };
  if (mode === "legacy") return { error: await toOutcome(() => deps.legacyRemove(key)) };
  if (mode === "target") return { error: await toOutcome(() => deps.targetRemove(key)) };
  const [legacyError, targetError] = await Promise.all([
    toOutcome(() => deps.legacyRemove(key)),
    toOutcome(() => deps.targetRemove(key)),
  ]);
  return { error: legacyError, mirrorError: targetError };
}

export interface RoutedReadDeps<T> {
  legacyRead: (key: string) => Promise<T>;
  targetRead: (key: string) => Promise<T>;
  /** Whether the target bucket actually has this object — only ever
   * called in "prefer-target" mode, to decide whether to fall back. */
  targetExists: (key: string) => Promise<boolean>;
  /** Whether the target bucket is even configured. A "prefer-target"
   * deployment that hasn't finished setting up the new bucket yet must
   * still degrade to the legacy read, not throw — this flag lets the
   * router skip calling `targetExists` at all in that case. */
  targetConfigured: boolean;
}

export interface RoutedReadResult<T> {
  result: T;
  source: "legacy" | "target";
  /** true only when "prefer-target" mode wanted the target bucket but fell
   * back to legacy — the plan's own "fallbacks should be observable" rule.
   * A caller should log/count this, never treat it as an error. */
  fellBack: boolean;
}

export async function routedRead<T>(
  mode: R2RolloutMode,
  key: string,
  deps: RoutedReadDeps<T>,
): Promise<RoutedReadResult<T>> {
  if (mode === "legacy" || mode === "mirror") {
    return { result: await deps.legacyRead(key), source: "legacy", fellBack: false };
  }
  if (mode === "target") {
    return { result: await deps.targetRead(key), source: "target", fellBack: false };
  }
  // "prefer-target"
  if (deps.targetConfigured && (await deps.targetExists(key))) {
    return { result: await deps.targetRead(key), source: "target", fellBack: false };
  }
  return { result: await deps.legacyRead(key), source: "legacy", fellBack: true };
}
