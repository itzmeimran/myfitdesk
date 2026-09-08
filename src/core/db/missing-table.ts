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

/**
 * True when an error means "this *column* doesn't exist yet on this
 * deployment" — the column-level twin of the check above, for a migration
 * that adds a column to an existing table (e.g. 0027's
 * payments.provider_order_id). `PGRST204` is what PostgREST returns when a
 * write names a column its schema cache has never seen; `42703`
 * (undefined_column) is Postgres's own code, kept as the defensive
 * fallback for a request that reaches the database directly.
 */
export function isMissingColumnError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST204" || error?.code === "42703";
}

/**
 * True when an error means "this *function* doesn't exist yet on this
 * deployment" — the RPC-level twin of the two checks above, for a migration
 * that adds a `SECURITY DEFINER` function callable via `supabase.rpc(...)`
 * (e.g. `0056`'s `sell_membership_write`). `PGRST202` is what PostgREST
 * returns when a call names a function its schema cache has never seen;
 * `42883` (undefined_function) is Postgres's own code, kept as the
 * defensive fallback for a request that reaches the database directly.
 */
export function isMissingFunctionError(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}
