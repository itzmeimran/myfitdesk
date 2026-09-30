import "server-only";
import { serverEnv } from "@/core/config/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_KEY_CHARS_RE = /^[A-Za-z0-9/_.-]+$/;

export class InvalidR2ObjectKeyError extends Error {}

/**
 * Validates an R2 object key is well-formed and tenant-scoped before it is
 * ever handed to an S3 command or turned into a URL. Rejects exactly the
 * shapes the R2 storage migration plan calls out: an absolute URL, a
 * leading slash, a `..`/`.`/empty path segment, a backslash, and a key
 * whose first segment (the tenant/organization id) isn't a real UUID.
 *
 * Every key builder in this app (memberAvatarKey, memberIdCardKey,
 * gymLogoKey, productImageKey, expenseReceiptKey) always puts
 * organization_id first — enforcing that here also catches a caller
 * passing something that was never a real object key at all (a full URL, a
 * stray path from another system, user-supplied input that was never meant
 * to reach storage).
 */
export function validateR2ObjectKey(key: string): void {
  if (!key || typeof key !== "string") {
    throw new InvalidR2ObjectKeyError("Object key must be a non-empty string.");
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(key) || key.startsWith("//")) {
    throw new InvalidR2ObjectKeyError(`Object key must not be an absolute URL: "${key}"`);
  }
  if (key.startsWith("/")) {
    throw new InvalidR2ObjectKeyError(`Object key must not start with "/": "${key}"`);
  }
  if (key.includes("\\")) {
    throw new InvalidR2ObjectKeyError(`Object key must not contain backslashes: "${key}"`);
  }
  const segments = key.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new InvalidR2ObjectKeyError(
      `Object key must not contain "..", "." or empty path segments: "${key}"`,
    );
  }
  if (!SAFE_KEY_CHARS_RE.test(key)) {
    throw new InvalidR2ObjectKeyError(`Object key contains characters that aren't allowed: "${key}"`);
  }
  if (!UUID_RE.test(segments[0])) {
    throw new InvalidR2ObjectKeyError(
      `Object key must start with a tenant/organization id (uuid): "${key}"`,
    );
  }
}

export type R2KeyClassification = "public" | "private" | "unknown";

/**
 * Classifies a key by the domain segment every key builder in this app
 * puts second — the "approved provider routing" table from the R2 storage
 * migration plan:
 *
 *   public:  {orgId}/gym-logo.webp            (gymLogoKey)
 *            {orgId}/inventory/{productId}...  (productImageKey)
 *   private: {orgId}/members/...               (memberAvatarKey, memberIdCardKey)
 *            {orgId}/expenses/...               (expenseReceiptKey)
 *            {orgId}/inventory-purchases/...    (inventoryPurchaseReceiptKey)
 *
 * This is a real runtime guard, not just documentation: `buildPublicR2Url`
 * below refuses to build a CDN URL for anything that doesn't classify as
 * "public", so a private key (member avatar, ID card, expense receipt) can
 * never accidentally turn into a public CDN URL even if a future caller
 * wires the wrong key into the wrong resolver.
 */
export function classifyR2ObjectKey(key: string): R2KeyClassification {
  const segments = key.split("/");
  const second = segments[1];
  if (second === "gym-logo.webp" || second === "inventory") return "public";
  if (second === "members" || second === "expenses" || second === "inventory-purchases") {
    return "private";
  }
  return "unknown";
}

/** Pure "is this base set, and normalized" check, factored out so it's
 * directly unit testable without touching env vars. */
export function requirePublicUrlBase(base: string | null | undefined): string {
  if (!base) {
    throw new Error(
      "R2_PUBLIC_URL_BASE isn't set — the public R2 bucket needs a durable public URL base " +
        "(e.g. https://cdn.myfitdesk.app) to serve gym logos / product images.",
    );
  }
  return base.replace(/\/+$/, "");
}

/** Pure URL join, factored out so URL construction is directly unit
 * testable without touching env vars. Assumes `key` has already been
 * validated/classified by the caller — `buildPublicR2Url` below is the
 * production entry point that does both before ever reaching this. */
export function composePublicR2Url(base: string, key: string): string {
  return `${base.replace(/\/+$/, "")}/${key}`;
}

/**
 * Centralized public-URL construction for the "public" R2 target
 * (myfitdesk-public / R2_PUBLIC_URL_BASE) — the ONLY place in the app that
 * builds a CDN URL for the new public-bucket architecture (requirement #4
 * of the R2 storage migration plan). Only ever call this for a key that
 * classifies as a public asset (gym logo, product image); it throws
 * otherwise, including for anything unrecognized. Never call this for a
 * member avatar, ID card, or expense receipt key — those must only ever be
 * served through `signR2TargetGetUrl` (r2-router.ts).
 *
 * Validation and classification run BEFORE the R2_PUBLIC_URL_BASE check —
 * so a private-classified key is refused even in a deployment that hasn't
 * configured the public bucket's URL base at all, and that refusal is
 * reachable in a test without needing the env var set.
 */
export function buildPublicR2Url(key: string): string {
  validateR2ObjectKey(key);
  const classification = classifyR2ObjectKey(key);
  if (classification !== "public") {
    throw new InvalidR2ObjectKeyError(
      `Refusing to build a public CDN URL for a "${classification}" object key: "${key}". ` +
        "Private assets (member avatars, ID cards, expense receipts) must only ever be served through a short-lived presigned URL.",
    );
  }
  const base = requirePublicUrlBase(serverEnv.R2_PUBLIC_URL_BASE);
  return composePublicR2Url(base, key);
}

export class R2TenantMismatchError extends Error {}

/** All private R2 GET URLs use one short lifetime. Keeping this beside the
 * private-key authorization guard prevents avatars, ID cards and receipts
 * from silently drifting to different expiry policies. */
export const PRIVATE_SIGNED_URL_TTL_SECONDS = 600;

/**
 * Defense-in-depth: confirms an object key's leading tenant segment
 * matches the organization id the caller has already been authorized for.
 * Every key builder in this app (memberAvatarKey, memberIdCardKey,
 * gymLogoKey, productImageKey, expenseReceiptKey) already puts
 * organization_id first, and every existing call site already derives that
 * argument from `ctx.organization.id` post-authorization (see
 * getSessionContext()) — signing/URL-building never happens before that
 * check runs. This guard exists so any path handling a caller-relative key
 * can assert that contract explicitly rather than relying on it only being
 * true by construction; it never replaces the authorization check itself
 * (requirement #6 of the R2 storage migration plan — "private signing must
 * happen only after the existing organization/authorization checks").
 */
export function assertObjectKeyBelongsToOrganization(key: string, organizationId: string): void {
  validateR2ObjectKey(key);
  const [tenantSegment] = key.split("/");
  if (tenantSegment !== organizationId) {
    throw new R2TenantMismatchError(
      `Object key "${key}" does not belong to organization "${organizationId}".`,
    );
  }
}

/**
 * Last-line guard for every private signing path. The application must have
 * already authorized `organizationId`; this function then proves that the
 * database-derived key belongs to that organization and is actually a
 * private-domain key before an R2 bearer URL can be minted.
 */
export function assertPrivateObjectKeyAccess(key: string, organizationId: string): void {
  assertObjectKeyBelongsToOrganization(key, organizationId);
  const classification = classifyR2ObjectKey(key);
  if (classification !== "private") {
    throw new InvalidR2ObjectKeyError(
      `Refusing to sign a "${classification}" object key as private: "${key}".`,
    );
  }
}
