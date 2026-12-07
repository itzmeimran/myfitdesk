import type { ExpiryPage } from "./sections";

const pages = new Map<string, { expires: number; value: Promise<ExpiryPage> }>();
const TTL_MS = 60_000;

export function clearExpiryPages() {
  pages.clear();
}

export function readExpiryPage(scope: string, params: URLSearchParams): Promise<ExpiryPage> {
  const key = scope + "?" + params;
  const cached = pages.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  const value = fetch("/api/expiry-watch?" + params, { cache: "no-store" }).then(async (response) => {
    if (!response.ok) throw new Error("Couldn't load these members.");
    return await response.json() as ExpiryPage;
  }).catch((error) => {
    if (pages.get(key)?.value === value) pages.delete(key);
    throw error;
  });
  pages.delete(key);
  if (pages.size >= 60) pages.delete(pages.keys().next().value!);
  pages.set(key, { expires: Date.now() + TTL_MS, value });
  return value;
}
