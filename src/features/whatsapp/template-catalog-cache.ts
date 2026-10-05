import "server-only";
import { createHash } from "node:crypto";
import { unstable_cache } from "next/cache";
import { publicEnv } from "@/core/config/public";
import { serverEnv } from "@/core/config/server";

export const TEMPLATE_CATALOG_REVALIDATE_SECONDS = 15 * 60;

export function templateCatalogCacheTag(wabaId: string, accessToken: string): string {
  // Authorize/resolve the sender before using this cache. Different accounts,
  // credentials, API versions and environments must never share an entry.
  // Only the digest enters the cache key/tag, never the access token itself.
  const identity = createHash("sha256").update(JSON.stringify([
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    serverEnv.META_GRAPH_API_VERSION ?? "v21.0",
    wabaId,
    accessToken,
  ])).digest("hex");
  return `whatsapp-template-catalog-v1:${identity}`;
}

/** Next's persistent Data Cache survives serverless cold starts. Once stale,
 * page renders get the last successful catalog while Next refreshes it in
 * the background; a failed refresh leaves that successful entry intact.
 * Keep cookies, RLS clients and sender credentials outside the cached value.
 * This repo does not enable Cache Components, so use its supported Data Cache
 * API rather than requiring a whole-app migration to `use cache`.
 */
export function cachedTemplateCatalog<T>(wabaId: string, accessToken: string, load: () => Promise<T>): Promise<T> {
  const tag = templateCatalogCacheTag(wabaId, accessToken);
  return unstable_cache(load, [tag], {
    tags: [tag],
    revalidate: TEMPLATE_CATALOG_REVALIDATE_SECONDS,
  })();
}
