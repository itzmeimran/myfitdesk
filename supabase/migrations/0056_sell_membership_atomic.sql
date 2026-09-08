-- Audit finding M-18 (the remaining half): sellMembershipCore's "supersede the
-- overlapping term(s), then insert the new one" was two separate RLS-client
-- calls, not one transaction. A crash or connection drop between them left a
-- member with every overlapping term cancelled and no replacement -- no
-- compensation code can run if the process never gets back to it. The insert
-- failing was already handled (restore each superseded term to its own prior
-- status, surfaced if that itself failed), but that is damage control, not
-- atomicity: a genuine "make this one transaction" fix means neither the
-- restore code nor the crash window can exist in the first place.
--
-- A Postgres function is the only way to get that from PostgREST, which has
-- no multi-statement transaction of its own: everything a function does
-- happens inside the one statement that invokes it, so an unhandled
-- exception from the INSERT (no_overlapping_terms, the price-override check,
-- ...) rolls back the UPDATE that ran earlier in the same function call --
-- with no explicit BEGIN/EXCEPTION block needed, and no window for a crash
-- to land between the two.
create or replace function public.sell_membership_write(
  p_organization_id uuid,
  p_member_id uuid,
  p_branch_id uuid,
  p_plan_id uuid,
  p_plan_name_snapshot text,
  p_start_date date,
  p_end_date date,
  p_agreed_price_minor bigint,
  p_list_price_minor bigint,
  -- Not char(3): Postgres drops a type *modifier* (the length) from a
  -- function argument's catalog signature, storing it as plain `character`
  -- — so a revoke/grant naming the parameter list as char(3) matches no
  -- function at all and silently does nothing, the same failure shape as
  -- the anon-vs-public trap recorded below, just one layer earlier. Caught
  -- here by checking has_function_privilege('anon', ...) afterwards, which
  -- is the only way either version of this trap is actually visible.
  p_currency text,
  p_price_override_reason text,
  p_trainer_id uuid,
  -- Term ids sellMembershipCore already identified (and, if needed, showed
  -- the caller for confirmation) as overlapping the new range. Re-verified
  -- against member_id/organization_id/status below rather than trusted
  -- outright -- SECURITY DEFINER bypasses RLS entirely, so this function has
  -- to do its own version of what subscriptions_update's USING clause would
  -- have checked.
  p_superseded_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_new_id uuid;
  v_cancelled_count int;
  v_expected_count int;
begin
  -- Mirrors subscriptions_insert / subscriptions_update exactly (migration
  -- 0005) -- the same three-part check RLS would have made, since none of
  -- it applies to a SECURITY DEFINER function.
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to sell a membership for this member.' using errcode = '42501';
  end if;

  v_expected_count := coalesce(array_length(p_superseded_ids, 1), 0);
  if v_expected_count > 0 then
    update member_subscriptions
    set status = 'cancelled'
    where id = any (p_superseded_ids)
      and organization_id = p_organization_id
      and member_id = p_member_id
      and status in ('active', 'frozen');
    get diagnostics v_cancelled_count = row_count;

    -- Someone else already changed one of these terms (a race between the
    -- confirmation screen and this submit) -- fail loudly rather than
    -- silently cancel fewer terms than the caller was told would be
    -- cancelled, or insert a new term over one that never got cancelled.
    if v_cancelled_count <> v_expected_count then
      raise exception 'This member''s membership changed since it was last checked -- please try again.'
        using errcode = 'P0002';
    end if;
  end if;

  insert into member_subscriptions (
    organization_id, member_id, branch_id, plan_id, plan_name_snapshot,
    start_date, end_date, agreed_price_minor, list_price_minor, currency,
    price_override_reason, trainer_id
  ) values (
    p_organization_id, p_member_id, p_branch_id, p_plan_id, p_plan_name_snapshot,
    p_start_date, p_end_date, p_agreed_price_minor, p_list_price_minor, p_currency,
    p_price_override_reason, p_trainer_id
  )
  returning id into v_new_id;

  return v_new_id;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040/0052: Supabase's own
-- default privileges add an EXPLICIT `anon` grant on function creation,
-- independent of the separate grant to `PUBLIC` (which every role,
-- including `anon`, also inherits from) -- revoking only one leaves the
-- other standing and `anon` keeps EXECUTE either way. Confirmed here by
-- checking has_function_privilege('anon', ...) directly against this
-- migration on a local replica: revoking from `public` alone left it
-- `true` (proacl still showed a standalone `anon=X/postgres` entry);
-- revoking from both is what actually gets it to `false`.
revoke execute on function public.sell_membership_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid[]
) from public, anon;
grant execute on function public.sell_membership_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid[]
) to authenticated, service_role;
