/**
 * Turns a gym name into a URL-safe slug for `organizations.slug`. Not
 * customer-facing yet (this trimmed app has no `/o/[orgSlug]` routing), so a
 * random suffix on every call is fine — it just needs to not collide.
 */
export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || "gym"}-${suffix}`;
}
