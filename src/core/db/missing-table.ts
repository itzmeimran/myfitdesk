/**
 * True when a Supabase/PostgREST error means "this table doesn't exist yet
 * on this deployment" (a migration hasn't been applied) — used across this
 * app's "degrade gracefully instead of crashing the page" fallbacks.
 *
 * There are two distinct codes for this depending on where the miss
 * happens: `PGRST205` when PostgREST's own schema cache has never heard of
 * the table at all (confirmed live — this is what a genuinely-missing
 * table actually returns), and Postgres's own `42P01` (undefined_table) as
 * a defensive fallback in case a request reaches the database directly.
 * Earlier code in this app checked only `42P01`, guessed without a live
 * Supabase connection to verify against (see CLAUDE.md) — that guess was
 * wrong for the common case, which is why this exists as one shared check
 * instead of yet another copy of the same guess.
 */
export function isMissingTableError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}
