import { getSessionContext } from "@/core/auth/get-session-context";

/**
 * The signed-in user's own gym logo, served from this origin.
 *
 * The receipt image is drawn on a canvas in the browser, and a canvas can only
 * be exported if every image on it was loaded with CORS approval. The logo
 * lives in object storage whose CORS headers we do not control (R2 sends none
 * by default), so the direct load fails and the receipt silently fell back to
 * the initials monogram. Fetching it here and re-serving it same-origin has no
 * such restriction.
 *
 * The URL is read from the caller's own organization, never from the request,
 * so this cannot be pointed at an arbitrary address.
 */
export async function GET() {
  const ctx = await getSessionContext();
  const url = ctx.organization.logo_url;
  if (!url) return new Response("Not found", { status: 404 });

  try {
    const upstream = await fetch(url, { cache: "no-store" });
    if (!upstream.ok) return new Response("Not found", { status: 404 });
    const type = upstream.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) return new Response("Not found", { status: 404 });
    return new Response(await upstream.arrayBuffer(), {
      headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
