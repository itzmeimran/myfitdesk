/**
 * Escapes a value for safe embedding inside a PostgREST `.or()`/`.ilike()`
 * filter string (e.g. `col.ilike.${value}`). PostgREST's filter grammar
 * treats `,`, `.`, `(`, `)` as reserved (list separator, operator
 * separator, and grouping) — stripping a denylist of characters from user
 * input is fragile (it's easy to miss one), and the value here still needs
 * its own `%` wildcards to work as an ILIKE pattern. PostgREST's own
 * documented escape hatch is to double-quote the value, backslash-escaping
 * any literal backslash or double quote inside it — quoting doesn't touch
 * `%`, so wildcards still work.
 */
export function quoteOrFilterValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
