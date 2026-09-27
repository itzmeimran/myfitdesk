/** Accept only same-site dashboard destinations. This keeps App Link login
 * continuity without turning the login page into an open redirect. */
export function safeDashboardReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/dashboard")) return "/dashboard";
  try {
    const url = new URL(value, "https://myfitdesk.invalid");
    if (url.origin !== "https://myfitdesk.invalid" || !url.pathname.startsWith("/dashboard")) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/dashboard";
  }
}
