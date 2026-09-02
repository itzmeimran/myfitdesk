import "server-only";
import { headers } from "next/headers";

/** Builds this request's origin from headers — there's no site-URL env var yet, so this stays
 *  header-derived to work on both local dev and the Vercel deployment (myfitdesk.vercel.app). */
export async function resolveOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const proto =
    requestHeaders.get("x-forwarded-proto") ??
    (process.env.NODE_ENV === "development" ? "http" : "https");
  return `${proto}://${host}`;
}
