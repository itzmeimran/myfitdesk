-- Functions (public + app schema), extracted via pg_get_functiondef().
-- Depends on tables in 0003 already existing (SQL-language functions
-- are validated against the catalog at creation time).

CREATE OR REPLACE FUNCTION app.assign_gym_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if new.gym_code is null then
    new.gym_code := app.compute_gym_code(new.name, coalesce(new.created_at, now()));
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.assign_member_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if new.member_code is null then
    new.member_code := app.compute_member_code(new.organization_id, new.phone_e164, new.id);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.assign_product_code()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if new.product_code is null then
    new.product_code := app.next_product_code(new.organization_id);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.compute_gym_code(p_name text, p_created_at timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_base text;
  v_candidate text;
  v_suffix_index int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('gym_code_generation'));
  v_base := app.gym_initials(p_name, 2) || '-' || to_char(coalesce(p_created_at, now()), 'MMYY');
  loop
    v_candidate := v_base || app.suffix_letters(v_suffix_index);
    exit when not exists (select 1 from organizations where gym_code = v_candidate);
    v_suffix_index := v_suffix_index + 1;
  end loop;
  return v_candidate;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.compute_member_code(p_organization_id uuid, p_phone_e164 text, p_member_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_org_name text;
  v_digits text;
  v_mnemonic text;
  v_base text;
  v_candidate text;
  v_suffix_index int := 0;
begin
  perform pg_advisory_xact_lock(hashtext('member_code_generation:' || p_organization_id::text));

  select name into v_org_name from organizations where id = p_organization_id;

  v_digits := right(regexp_replace(coalesce(p_phone_e164, ''), '\D', '', 'g'), 10);
  if length(v_digits) < 10 then
    v_digits := lpad(v_digits, 10, substring(replace(p_member_id::text, '-', '') from 1 for 1));
  end if;
  v_mnemonic := substring(v_digits from 1 for 3) || substring(v_digits from 9 for 2);

  v_base := app.gym_initials(coalesce(v_org_name, 'Gym'), 2) || v_mnemonic;

  loop
    v_candidate := v_base || app.suffix_letters(v_suffix_index);
    exit when not exists (
      select 1 from members where organization_id = p_organization_id and member_code = v_candidate
    );
    v_suffix_index := v_suffix_index + 1;
  end loop;

  return v_candidate;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.create_default_subscription()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app'
AS $function$
begin
  insert into organization_subscriptions (organization_id, status, current_period_start, current_period_end)
  values (new.id, 'trialing', now(), now() + interval '14 days')
  on conflict (organization_id) do nothing;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.current_user_branch_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct b.id), '{}'::uuid[])
  from public.branches b
  join public.staff_memberships m on m.organization_id = b.organization_id
  where m.user_id = (select auth.uid())
    and (m.branch_id is null or m.branch_id = b.id)   -- null branch_id = org-wide (owner)
$function$
;

CREATE OR REPLACE FUNCTION app.current_user_org_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct organization_id), '{}'::uuid[])
  from public.staff_memberships
  where user_id = (select auth.uid())
$function$
;

CREATE OR REPLACE FUNCTION app.derive_subscription_state(p_status text, p_period_end timestamp with time zone, p_grace_days integer)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case
    when p_status = 'cancelled' then 'cancelled'
    when now() < p_period_end then (case when p_status = 'trialing' then 'trialing' else 'active' end)
    when now() < p_period_end + make_interval(days => coalesce(p_grace_days, 0)) then 'grace'
    else 'read_only'
  end
$function$
;

CREATE OR REPLACE FUNCTION app.gym_initials(p_name text, p_len integer DEFAULT 2)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_words text[];
  v_word text;
  v_word_initials text := '';
  v_all_letters text;
  v_result text;
begin
  v_words := regexp_split_to_array(trim(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9]+', ' ', 'g')), '\s+');
  v_all_letters := upper(regexp_replace(coalesce(p_name, ''), '[^A-Za-z]', '', 'g'));

  foreach v_word in array v_words loop
    if v_word <> '' and upper(left(v_word, 1)) ~ '[A-Z]' then
      v_word_initials := v_word_initials || upper(left(v_word, 1));
    end if;
  end loop;

  v_result := left(v_word_initials || v_all_letters, p_len);
  if v_result = '' then
    v_result := 'GY';
  end if;
  while length(v_result) < p_len loop
    v_result := v_result || 'X';
  end loop;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.inventory_refuse_deleted_product()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if exists (
    select 1 from public.inventory_products
    where id = new.product_id and organization_id = new.organization_id and deleted_at is not null
  ) then
    raise exception 'This product has been deleted.' using errcode = 'P0002';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.is_owner(p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role = 'owner'
  )
$function$
;

CREATE OR REPLACE FUNCTION app.is_owner_or_staff(p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role in ('owner', 'staff')
  )
$function$
;

CREATE OR REPLACE FUNCTION app.is_platform_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.platform_admins
    where user_id = (select auth.uid())
      and revoked_at is null
  )
$function$
;

CREATE OR REPLACE FUNCTION app.is_service_role()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select
    coalesce(
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
      ''
    ) = 'service_role'
    or session_user = 'service_role'
    or current_user = 'service_role';
$function$
;

CREATE OR REPLACE FUNCTION app.next_product_code(p_organization_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_next bigint;
begin
  insert into product_code_sequences (organization_id, next_value)
  values (p_organization_id, 2)
  on conflict (organization_id) do update set next_value = product_code_sequences.next_value + 1
  returning next_value - 1 into v_next;

  return 'PROD-' || lpad(v_next::text, 6, '0');
end;
$function$
;

CREATE OR REPLACE FUNCTION app.payments_money_is_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if current_user = 'postgres' then return new; end if;

  if new.amount_minor is distinct from old.amount_minor
     or new.currency    is distinct from old.currency
     or new.method      is distinct from old.method
     or new.paid_at     is distinct from old.paid_at
     or new.member_id   is distinct from old.member_id
     or new.branch_id   is distinct from old.branch_id
     or new.organization_id is distinct from old.organization_id
     or new.created_at  is distinct from old.created_at then
    raise exception
      'A recorded payment''s amount, currency, method, date, member, branch or organization cannot be changed. Refund or reject it and record a new payment instead.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  new.updated_at := now();
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION app.suffix_letters(p_index integer)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_n int := greatest(p_index, 0);
  v_result text := '';
begin
  loop
    v_result := chr(65 + (v_n % 26)) || v_result;
    v_n := v_n / 26 - 1;
    exit when v_n < 0;
  end loop;
  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION app.write_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
begin
  if tg_op = 'DELETE' then
    v_before := to_jsonb(old); v_after := null; v_org := (to_jsonb(old) ->> 'organization_id')::uuid;
  elsif tg_op = 'INSERT' then
    v_before := null; v_after := to_jsonb(new); v_org := (to_jsonb(new) ->> 'organization_id')::uuid;
  else
    v_before := to_jsonb(old); v_after := to_jsonb(new); v_org := (to_jsonb(new) ->> 'organization_id')::uuid;
    select coalesce(array_agg(key), '{}') into v_changed
    from jsonb_each(v_after) e(key, value)
    where v_before -> e.key is distinct from e.value;

    -- Nothing actually changed (a no-op UPDATE); recording it is noise.
    if v_changed = '{}' then return null; end if;
  end if;

  insert into audit_log (organization_id, actor_id, action, table_name, record_id, before, after, changed_fields)
  values (
    v_org,
    auth.uid(),
    tg_op,
    tg_table_name,
    coalesce((v_after ->> 'id'), (v_before ->> 'id'))::uuid,
    v_before,
    v_after,
    v_changed
  );
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_billing_pipeline()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'webhooks_ok_24h', (
      select count(*) from payment_provider_events
      where received_at >= now() - interval '24 hours'
        and signature_verified = true
        and processing_error is null
    ),
    'signature_failures_24h', (
      select count(*) from payment_provider_events
      where received_at >= now() - interval '24 hours'
        and signature_verified = false
    )
  ) into v_result;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_cancel_subscription(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update organization_subscriptions
  set status = 'cancelled', cancelled_at = now(), auto_renew = false, updated_at = now()
  where organization_id = p_organization_id;
  if not found then
    raise exception 'Subscription not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'subscription.cancel', p_organization_id, '{}'::jsonb);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_change_subscription_package(p_organization_id uuid, p_package_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from platform_packages where id = p_package_id) then
    raise exception 'Package not found' using errcode = 'no_data_found';
  end if;

  select package_id into v_before
  from organization_subscriptions where organization_id = p_organization_id;
  if not found then
    raise exception 'Subscription not found' using errcode = 'no_data_found';
  end if;

  update organization_subscriptions
  set package_id = p_package_id, updated_at = now()
  where organization_id = p_organization_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (
    auth.uid(), 'subscription.change_package', p_organization_id,
    jsonb_build_object('before_package_id', v_before, 'after_package_id', p_package_id)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_create_package(p_code text, p_name text, p_description text, p_price_minor bigint, p_currency text, p_billing_period text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[] DEFAULT '{}'::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_billing_period not in ('monthly', 'yearly') then
    raise exception 'billing_period must be monthly or yearly';
  end if;
  if p_price_minor < 0 or p_duration_days <= 0 then
    raise exception 'price_minor must be >= 0 and duration_days > 0';
  end if;

  insert into platform_packages (
    code, name, description, price_minor, currency, billing_period, duration_days,
    max_branches, max_members, max_staff, features, status, sort_order
  ) values (
    p_code, p_name, nullif(p_description, ''), p_price_minor, coalesce(p_currency, 'INR'), p_billing_period, p_duration_days,
    p_max_branches, p_max_members, p_max_staff, coalesce(p_features, '{}'), 'active',
    (select coalesce(max(sort_order), 0) + 1 from platform_packages)
  )
  returning id into v_id;

  insert into admin_audit_log (admin_id, action, detail)
  values (
    auth.uid(), 'package.create',
    jsonb_build_object('package_id', v_id, 'code', p_code, 'name', p_name, 'price_minor', p_price_minor, 'billing_period', p_billing_period)
  );

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_create_plan(p_code text, p_name text, p_description text, p_is_purchasable boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_sort_order integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_code), '') = '' then
    raise exception 'code is required';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'name is required';
  end if;

  select coalesce(max(sort_order), -1) + 1 into v_sort_order from plans;

  insert into plans (code, name, description, is_purchasable, sort_order)
  values (trim(p_code), trim(p_name), nullif(trim(p_description), ''), p_is_purchasable, v_sort_order)
  returning id into v_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan.create', null, jsonb_build_object('plan_id', v_id, 'code', p_code, 'name', p_name));

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_create_plan_billing_cycle(p_plan_id uuid, p_code text, p_billing_period text, p_price_minor bigint, p_currency text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_sort_order integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from plans where id = p_plan_id) then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;
  if coalesce(trim(p_code), '') = '' then
    raise exception 'code is required';
  end if;
  if coalesce(trim(p_billing_period), '') = '' then
    raise exception 'billing_period is required';
  end if;
  if p_price_minor < 0 then
    raise exception 'price_minor must be >= 0';
  end if;
  if p_duration_days <= 0 then
    raise exception 'duration_days must be > 0';
  end if;

  select coalesce(max(sort_order), -1) + 1 into v_sort_order from platform_packages where plan_id = p_plan_id;

  insert into platform_packages (
    plan_id, code, name, description, price_minor, currency, billing_period, duration_days,
    max_branches, max_members, max_staff, sort_order, status, is_purchasable
  )
  select p_plan_id, trim(p_code), pl.name, pl.description, p_price_minor, p_currency, trim(p_billing_period), p_duration_days,
    p_max_branches, p_max_members, p_max_staff, v_sort_order, 'active', p_is_purchasable
  from plans pl where pl.id = p_plan_id
  returning id into v_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_billing_cycle.create', null, jsonb_build_object(
    'plan_id', p_plan_id, 'cycle_id', v_id, 'billing_period', p_billing_period, 'price_minor', p_price_minor
  ));

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_create_plan_feature(p_plan_id uuid, p_name text, p_description text, p_is_enabled boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_sort_order integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from plans where id = p_plan_id) then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'name is required';
  end if;

  select coalesce(max(sort_order), -1) + 1 into v_sort_order from plan_features where plan_id = p_plan_id;

  insert into plan_features (plan_id, name, description, is_enabled, sort_order)
  values (p_plan_id, trim(p_name), nullif(trim(p_description), ''), p_is_enabled, v_sort_order)
  returning id into v_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_feature.create', null, jsonb_build_object('plan_id', p_plan_id, 'feature_id', v_id, 'name', p_name));

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_create_plan_offer(p_package_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_is_enabled boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_plan_id uuid;
  v_status text;
  v_price_minor bigint;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select plan_id, status, price_minor into v_plan_id, v_status, v_price_minor
  from platform_packages where id = p_package_id;
  if not found then
    raise exception 'Billing cycle not found' using errcode = 'no_data_found';
  end if;
  if v_plan_id is null then
    raise exception 'Offers require a plan-managed billing cycle';
  end if;
  if v_status <> 'active' then
    raise exception 'Cannot add an offer to an archived billing cycle';
  end if;
  if p_discount_type not in ('percent', 'fixed') then
    raise exception 'discount_type must be percent or fixed';
  end if;
  if p_discount_value <= 0 then
    raise exception 'discount_value must be > 0';
  end if;
  if p_discount_type = 'percent' and p_discount_value > 100 then
    raise exception 'percent discount cannot exceed 100';
  end if;
  if p_discount_type = 'fixed' and p_discount_value >= v_price_minor then
    raise exception 'fixed discount must be less than the cycle price';
  end if;
  if p_expires_at is not null and p_starts_at is not null and p_expires_at <= p_starts_at then
    raise exception 'expires_at must be after starts_at';
  end if;

  insert into plan_offers (package_id, discount_type, discount_value, starts_at, expires_at, is_enabled)
  values (p_package_id, p_discount_type, p_discount_value, p_starts_at, p_expires_at, p_is_enabled)
  returning id into v_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_offer.create', null, jsonb_build_object(
    'cycle_id', p_package_id, 'offer_id', v_id, 'discount_type', p_discount_type, 'discount_value', p_discount_value
  ));

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_plan_feature(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_plan_id uuid;
  v_name text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select plan_id, name into v_plan_id, v_name from plan_features where id = p_id;
  if not found then
    raise exception 'Feature not found' using errcode = 'no_data_found';
  end if;

  delete from plan_features where id = p_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_feature.delete', null, jsonb_build_object('plan_id', v_plan_id, 'feature_id', p_id, 'name', v_name));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_plan_offer(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_is_enabled boolean;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select is_enabled into v_is_enabled from plan_offers where id = p_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'no_data_found';
  end if;
  if v_is_enabled then
    raise exception 'Disable this offer before deleting it';
  end if;

  delete from plan_offers where id = p_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_offer.delete', null, jsonb_build_object('offer_id', p_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_extend_subscription(p_organization_id uuid, p_days integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before timestamptz;
  v_after timestamptz;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_days <= 0 then
    raise exception 'days must be positive';
  end if;

  select current_period_end into v_before
  from organization_subscriptions where organization_id = p_organization_id;
  if v_before is null then
    raise exception 'Subscription not found' using errcode = 'no_data_found';
  end if;

  v_after := greatest(v_before, now()) + make_interval(days => p_days);

  update organization_subscriptions
  set current_period_end = v_after, updated_at = now()
  where organization_id = p_organization_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (
    auth.uid(), 'subscription.extend', p_organization_id,
    jsonb_build_object('days', p_days, 'before', v_before, 'after', v_after)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_grant_platform_admin(p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_user_id uuid;
  v_email text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select id, email into v_user_id, v_email
  from auth.users
  where lower(email) = lower(trim(p_email))
  limit 1;

  if v_user_id is null then
    raise exception 'No account found for that email — they need to sign in at /login at least once (created via scripts/grant-platform-admin.mjs) before they can be granted admin access.'
      using errcode = 'no_data_found';
  end if;

  insert into platform_admins (user_id, email, granted_by, granted_at, revoked_at)
  values (v_user_id, v_email, auth.uid(), now(), null)
  on conflict (user_id) do update
    set email = excluded.email, granted_by = excluded.granted_by, granted_at = now(), revoked_at = null;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'admin.grant', null, jsonb_build_object('user_id', v_user_id, 'email', v_email));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_audit_log(p_organization_id uuid, p_search text DEFAULT NULL::text, p_action text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id bigint, action text, admin_id uuid, admin_email text, detail jsonb, at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from organizations where organizations.id = p_organization_id) then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        al.id, al.action, al.admin_id, pa.email::text as admin_email, al.detail, al.at
      from admin_audit_log al
      left join platform_admins pa on pa.user_id = al.admin_id
      where al.target_organization_id = $1
    )
    select *, count(*) over() as total_count
    from base
    where
      ($2 is null or $2 = '' or action ilike '%%' || $2 || '%%')
      and ($3 is null or action = $3)
      and ($4 is null or admin_id = $4)
      and ($5 is null or at >= $5)
      and ($6 is null or at <= $6)
    order by at %s nulls last, id
    limit $7 offset $8
  $f$, v_sort_dir);

  return query execute v_sql
    using p_organization_id, p_search, p_action, p_actor_id, p_date_from, p_date_to, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_billing_history(p_organization_id uuid, p_status text DEFAULT NULL::text, p_provider text DEFAULT NULL::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_sort_col text DEFAULT 'created_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, invoice_number text, amount_minor bigint, currency text, status text, provider text, paid_at timestamp with time zone, period_start timestamp with time zone, period_end timestamp with time zone, package_name text, created_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_col text;
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from organizations where organizations.id = p_organization_id) then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  v_sort_col := case p_sort_col
    when 'amount_minor' then 'amount_minor'
    when 'status' then 'status'
    when 'paid_at' then 'paid_at'
    when 'created_at' then 'created_at'
    else 'created_at'
  end;
  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        pp.id, pp.invoice_number, pp.amount_minor, pp.currency, pp.status, pp.provider,
        pp.paid_at, pp.period_start, pp.period_end, pk.name as package_name, pp.created_at
      from platform_payments pp
      left join platform_packages pk on pk.id = pp.package_id
      where pp.organization_id = $1
    )
    select *, count(*) over() as total_count
    from base
    where
      ($2 is null or status = $2)
      and ($3 is null or provider = $3)
      and ($4 is null or created_at >= $4)
      and ($5 is null or created_at <= $5)
    order by %I %s nulls last, id
    limit $6 offset $7
  $f$, v_sort_col, v_sort_dir);

  return query execute v_sql
    using p_organization_id, p_status, p_provider, p_date_from, p_date_to, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_branches(p_organization_id uuid, p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_sort_col text DEFAULT 'created_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, name text, status text, timezone text, currency text, member_count bigint, staff_count bigint, created_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_col text;
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from organizations where organizations.id = p_organization_id) then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  v_sort_col := case p_sort_col
    when 'name' then 'name'
    when 'status' then 'status'
    when 'member_count' then 'member_count'
    when 'staff_count' then 'staff_count'
    when 'created_at' then 'created_at'
    else 'created_at'
  end;
  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        b.id, b.name, b.status, b.timezone, b.currency::text as currency,
        (select count(*) from members m where m.branch_id = b.id and m.deleted_at is null) as member_count,
        (select count(*) from staff_memberships sm where sm.branch_id = b.id) as staff_count,
        b.created_at
      from branches b
      where b.organization_id = $1
    )
    select *, count(*) over() as total_count
    from base
    where
      ($2 is null or $2 = '' or name ilike '%%' || $2 || '%%')
      and ($3 is null or status = $3)
    order by %I %s nulls last, id
    limit $4 offset $5
  $f$, v_sort_col, v_sort_dir);

  return query execute v_sql using p_organization_id, p_search, p_status, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_configuration(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'payment', (
      select jsonb_build_object('status', status, 'last_error', last_error)
      from payment_gateway_integrations where organization_id = p_organization_id
    ),
    'whatsapp', (
      select jsonb_build_object('status', status, 'last_error', last_error)
      from whatsapp_integrations where organization_id = p_organization_id
    ),
    'notifications', (
      select jsonb_build_object(
        'default_channel', default_channel,
        'weekly_digest_enabled', weekly_digest_enabled,
        'renewal_reminders_enabled', renewal_reminders_enabled,
        'payment_reminders_enabled', payment_reminders_enabled
      )
      from notification_preferences where organization_id = p_organization_id
    )
  ) into v_result;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_detail(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'organization', jsonb_build_object(
      'id', o.id,
      'name', o.name,
      'slug', o.slug,
      'city', o.city,
      'state', o.state,
      'country', o.country,
      'address_line', o.address_line,
      'postal_code', o.postal_code,
      'contact_email', o.contact_email,
      'contact_phone', o.contact_phone,
      'default_timezone', o.default_timezone,
      'default_currency', o.default_currency,
      'logo_url', o.logo_url,
      'grace_period_days', o.grace_period_days,
      'week_start', o.week_start,
      'opens_at', o.opens_at,
      'closes_at', o.closes_at,
      'created_at', o.created_at,
      'updated_at', o.updated_at,
      'deletion_requested_at', o.deletion_requested_at,
      'suspended_at', o.suspended_at,
      'suspension_reason', o.suspension_reason
    ),
    'owner', (
      select jsonb_build_object(
        'staff_id', sm.id,
        'name', coalesce(nullif(trim(sm.first_name || ' ' || coalesce(sm.last_name, '')), ''), sm.email::text),
        'email', sm.email::text,
        'phone', sm.phone_e164
      )
      from staff_memberships sm
      where sm.organization_id = o.id and sm.role = 'owner'
      order by sm.created_at asc
      limit 1
    ),
    'subscription', (
      select jsonb_build_object(
        'package_id', pk.id,
        'package_name', pk.name,
        'package_code', pk.code,
        'billing_period', pk.billing_period,
        'price_minor', pk.price_minor,
        'currency', pk.currency,
        'status', os.status,
        'state', app.derive_subscription_state(os.status, os.current_period_end, os.grace_days),
        'current_period_start', os.current_period_start,
        'current_period_end', os.current_period_end,
        'grace_days', os.grace_days,
        'auto_renew', os.auto_renew,
        'cancelled_at', os.cancelled_at,
        'created_at', os.created_at
      )
      from organization_subscriptions os
      left join platform_packages pk on pk.id = os.package_id
      where os.organization_id = o.id
    ),
    'usage', jsonb_build_object(
      'member_count', (select count(*) from members m where m.organization_id = o.id and m.deleted_at is null),
      'branch_count', (select count(*) from branches b where b.organization_id = o.id and b.status = 'active'),
      'staff_count', (select count(*) from staff_memberships sm2 where sm2.organization_id = o.id),
      'member_cap', pk.max_members,
      'branch_cap', pk.max_branches,
      'staff_cap', pk.max_staff
    ),
    'lifetime_paid_minor', (select coalesce(sum(pp.amount_minor), 0) from platform_payments pp where pp.organization_id = o.id and pp.status = 'succeeded'),
    'features', coalesce(pk.features, '{}')
  ) into v_result
  from organizations o
  left join organization_subscriptions os on os.organization_id = o.id
  left join platform_packages pk on pk.id = os.package_id
  where o.id = p_organization_id;

  if v_result is null then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_directory()
 RETURNS TABLE(organization_id uuid, name text, owner_name text, city text, package_id uuid, package_name text, package_code text, billing_period text, price_minor bigint, currency text, state text, current_period_end timestamp with time zone, grace_days integer, member_count bigint, member_cap integer, branch_count bigint, branch_cap integer, staff_count bigint, staff_cap integer, lifetime_paid_minor bigint, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select
    o.id,
    o.name,
    (
      select coalesce(nullif(trim(sm.first_name || ' ' || coalesce(sm.last_name, '')), ''), sm.email::text)
      from staff_memberships sm
      where sm.organization_id = o.id and sm.role = 'owner'
      order by sm.created_at asc
      limit 1
    ),
    o.city,
    pk.id,
    pk.name,
    pk.code,
    pk.billing_period,
    pk.price_minor,
    pk.currency,
    app.derive_subscription_state(os.status, os.current_period_end, os.grace_days),
    os.current_period_end,
    os.grace_days,
    (select count(*) from members m where m.organization_id = o.id and m.deleted_at is null),
    pk.max_members,
    (select count(*) from branches b where b.organization_id = o.id and b.status = 'active'),
    pk.max_branches,
    (select count(*) from staff_memberships sm2 where sm2.organization_id = o.id),
    pk.max_staff,
    (select coalesce(sum(pp.amount_minor), 0) from platform_payments pp where pp.organization_id = o.id and pp.status = 'succeeded'),
    o.created_at
  from organizations o
  left join organization_subscriptions os on os.organization_id = o.id
  left join platform_packages pk on pk.id = os.package_id
  where app.is_platform_admin()
  order by o.created_at desc
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_members(p_organization_id uuid, p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_plan_name text DEFAULT NULL::text, p_expiry_state text DEFAULT NULL::text, p_sort_col text DEFAULT 'created_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, phone_e164 text, branch_id uuid, branch_name text, status text, joined_on date, created_at timestamp with time zone, plan_name text, subscription_end_date timestamp with time zone, expiry_state text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_col text;
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from organizations where organizations.id = p_organization_id) then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  v_sort_col := case p_sort_col
    when 'name' then 'first_name'
    when 'status' then 'status'
    when 'joined_on' then 'joined_on'
    when 'subscription_end_date' then 'subscription_end_date'
    when 'created_at' then 'created_at'
    else 'created_at'
  end;
  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        m.id, m.first_name, m.last_name, m.email::text as email, m.phone_e164,
        m.branch_id, br.name as branch_name, m.status, m.joined_on, m.created_at,
        ms.plan_name_snapshot as plan_name,
        ms.end_date::timestamptz as subscription_end_date,
        case
          when ms.id is null then 'none'
          when ms.end_date < now() then 'expired'
          when ms.end_date < now() + interval '7 days' then 'expiring_soon'
          else 'active'
        end as expiry_state
      from members m
      left join branches br on br.id = m.branch_id
      left join lateral (
        select ms2.id, ms2.plan_name_snapshot, ms2.end_date
        from member_subscriptions ms2
        where ms2.member_id = m.id and ms2.deleted_at is null
        order by ms2.end_date desc
        limit 1
      ) ms on true
      where m.organization_id = $1 and m.deleted_at is null
    )
    select *, count(*) over() as total_count
    from base
    where
      ($2 is null or $2 = '' or first_name ilike '%%' || $2 || '%%' or last_name ilike '%%' || $2 || '%%' or email ilike '%%' || $2 || '%%' or phone_e164 ilike '%%' || $2 || '%%')
      and ($3 is null or status = $3)
      and ($4 is null or branch_id = $4)
      and ($5 is null or plan_name ilike '%%' || $5 || '%%')
      and ($6 is null or expiry_state = $6)
    order by %I %s nulls last, id
    limit $7 offset $8
  $f$, v_sort_col, v_sort_dir);

  return query execute v_sql
    using p_organization_id, p_search, p_status, p_branch_id, p_plan_name, p_expiry_state, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gym_staff(p_organization_id uuid, p_search text DEFAULT NULL::text, p_role text DEFAULT NULL::text, p_branch_id uuid DEFAULT NULL::uuid, p_status text DEFAULT NULL::text, p_sort_col text DEFAULT 'created_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, first_name text, last_name text, email text, role text, branch_id uuid, branch_name text, phone_e164 text, status text, created_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_col text;
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from organizations where organizations.id = p_organization_id) then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  v_sort_col := case p_sort_col
    when 'name' then 'first_name'
    when 'role' then 'role'
    when 'status' then 'status'
    when 'branch_name' then 'branch_name'
    when 'created_at' then 'created_at'
    else 'created_at'
  end;
  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        sm.id, sm.first_name, sm.last_name, sm.email::text as email, sm.role,
        sm.branch_id, br.name as branch_name, sm.phone_e164,
        case when sm.deletion_requested_at is not null then 'pending_removal' else 'active' end as status,
        sm.created_at
      from staff_memberships sm
      left join branches br on br.id = sm.branch_id
      where sm.organization_id = $1
    )
    select *, count(*) over() as total_count
    from base
    where
      ($2 is null or $2 = '' or first_name ilike '%%' || $2 || '%%' or last_name ilike '%%' || $2 || '%%' or email ilike '%%' || $2 || '%%')
      and ($3 is null or role = $3)
      and ($4 is null or branch_id = $4)
      and ($5 is null or status = $5)
    order by %I %s nulls last, id
    limit $6 offset $7
  $f$, v_sort_col, v_sort_dir);

  return query execute v_sql
    using p_organization_id, p_search, p_role, p_branch_id, p_status, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gyms_list(p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_package_id uuid DEFAULT NULL::uuid, p_billing_period text DEFAULT NULL::text, p_min_branches integer DEFAULT NULL::integer, p_sort_col text DEFAULT 'created_at'::text, p_sort_dir text DEFAULT 'desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(organization_id uuid, name text, owner_name text, owner_email text, city text, package_id uuid, package_name text, package_code text, billing_period text, price_minor bigint, currency text, state text, suspended_at timestamp with time zone, current_period_end timestamp with time zone, grace_days integer, member_count bigint, member_cap integer, branch_count bigint, branch_cap integer, staff_count bigint, staff_cap integer, lifetime_paid_minor bigint, created_at timestamp with time zone, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_sort_col text;
  v_sort_dir text;
  v_sql text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  v_sort_col := case p_sort_col
    when 'name' then 'name'
    when 'owner_name' then 'owner_name'
    when 'package_name' then 'package_name'
    when 'state' then 'state'
    when 'member_count' then 'member_count'
    when 'branch_count' then 'branch_count'
    when 'staff_count' then 'staff_count'
    when 'current_period_end' then 'current_period_end'
    when 'lifetime_paid_minor' then 'lifetime_paid_minor'
    when 'created_at' then 'created_at'
    else 'created_at'
  end;
  v_sort_dir := case lower(coalesce(p_sort_dir, 'desc')) when 'asc' then 'asc' else 'desc' end;

  v_sql := format($f$
    with base as (
      select
        o.id as organization_id,
        o.name,
        (
          select coalesce(nullif(trim(sm.first_name || ' ' || coalesce(sm.last_name, '')), ''), sm.email::text)
          from staff_memberships sm
          where sm.organization_id = o.id and sm.role = 'owner'
          order by sm.created_at asc
          limit 1
        ) as owner_name,
        (
          select sm.email::text
          from staff_memberships sm
          where sm.organization_id = o.id and sm.role = 'owner'
          order by sm.created_at asc
          limit 1
        ) as owner_email,
        o.city,
        pk.id as package_id,
        pk.name as package_name,
        pk.code as package_code,
        pk.billing_period,
        pk.price_minor,
        pk.currency,
        case
          when o.suspended_at is not null then 'suspended'
          else app.derive_subscription_state(os.status, os.current_period_end, os.grace_days)
        end as state,
        o.suspended_at,
        os.current_period_end,
        os.grace_days,
        (select count(*) from members m where m.organization_id = o.id and m.deleted_at is null) as member_count,
        pk.max_members as member_cap,
        (select count(*) from branches b where b.organization_id = o.id and b.status = 'active') as branch_count,
        pk.max_branches as branch_cap,
        (select count(*) from staff_memberships sm2 where sm2.organization_id = o.id) as staff_count,
        pk.max_staff as staff_cap,
        (select coalesce(sum(pp.amount_minor), 0)::bigint from platform_payments pp where pp.organization_id = o.id and pp.status = 'succeeded') as lifetime_paid_minor,
        o.created_at
      from organizations o
      left join organization_subscriptions os on os.organization_id = o.id
      left join platform_packages pk on pk.id = os.package_id
    )
    select *, count(*) over() as total_count
    from base
    where
      ($1 is null or $1 = '' or name ilike '%%' || $1 || '%%' or owner_name ilike '%%' || $1 || '%%' or owner_email ilike '%%' || $1 || '%%' or city ilike '%%' || $1 || '%%')
      and ($2 is null or state = $2)
      and ($3 is null or package_id = $3)
      and ($4 is null or billing_period = $4)
      and ($5 is null or branch_count >= $5)
    order by %I %s nulls last, organization_id
    limit $6 offset $7
  $f$, v_sort_col, v_sort_dir);

  return query execute v_sql
    using p_search, p_status, p_package_id, p_billing_period, p_min_branches, p_limit, p_offset;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gyms_near_cap(p_limit integer DEFAULT 5)
 RETURNS TABLE(organization_id uuid, name text, resource text, used_count bigint, cap_count integer, pct numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select organization_id, name, resource, used_count, cap_count, pct
  from (
    select
      o.id as organization_id,
      o.name,
      'members' as resource,
      (select count(*) from members m where m.organization_id = o.id and m.deleted_at is null) as used_count,
      pk.max_members as cap_count,
      case when pk.max_members > 0 then
        round(100.0 * (select count(*) from members m where m.organization_id = o.id and m.deleted_at is null) / pk.max_members, 1)
      else null end as pct
    from organizations o
    join organization_subscriptions os on os.organization_id = o.id
    join platform_packages pk on pk.id = os.package_id
    where app.is_platform_admin() and pk.max_members is not null
    union all
    select
      o.id, o.name, 'branches',
      (select count(*) from branches b where b.organization_id = o.id and b.status = 'active'),
      pk.max_branches,
      case when pk.max_branches > 0 then
        round(100.0 * (select count(*) from branches b where b.organization_id = o.id and b.status = 'active') / pk.max_branches, 1)
      else null end
    from organizations o
    join organization_subscriptions os on os.organization_id = o.id
    join platform_packages pk on pk.id = os.package_id
    where app.is_platform_admin() and pk.max_branches is not null
    union all
    select
      o.id, o.name, 'staff',
      (select count(*) from staff_memberships sm where sm.organization_id = o.id),
      pk.max_staff,
      case when pk.max_staff > 0 then
        round(100.0 * (select count(*) from staff_memberships sm where sm.organization_id = o.id) / pk.max_staff, 1)
      else null end
    from organizations o
    join organization_subscriptions os on os.organization_id = o.id
    join platform_packages pk on pk.id = os.package_id
    where app.is_platform_admin() and pk.max_staff is not null
  ) usage
  where pct is not null
  order by pct desc
  limit p_limit
$function$
;

CREATE OR REPLACE FUNCTION public.admin_gyms_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'total', count(*),
    'active', count(*) filter (where o.suspended_at is null and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'active'),
    'trialing', count(*) filter (where o.suspended_at is null and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'trialing'),
    'grace', count(*) filter (where o.suspended_at is null and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'grace'),
    'read_only', count(*) filter (where o.suspended_at is null and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'read_only'),
    'cancelled', count(*) filter (where o.suspended_at is null and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'cancelled'),
    'suspended', count(*) filter (where o.suspended_at is not null),
    'total_branches', (select count(*) from branches where status = 'active'),
    'total_members', (select count(*) from members where deleted_at is null)
  ) into v_result
  from organizations o
  left join organization_subscriptions os on os.organization_id = o.id;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_list_platform_admins()
 RETURNS TABLE(user_id uuid, email text, granted_by_email text, granted_at timestamp with time zone, revoked_at timestamp with time zone, is_self boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select
    pa.user_id,
    pa.email::text,
    granter.email,
    pa.granted_at,
    pa.revoked_at,
    pa.user_id = auth.uid()
  from platform_admins pa
  left join auth.users granter on granter.id = pa.granted_by
  where app.is_platform_admin()
  order by pa.revoked_at is not null, pa.granted_at desc
$function$
;

CREATE OR REPLACE FUNCTION public.admin_overview_stats(p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_prev_start timestamp with time zone, p_prev_end timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select jsonb_build_object(
    'tenant_counts', (
      select jsonb_object_agg(state, cnt) from (
        select app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) as state, count(*) as cnt
        from organization_subscriptions os
        group by 1
      ) t
    ),
    'total_gyms', (select count(*) from organizations),
    'new_signups_current', (select count(*) from organizations where created_at >= p_period_start and created_at < p_period_end),
    'new_signups_previous', (select count(*) from organizations where created_at >= p_prev_start and created_at < p_prev_end),
    'total_branches', (select count(*) from branches where status = 'active'),
    'total_members', (select count(*) from members where deleted_at is null),
    'platform_revenue_current_minor', (
      select coalesce(sum(amount_minor), 0) from platform_payments
      where status = 'succeeded' and paid_at >= p_period_start and paid_at < p_period_end
    ),
    'platform_revenue_previous_minor', (
      select coalesce(sum(amount_minor), 0) from platform_payments
      where status = 'succeeded' and paid_at >= p_prev_start and paid_at < p_prev_end
    ),
    'mrr_minor', (
      select coalesce(sum(case when pk.billing_period = 'yearly' then pk.price_minor / 12 else pk.price_minor end), 0)
      from organization_subscriptions os
      join platform_packages pk on pk.id = os.package_id
      where os.status not in ('cancelled')
        and app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) in ('active', 'grace')
    ),
    'trials_ending_7d', (
      select count(*) from organization_subscriptions os
      where os.status = 'trialing' and os.current_period_end < now() + interval '7 days' and os.current_period_end >= now()
    ),
    'renewals_due_7d', (
      select count(*) from organization_subscriptions os
      where app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) in ('active', 'grace')
        and os.current_period_end >= now()
        and os.current_period_end < now() + interval '7 days'
    ),
    'in_grace_count', (
      select count(*) from organization_subscriptions os
      where app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'grace'
    ),
    'read_only_count', (
      select count(*) from organization_subscriptions os
      where app.derive_subscription_state(os.status, os.current_period_end, os.grace_days) = 'read_only'
    ),
    'failed_charges_current', (
      select jsonb_build_object('count', count(*), 'amount_minor', coalesce(sum(amount_minor), 0))
      from platform_payments where status = 'failed' and created_at >= p_period_start and created_at < p_period_end
    ),
    'awaiting_settlement', (
      select jsonb_build_object('count', count(*), 'amount_minor', coalesce(sum(amount_minor), 0))
      from platform_payments where status = 'created' and created_at < now() - interval '1 hour'
    )
  ) into v_result;

  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_package_mix()
 RETURNS TABLE(package_id uuid, code text, name text, billing_period text, price_minor bigint, gym_count bigint, mrr_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select
    pk.id,
    pk.code,
    pk.name,
    pk.billing_period,
    pk.price_minor,
    count(os.organization_id),
    coalesce(sum(case
      when os.organization_id is null then 0
      else round(pk.price_minor * 30.0 / pk.duration_days)
    end), 0)::bigint
  from platform_packages pk
  left join organization_subscriptions os
    on os.package_id = pk.id
    and os.status <> 'cancelled'
  where app.is_platform_admin()
  group by pk.id, pk.code, pk.name, pk.billing_period, pk.price_minor, pk.sort_order
  order by pk.sort_order
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reactivate_organization(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update organizations
  set suspended_at = null, suspended_by = null, suspension_reason = null
  where id = p_organization_id and suspended_at is not null;
  if not found then
    raise exception 'Gym is not suspended' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'organization.reactivate', p_organization_id, '{}'::jsonb);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reorder_plan_billing_cycles(p_plan_id uuid, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select count(*) into v_count from platform_packages where id = any(p_ids) and plan_id = p_plan_id;
  if v_count <> coalesce(array_length(p_ids, 1), 0) then
    raise exception 'One or more cycle ids do not belong to this plan';
  end if;

  update platform_packages set sort_order = t.rn
  from unnest(p_ids) with ordinality as t(id, rn)
  where platform_packages.id = t.id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_billing_cycle.reorder', null, jsonb_build_object('plan_id', p_plan_id, 'ids', p_ids));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reorder_plan_features(p_plan_id uuid, p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select count(*) into v_count from plan_features where id = any(p_ids) and plan_id = p_plan_id;
  if v_count <> coalesce(array_length(p_ids, 1), 0) then
    raise exception 'One or more feature ids do not belong to this plan';
  end if;

  update plan_features set sort_order = t.rn
  from unnest(p_ids) with ordinality as t(id, rn)
  where plan_features.id = t.id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_feature.reorder', null, jsonb_build_object('plan_id', p_plan_id, 'ids', p_ids));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reorder_plans(p_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select count(*) into v_count from plans where id = any(p_ids);
  if v_count <> coalesce(array_length(p_ids, 1), 0) then
    raise exception 'One or more plan ids do not exist';
  end if;

  update plans set sort_order = t.rn
  from unnest(p_ids) with ordinality as t(id, rn)
  where plans.id = t.id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan.reorder', null, jsonb_build_object('ids', p_ids));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_restore_subscription(p_organization_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update organization_subscriptions
  set status = 'active', cancelled_at = null, updated_at = now()
  where organization_id = p_organization_id and status = 'cancelled';
  if not found then
    raise exception 'Subscription is not cancelled' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'subscription.restore', p_organization_id, '{}'::jsonb);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_revenue_trend(p_weeks integer DEFAULT 12)
 RETURNS TABLE(week_start date, revenue_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  select
    d::date as week_start,
    coalesce((
      select sum(amount_minor) from platform_payments pp
      where pp.status = 'succeeded'
        and pp.paid_at >= d
        and pp.paid_at < d + interval '7 days'
    ), 0)
  from generate_series(
    date_trunc('week', now()) - make_interval(weeks => greatest(p_weeks, 1) - 1),
    date_trunc('week', now()),
    interval '7 days'
  ) d
  where app.is_platform_admin()
  order by 1
$function$
;

CREATE OR REPLACE FUNCTION public.admin_revoke_platform_admin(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  if p_user_id = auth.uid() then
    raise exception 'You cannot revoke your own admin access.' using errcode = 'invalid_parameter_value';
  end if;

  update platform_admins
  set revoked_at = now()
  where user_id = p_user_id and revoked_at is null;

  if not found then
    raise exception 'Admin not found, or already revoked' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'admin.revoke', null, jsonb_build_object('user_id', p_user_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_billing_model(p_model text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_model not in ('legacy', 'dynamic') then
    raise exception 'model must be legacy or dynamic';
  end if;

  select billing_model into v_before from platform_billing_settings where id = true;

  update platform_billing_settings
  set billing_model = p_model, updated_at = now(), updated_by = auth.uid()
  where id = true;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'billing_settings.update', null, jsonb_build_object('before', v_before, 'after', p_model));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_package_status(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_action text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'archived') then
    raise exception 'status must be active or archived';
  end if;

  update platform_packages set status = p_status where id = p_id;
  if not found then
    raise exception 'Package not found' using errcode = 'no_data_found';
  end if;

  v_action := case when p_status = 'archived' then 'package.archive' else 'package.restore' end;
  insert into admin_audit_log (admin_id, action, detail)
  values (auth.uid(), v_action, jsonb_build_object('package_id', p_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_billing_cycle_purchasable(p_id uuid, p_is_purchasable boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update platform_packages set is_purchasable = p_is_purchasable where id = p_id and plan_id is not null;
  if not found then
    raise exception 'Billing cycle not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_billing_cycle.toggle_purchasable', null, jsonb_build_object('cycle_id', p_id, 'is_purchasable', p_is_purchasable));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_billing_cycle_status(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'archived') then
    raise exception 'status must be active or archived';
  end if;

  update platform_packages set status = p_status where id = p_id and plan_id is not null;
  if not found then
    raise exception 'Billing cycle not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), case when p_status = 'archived' then 'plan_billing_cycle.archive' else 'plan_billing_cycle.restore' end, null, jsonb_build_object('cycle_id', p_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_caps(p_plan_id uuid, p_max_branches integer, p_max_members integer, p_max_staff integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_updated integer;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from plans where id = p_plan_id) then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;

  update platform_packages
  set max_branches = p_max_branches, max_members = p_max_members, max_staff = p_max_staff
  where plan_id = p_plan_id and status = 'active';
  get diagnostics v_updated = row_count;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan.set_caps', null, jsonb_build_object(
    'plan_id', p_plan_id, 'max_branches', p_max_branches, 'max_members', p_max_members,
    'max_staff', p_max_staff, 'cycles_updated', v_updated
  ));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_feature_enabled(p_id uuid, p_is_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update plan_features set is_enabled = p_is_enabled where id = p_id;
  if not found then
    raise exception 'Feature not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_feature.toggle', null, jsonb_build_object('feature_id', p_id, 'is_enabled', p_is_enabled));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_offer_enabled(p_id uuid, p_is_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update plan_offers set is_enabled = p_is_enabled where id = p_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), case when p_is_enabled then 'plan_offer.enable' else 'plan_offer.disable' end, null, jsonb_build_object('offer_id', p_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_set_plan_status(p_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'archived') then
    raise exception 'status must be active or archived';
  end if;

  update plans set status = p_status where id = p_id;
  if not found then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), case when p_status = 'archived' then 'plan.archive' else 'plan.restore' end, null, jsonb_build_object('plan_id', p_id));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_suspend_organization(p_organization_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  update organizations
  set suspended_at = now(), suspended_by = auth.uid(), suspension_reason = nullif(trim(p_reason), '')
  where id = p_organization_id and suspended_at is null;
  if not found then
    raise exception 'Gym not found or already suspended' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'organization.suspend', p_organization_id, jsonb_build_object('reason', p_reason));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_organization_profile(p_organization_id uuid, p_name text, p_city text, p_address_line text, p_postal_code text, p_state text, p_country text, p_contact_email text, p_contact_phone text, p_default_timezone text, p_default_currency text, p_grace_period_days integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_grace_period_days < 0 then
    raise exception 'grace_period_days must be >= 0';
  end if;
  if p_name is null or trim(p_name) = '' then
    raise exception 'name is required';
  end if;

  select jsonb_build_object('name', name, 'city', city) into v_before
  from organizations where id = p_organization_id;
  if v_before is null then
    raise exception 'Gym not found' using errcode = 'no_data_found';
  end if;

  update organizations set
    name = p_name,
    city = nullif(trim(p_city), ''),
    address_line = nullif(trim(p_address_line), ''),
    postal_code = nullif(trim(p_postal_code), ''),
    state = nullif(trim(p_state), ''),
    country = nullif(trim(p_country), ''),
    contact_email = nullif(trim(p_contact_email), ''),
    contact_phone = nullif(trim(p_contact_phone), ''),
    default_timezone = coalesce(nullif(trim(p_default_timezone), ''), default_timezone),
    default_currency = coalesce(nullif(trim(p_default_currency), ''), default_currency),
    grace_period_days = p_grace_period_days,
    updated_at = now()
  where id = p_organization_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (
    auth.uid(), 'organization.update_profile', p_organization_id,
    jsonb_build_object('before', v_before, 'after', jsonb_build_object('name', p_name, 'city', p_city))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_package(p_id uuid, p_name text, p_description text, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before jsonb;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_price_minor < 0 or p_duration_days <= 0 then
    raise exception 'price_minor must be >= 0 and duration_days > 0';
  end if;

  select jsonb_build_object('name', name, 'price_minor', price_minor) into v_before
  from platform_packages where id = p_id;
  if v_before is null then
    raise exception 'Package not found' using errcode = 'no_data_found';
  end if;

  update platform_packages set
    name = p_name,
    description = nullif(p_description, ''),
    price_minor = p_price_minor,
    duration_days = p_duration_days,
    max_branches = p_max_branches,
    max_members = p_max_members,
    max_staff = p_max_staff,
    features = coalesce(p_features, '{}')
  where id = p_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (
    auth.uid(), 'package.update', null,
    jsonb_build_object('package_id', p_id, 'before', v_before, 'after', jsonb_build_object('name', p_name, 'price_minor', p_price_minor))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_plan(p_id uuid, p_name text, p_description text, p_is_purchasable boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before_name text;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'name is required';
  end if;

  select name into v_before_name from plans where id = p_id;
  if not found then
    raise exception 'Plan not found' using errcode = 'no_data_found';
  end if;

  update plans
  set name = trim(p_name), description = nullif(trim(p_description), ''), is_purchasable = p_is_purchasable
  where id = p_id;

  -- platform_packages.name/description are copied from the plan at cycle
  -- creation time (admin_gym_directory, listAssignablePackages, and the
  -- revenue invoices join all read pk.name directly and are deliberately
  -- not touched by this migration) — keep every active cycle's copy in
  -- sync so a rename never goes stale on those downstream reads.
  update platform_packages
  set name = trim(p_name), description = nullif(trim(p_description), '')
  where plan_id = p_id and status = 'active';

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan.update', null, jsonb_build_object('plan_id', p_id, 'before_name', v_before_name, 'after_name', p_name));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_plan_billing_cycle(p_id uuid, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_before_price bigint;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if p_price_minor < 0 then
    raise exception 'price_minor must be >= 0';
  end if;
  if p_duration_days <= 0 then
    raise exception 'duration_days must be > 0';
  end if;

  select price_minor into v_before_price from platform_packages where id = p_id and plan_id is not null;
  if not found then
    raise exception 'Billing cycle not found' using errcode = 'no_data_found';
  end if;

  update platform_packages
  set price_minor = p_price_minor, duration_days = p_duration_days, max_branches = p_max_branches,
      max_members = p_max_members, max_staff = p_max_staff, is_purchasable = p_is_purchasable
  where id = p_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_billing_cycle.update', null, jsonb_build_object(
    'cycle_id', p_id, 'before_price_minor', v_before_price, 'after_price_minor', p_price_minor
  ));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_plan_feature(p_id uuid, p_name text, p_description text, p_is_enabled boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'name is required';
  end if;

  update plan_features
  set name = trim(p_name), description = nullif(trim(p_description), ''), is_enabled = p_is_enabled
  where id = p_id;
  if not found then
    raise exception 'Feature not found' using errcode = 'no_data_found';
  end if;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_feature.update', null, jsonb_build_object('feature_id', p_id, 'name', p_name));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_plan_offer(p_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_price_minor bigint;
begin
  if not app.is_platform_admin() then
    raise exception 'Not authorized' using errcode = 'insufficient_privilege';
  end if;

  select pk.price_minor into v_price_minor
  from plan_offers o join platform_packages pk on pk.id = o.package_id
  where o.id = p_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'no_data_found';
  end if;
  if p_discount_type not in ('percent', 'fixed') then
    raise exception 'discount_type must be percent or fixed';
  end if;
  if p_discount_value <= 0 then
    raise exception 'discount_value must be > 0';
  end if;
  if p_discount_type = 'percent' and p_discount_value > 100 then
    raise exception 'percent discount cannot exceed 100';
  end if;
  if p_discount_type = 'fixed' and p_discount_value >= v_price_minor then
    raise exception 'fixed discount must be less than the cycle price';
  end if;
  if p_expires_at is not null and p_starts_at is not null and p_expires_at <= p_starts_at then
    raise exception 'expires_at must be after starts_at';
  end if;

  update plan_offers
  set discount_type = p_discount_type, discount_value = p_discount_value, starts_at = p_starts_at, expires_at = p_expires_at
  where id = p_id;

  insert into admin_audit_log (admin_id, action, target_organization_id, detail)
  values (auth.uid(), 'plan_offer.update', null, jsonb_build_object('offer_id', p_id, 'discount_type', p_discount_type, 'discount_value', p_discount_value));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.attach_invoice_number(p_payment_id uuid, p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
                                                                                                                                                                                                                                                                                                            declare
                                                                                                                                                                                                                                                                                                              v_org uuid;
                                                                                                                                                                                                                                                                                                                v_branch uuid;
                                                                                                                                                                                                                                                                                                                  v_status text;
                                                                                                                                                                                                                                                                                                                    v_existing text;
                                                                                                                                                                                                                                                                                                                      v_number text;
                                                                                                                                                                                                                                                                                                                      begin
                                                                                                                                                                                                                                                                                                                        select organization_id, branch_id, status, invoice_number
                                                                                                                                                                                                                                                                                                                            into v_org, v_branch, v_status, v_existing
                                                                                                                                                                                                                                                                                                                              from public.payments
                                                                                                                                                                                                                                                                                                                                where id = p_payment_id
                                                                                                                                                                                                                                                                                                                                  for update;

                                                                                                                                                                                                                                                                                                                                    if not found then
                                                                                                                                                                                                                                                                                                                                        return null;
                                                                                                                                                                                                                                                                                                                                          end if;

                                                                                                                                                                                                                                                                                                                                            if (select auth.uid()) is not null
                                                                                                                                                                                                                                                                                                                                                 and not (v_org = any (app.current_user_org_ids())) then
                                                                                                                                                                                                                                                                                                                                                     raise exception 'attach_invoice_number: not a member of that organization'
                                                                                                                                                                                                                                                                                                                                                           using errcode = '42501';
                                                                                                                                                                                                                                                                                                                                                             end if;

                                                                                                                                                                                                                                                                                                                                                               if v_status <> 'succeeded' then
                                                                                                                                                                                                                                                                                                                                                                   return null;
                                                                                                                                                                                                                                                                                                                                                                     end if;

                                                                                                                                                                                                                                                                                                                                                                       if v_existing is not null then
                                                                                                                                                                                                                                                                                                                                                                           return v_existing;
                                                                                                                                                                                                                                                                                                                                                                             end if;

                                                                                                                                                                                                                                                                                                                                                                               v_number := public.next_invoice_number(v_org, v_branch, p_prefix);

                                                                                                                                                                                                                                                                                                                                                                                 update public.payments
                                                                                                                                                                                                                                                                                                                                                                                   set invoice_number = v_number
                                                                                                                                                                                                                                                                                                                                                                                     where id = p_payment_id;

                                                                                                                                                                                                                                                                                                                                                                                       return v_number;
                                                                                                                                                                                                                                                                                                                                                                                       end;
                                                                                                                                                                                                                                                                                                                                                                                       $function$
;

CREATE OR REPLACE FUNCTION public.cash_dist(money, money)
 RETURNS money
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$cash_dist$function$
;

CREATE OR REPLACE FUNCTION public.citext(character)
 RETURNS citext
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$rtrim1$function$
;

CREATE OR REPLACE FUNCTION public.citext(boolean)
 RETURNS citext
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$booltext$function$
;

CREATE OR REPLACE FUNCTION public.citext(inet)
 RETURNS citext
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$network_show$function$
;

CREATE OR REPLACE FUNCTION public.citext_cmp(citext, citext)
 RETURNS integer
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_cmp$function$
;

CREATE OR REPLACE FUNCTION public.citext_eq(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_eq$function$
;

CREATE OR REPLACE FUNCTION public.citext_ge(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_ge$function$
;

CREATE OR REPLACE FUNCTION public.citext_gt(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_gt$function$
;

CREATE OR REPLACE FUNCTION public.citext_hash(citext)
 RETURNS integer
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_hash$function$
;

CREATE OR REPLACE FUNCTION public.citext_hash_extended(citext, bigint)
 RETURNS bigint
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_hash_extended$function$
;

CREATE OR REPLACE FUNCTION public.citext_larger(citext, citext)
 RETURNS citext
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_larger$function$
;

CREATE OR REPLACE FUNCTION public.citext_le(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_le$function$
;

CREATE OR REPLACE FUNCTION public.citext_lt(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_lt$function$
;

CREATE OR REPLACE FUNCTION public.citext_ne(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_ne$function$
;

CREATE OR REPLACE FUNCTION public.citext_pattern_cmp(citext, citext)
 RETURNS integer
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_pattern_cmp$function$
;

CREATE OR REPLACE FUNCTION public.citext_pattern_ge(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_pattern_ge$function$
;

CREATE OR REPLACE FUNCTION public.citext_pattern_gt(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_pattern_gt$function$
;

CREATE OR REPLACE FUNCTION public.citext_pattern_le(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_pattern_le$function$
;

CREATE OR REPLACE FUNCTION public.citext_pattern_lt(citext, citext)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_pattern_lt$function$
;

CREATE OR REPLACE FUNCTION public.citext_smaller(citext, citext)
 RETURNS citext
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/citext', $function$citext_smaller$function$
;

CREATE OR REPLACE FUNCTION public.citextin(cstring)
 RETURNS citext
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$textin$function$
;

CREATE OR REPLACE FUNCTION public.citextout(citext)
 RETURNS cstring
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$textout$function$
;

CREATE OR REPLACE FUNCTION public.citextrecv(internal)
 RETURNS citext
 LANGUAGE internal
 STABLE PARALLEL SAFE STRICT
AS $function$textrecv$function$
;

CREATE OR REPLACE FUNCTION public.citextsend(citext)
 RETURNS bytea
 LANGUAGE internal
 STABLE PARALLEL SAFE STRICT
AS $function$textsend$function$
;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_queue_batch(p_batch_size integer DEFAULT 20, p_stale_lock_minutes integer DEFAULT 15)
 RETURNS SETOF whatsapp_messages
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
begin
  if not app.is_service_role() then
    raise exception 'Only the queue worker can claim WhatsApp messages.' using errcode = '42501';
  end if;
  if p_batch_size is null or p_batch_size <= 0 or p_batch_size > 500 then
    raise exception 'Batch size must be between 1 and 500.' using errcode = '22023';
  end if;

  return query
  with claimable as (
    select m.id
      from public.whatsapp_messages m
     where m.direction = 'outbound'
       and (
         (m.status = 'queued' and (m.next_attempt_at is null or m.next_attempt_at <= v_now))
         or (
           m.status = 'processing'
           and m.locked_at is not null
           and m.locked_at < v_now - make_interval(mins => p_stale_lock_minutes)
         )
       )
     order by m.next_attempt_at nulls first, m.created_at
     limit p_batch_size
     for update skip locked
  )
  update public.whatsapp_messages m
     set status = 'processing',
         locked_at = v_now
    from claimable c
   where m.id = c.id
  returning m.*;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.clear_must_change_password()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
                                                              update staff_memberships set must_change_password = false where user_id = auth.uid();
                                                              $function$
;

CREATE OR REPLACE FUNCTION public.clear_own_staff_deletion()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
          update staff_memberships
            set deletion_requested_at = null
              where user_id = auth.uid();
              $function$
;

CREATE OR REPLACE FUNCTION public.complete_gym_signup(p_org_name text, p_org_slug citext, p_gym_name text, p_first_name text, p_last_name text, p_branch_name text DEFAULT 'Main Branch'::text, p_owner_phone text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
              declare
                v_org_id uuid;
                  v_gym_id uuid;
                    v_user_id uuid := auth.uid();
                      v_email text;
                      begin
                        if v_user_id is null then
                            raise exception 'You must be signed in to finish setting up a gym.';
                              end if;

                                if exists (select 1 from staff_memberships where user_id = v_user_id) then
                                    raise exception 'This account already belongs to an organization.';
                                      end if;

                                        select email into v_email from auth.users where id = v_user_id;

                                          insert into organizations (slug, name) values (p_org_slug, p_org_name)
                                            returning id into v_org_id;

                                              insert into gyms (organization_id, slug, name) values (v_org_id, 'main', p_gym_name)
                                                returning id into v_gym_id;

                                                  insert into branches (organization_id, gym_id, name) values (v_org_id, v_gym_id, p_branch_name);

                                                    insert into staff_memberships (organization_id, user_id, branch_id, role, email, first_name, last_name, phone_e164)
                                                      values (v_org_id, v_user_id, null, 'owner', v_email, p_first_name, p_last_name, p_owner_phone);

                                                        return v_org_id;
                                                        end;
                                                        $function$
;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_key text, p_limit integer, p_window_ms integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  insert into rate_limits (key, count, reset_at, updated_at)
  values (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0), now())
  on conflict (key) do update
    set count = case when rate_limits.reset_at <= now() then 1 else rate_limits.count + 1 end,
        reset_at = case
                     when rate_limits.reset_at <= now()
                       then now() + make_interval(secs => p_window_ms / 1000.0)
                     else rate_limits.reset_at
                   end,
        updated_at = now()
  returning count into v_count;

  return v_count <= p_limit;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.consume_whatsapp_credits(p_organization_id uuid, p_message_id uuid, p_category text DEFAULT 'utility'::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_cost integer;
  v_balance integer;
begin
  if not (
    app.is_service_role()
    or (
      p_organization_id = any (app.current_user_org_ids())
      and app.is_owner_or_staff(p_organization_id)
    )
  ) then
    raise exception 'Not authorized to use WhatsApp credits for this organization.' using errcode = '42501';
  end if;

  select credits_cost into v_cost from public.whatsapp_credit_rates where category = p_category;
  if v_cost is null then
    v_cost := 1;
  end if;

  insert into public.whatsapp_credit_balances (organization_id)
    values (p_organization_id)
  on conflict (organization_id) do nothing;

  select balance into v_balance
    from public.whatsapp_credit_balances
    where organization_id = p_organization_id
    for update;

  if v_balance < v_cost then
    raise exception 'Insufficient WhatsApp credits.' using errcode = 'P0001';
  end if;

  begin
    insert into public.whatsapp_credit_transactions (organization_id, delta, reason, message_id, balance_after)
      values (p_organization_id, -v_cost, 'consumption', p_message_id, v_balance - v_cost);
  exception
    when unique_violation then
      return v_balance;
  end;

  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;

  return v_balance - v_cost;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.date_dist(date, date)
 RETURNS integer
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$date_dist$function$
;

CREATE OR REPLACE FUNCTION public.delete_inventory_product(p_organization_id uuid, p_product_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_branch_id uuid;
  v_stock integer;
  v_avg_cost bigint;
  v_image_path text;
  v_deleted_at timestamptz;
begin
  select branch_id, current_stock, average_cost_minor, image_path, deleted_at
    into v_branch_id, v_stock, v_avg_cost, v_image_path, v_deleted_at
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  if not (
    p_organization_id = any (app.current_user_org_ids())
    and v_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Only an owner can delete a product.' using errcode = '42501';
  end if;

  if v_deleted_at is not null then
    return null;
  end if;

  if v_stock > 0 then
    insert into public.inventory_transactions (
      organization_id, branch_id, product_id, transaction_type, quantity_change,
      stock_before, stock_after, unit_cost_minor, reason, created_by
    ) values (
      p_organization_id, v_branch_id, p_product_id, 'adjustment', -v_stock,
      v_stock, 0, v_avg_cost, 'Product deleted — remaining stock written off', auth.uid()
    );
  end if;

  update public.inventory_products
  set current_stock = 0, status = 'inactive', image_path = null, deleted_at = now()
  where id = p_product_id and organization_id = p_organization_id;

  return v_image_path;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.float4_dist(real, real)
 RETURNS real
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$float4_dist$function$
;

CREATE OR REPLACE FUNCTION public.float8_dist(double precision, double precision)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$float8_dist$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_consistent(internal, bit, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_same(gbtreekey_var, gbtreekey_var, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bit_union(internal, internal)
 RETURNS gbtreekey_var
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bit_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_consistent(internal, boolean, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_same(gbtreekey2, gbtreekey2, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bool_union(internal, internal)
 RETURNS gbtreekey2
 LANGUAGE c
 IMMUTABLE STRICT
AS '$libdir/btree_gist', $function$gbt_bool_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bpchar_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bpchar_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bpchar_consistent(internal, character, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bpchar_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_consistent(internal, bytea, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_same(gbtreekey_var, gbtreekey_var, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_bytea_union(internal, internal)
 RETURNS gbtreekey_var
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_bytea_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_consistent(internal, money, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_distance(internal, money, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_cash_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_cash_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_consistent(internal, date, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_distance(internal, date, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_same(gbtreekey8, gbtreekey8, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_date_union(internal, internal)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_date_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_decompress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_decompress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_consistent(internal, anyenum, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_same(gbtreekey8, gbtreekey8, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_enum_union(internal, internal)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_enum_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_consistent(internal, real, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_distance(internal, real, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_same(gbtreekey8, gbtreekey8, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float4_union(internal, internal)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float4_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_consistent(internal, double precision, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_distance(internal, double precision, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_float8_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_float8_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_consistent(internal, inet, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_inet_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_inet_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_consistent(internal, smallint, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_distance(internal, smallint, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_same(gbtreekey4, gbtreekey4, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int2_union(internal, internal)
 RETURNS gbtreekey4
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int2_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_consistent(internal, integer, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_distance(internal, integer, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_same(gbtreekey8, gbtreekey8, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int4_union(internal, internal)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int4_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_consistent(internal, bigint, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_distance(internal, bigint, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_int8_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_int8_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_consistent(internal, interval, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_decompress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_decompress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_distance(internal, interval, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_same(gbtreekey32, gbtreekey32, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_intv_union(internal, internal)
 RETURNS gbtreekey32
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_intv_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_consistent(internal, macaddr8, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad8_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad8_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_consistent(internal, macaddr, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_macad_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_macad_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_consistent(internal, numeric, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_same(gbtreekey_var, gbtreekey_var, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_numeric_union(internal, internal)
 RETURNS gbtreekey_var
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_numeric_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_consistent(internal, oid, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_distance(internal, oid, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_same(gbtreekey8, gbtreekey8, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_oid_union(internal, internal)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_oid_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_consistent(internal, text, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_same(gbtreekey_var, gbtreekey_var, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_text_union(internal, internal)
 RETURNS gbtreekey_var
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_text_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_consistent(internal, time without time zone, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_distance(internal, time without time zone, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_time_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_time_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_timetz_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_timetz_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_timetz_consistent(internal, time with time zone, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_timetz_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_consistent(internal, timestamp without time zone, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_distance(internal, timestamp without time zone, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_same(gbtreekey16, gbtreekey16, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_ts_union(internal, internal)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_ts_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_tstz_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_tstz_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_tstz_consistent(internal, timestamp with time zone, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_tstz_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_tstz_distance(internal, timestamp with time zone, smallint, oid, internal)
 RETURNS double precision
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_tstz_distance$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_compress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_compress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_consistent(internal, uuid, smallint, oid, internal)
 RETURNS boolean
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_consistent$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_penalty(internal, internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_penalty$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_picksplit(internal, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_picksplit$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_same(gbtreekey32, gbtreekey32, internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_same$function$
;

CREATE OR REPLACE FUNCTION public.gbt_uuid_union(internal, internal)
 RETURNS gbtreekey32
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_uuid_union$function$
;

CREATE OR REPLACE FUNCTION public.gbt_var_decompress(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_var_decompress$function$
;

CREATE OR REPLACE FUNCTION public.gbt_var_fetch(internal)
 RETURNS internal
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbt_var_fetch$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey16_in(cstring)
 RETURNS gbtreekey16
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey16_out(gbtreekey16)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey2_in(cstring)
 RETURNS gbtreekey2
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey2_out(gbtreekey2)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey32_in(cstring)
 RETURNS gbtreekey32
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey32_out(gbtreekey32)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey4_in(cstring)
 RETURNS gbtreekey4
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey4_out(gbtreekey4)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey8_in(cstring)
 RETURNS gbtreekey8
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey8_out(gbtreekey8)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey_var_in(cstring)
 RETURNS gbtreekey_var
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_in$function$
;

CREATE OR REPLACE FUNCTION public.gbtreekey_var_out(gbtreekey_var)
 RETURNS cstring
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$gbtreekey_out$function$
;

CREATE OR REPLACE FUNCTION public.int2_dist(smallint, smallint)
 RETURNS smallint
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$int2_dist$function$
;

CREATE OR REPLACE FUNCTION public.int4_dist(integer, integer)
 RETURNS integer
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$int4_dist$function$
;

CREATE OR REPLACE FUNCTION public.int8_dist(bigint, bigint)
 RETURNS bigint
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$int8_dist$function$
;

CREATE OR REPLACE FUNCTION public.interval_dist(interval, interval)
 RETURNS interval
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$interval_dist$function$
;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select app.is_platform_admin()
$function$
;

CREATE OR REPLACE FUNCTION public.next_invoice_number(p_organization_id uuid, p_branch_id uuid, p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_value bigint;
  v_padding smallint;
  v_prefix text;
  v_year text;
begin
  -- The gym's own calendar year. Falls back to UTC only if the
  -- organization has somehow gone missing, which cannot happen for a real
  -- payment (branch_id is a composite FK back to it).
  select to_char(timezone(coalesce(o.default_timezone, 'UTC'), now()), 'YYYY')
    into v_year
  from public.organizations o
  where o.id = p_organization_id;
  v_year := coalesce(v_year, to_char(timezone('UTC', now()), 'YYYY'));

  insert into document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value)
  values (p_organization_id, p_branch_id, 'invoice', v_year, p_prefix, 1)
  on conflict (organization_id, branch_id, doc_type, period_key)
  -- L-1: `prefix` is deliberately NOT in the update list. Whatever named
  -- this year's book keeps naming it; a rename is picked up by next
  -- year's row, which is the only point at which changing it is safe.
  do update set next_value = document_sequences.next_value + 1
  returning next_value, padding, prefix into v_value, v_padding, v_prefix;

  return v_prefix || '-' || v_year || '-' || lpad(v_value::text, v_padding, '0');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.next_platform_invoice_number()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_value bigint;
  v_padding smallint;
begin
  insert into platform_document_sequences (doc_type, prefix, next_value)
  values ('platform_invoice', 'MFD', 1)
  on conflict (doc_type)
  do update set next_value = platform_document_sequences.next_value + 1
  returning next_value, padding into v_value, v_padding;

  return 'MFD-' || to_char(now(), 'YYYY') || '-' || lpad(v_value::text, v_padding, '0');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.oid_dist(oid, oid)
 RETURNS oid
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$oid_dist$function$
;

CREATE OR REPLACE FUNCTION public.org_staff_directory(p_org uuid)
 RETURNS TABLE(id uuid, user_id uuid, first_name text, last_name text, role text, branch_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  -- Definer rights, so the membership check has to be explicit or this
  -- becomes a cross-tenant staff directory.
  if p_org is null or not (p_org = any (app.current_user_org_ids())) then
    raise exception 'org_staff_directory: not a member of that organization'
      using errcode = '42501';
  end if;

  return query
  select s.id, s.user_id, s.first_name, s.last_name, s.role, s.branch_id
  from public.staff_memberships s
  where s.organization_id = p_org
  order by s.created_at;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.plan_effective_price(p_package_id uuid, p_at timestamp with time zone DEFAULT now())
 RETURNS TABLE(package_id uuid, price_minor bigint, currency text, offer_id uuid, discount_type text, discount_value numeric, discount_minor bigint, effective_price_minor bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
  with base as (
    select id, price_minor, currency from platform_packages where id = p_package_id
  ),
  best_offer as (
    select o.*
    from plan_offers o, base b
    where o.package_id = p_package_id
      and o.is_enabled
      and (o.starts_at is null or o.starts_at <= p_at)
      and (o.expires_at is null or o.expires_at > p_at)
    order by
      (case when o.discount_type = 'percent'
        then floor(b.price_minor * o.discount_value / 100.0)
        else least(o.discount_value, b.price_minor - 1) end) desc,
      o.created_at desc
    limit 1
  )
  select
    b.id,
    b.price_minor,
    b.currency,
    bo.id,
    bo.discount_type,
    bo.discount_value,
    coalesce((case
      when bo.discount_type = 'percent' then floor(b.price_minor * bo.discount_value / 100.0)
      when bo.discount_type = 'fixed' then least(bo.discount_value, b.price_minor - 1)
      else 0 end), 0)::bigint,
    (b.price_minor - coalesce((case
      when bo.discount_type = 'percent' then floor(b.price_minor * bo.discount_value / 100.0)
      when bo.discount_type = 'fixed' then least(bo.discount_value, b.price_minor - 1)
      else 0 end), 0))::bigint
  from base b left join best_offer bo on true
$function$
;

CREATE OR REPLACE FUNCTION public.plan_resource_count(p_org uuid, p_resource text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    declare
      v_count integer;
      begin
        if p_org is null or not (p_org = any (app.current_user_org_ids())) then
            raise exception 'plan_resource_count: not a member of that organization'
                  using errcode = '42501';
                    end if;

                      if p_resource = 'members' then
                          select count(*)::integer into v_count
                              from public.members m
                                  where m.organization_id = p_org
                                        and m.deleted_at is null;

                                          elsif p_resource = 'branches' then
                                              select count(*)::integer into v_count
                                                  from public.branches b
                                                      where b.organization_id = p_org
                                                            and b.status = 'active';

                                                              elsif p_resource = 'staff' then
                                                                  select
                                                                        (
                                                                                select count(*)
                                                                                        from public.staff_memberships s
                                                                                                where s.organization_id = p_org
                                                                                                          and s.role <> 'owner'
                                                                                                                )
                                                                                                                      +
                                                                                                                            (
                                                                                                                                    select count(*)
                                                                                                                                            from public.staff_invitations i
                                                                                                                                                    where i.organization_id = p_org
                                                                                                                                                              and i.status = 'pending'
                                                                                                                                                                    )
                                                                                                                                                                        into v_count;

                                                                                                                                                                          else
                                                                                                                                                                              raise exception 'plan_resource_count: unknown resource %', p_resource
                                                                                                                                                                                    using errcode = '22023';
                                                                                                                                                                                      end if;

                                                                                                                                                                                        return coalesce(v_count, 0);
                                                                                                                                                                                        end;
                                                                                                                                                                                        $function$
;

CREATE OR REPLACE FUNCTION public.prune_audit_log(p_keep_days integer DEFAULT 730)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_deleted integer;
begin
  delete from audit_log where at < now() - make_interval(days => greatest(p_keep_days, 30));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_bulk_communication_runs(p_keep_days integer DEFAULT 400)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_deleted integer;
begin
  delete from public.bulk_communication_runs
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1))
    and status in ('completed', 'failed');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_payment_provider_events(p_keep_days integer DEFAULT 90)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_deleted integer;
begin
  -- Only events that were actually resolved. An unprocessed event with a
  -- processing_error is the one M-12 exists to surface — deleting those
  -- would quietly erase the thing an owner still has to act on.
  delete from public.payment_provider_events
  where received_at < now() - make_interval(days => greatest(p_keep_days, 7))
    and processed_at is not null;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_query_perf_events(p_keep_days integer DEFAULT 7)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_deleted integer;
begin
  delete from public.query_perf_events
  where started_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_rate_limits()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_deleted integer;
begin
  delete from rate_limits where reset_at < now() - interval '1 day';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_recurring_expense_dispatches(p_keep_days integer DEFAULT 400)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_deleted integer;
begin
  delete from public.recurring_expense_dispatches
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.prune_reminder_dispatches(p_keep_days integer DEFAULT 400)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               declare
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 v_deleted integer;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 begin
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   delete from public.reminder_dispatches
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     where created_at < now() - make_interval(days => greatest(p_keep_days, 1));
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       get diagnostics v_deleted = row_count;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         return v_deleted;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         end;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         $function$
;

CREATE OR REPLACE FUNCTION public.prune_whatsapp_messages(p_keep_days integer DEFAULT 400)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_deleted integer;
begin
  delete from public.whatsapp_messages
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1))
    and status in ('sent', 'delivered', 'read', 'failed');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.purchase_whatsapp_credits(p_organization_id uuid, p_amount integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_balance integer;
begin
  if not (app.is_service_role() or app.is_owner(p_organization_id)) then
    raise exception 'Only the gym owner can add WhatsApp credits.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be a positive number of credits.' using errcode = '22023';
  end if;

  insert into public.whatsapp_credit_balances (organization_id, balance, purchased_total)
    values (p_organization_id, p_amount, p_amount)
  on conflict (organization_id) do update
    set balance = whatsapp_credit_balances.balance + excluded.balance,
        purchased_total = whatsapp_credit_balances.purchased_total + excluded.purchased_total,
        updated_at = now()
  returning balance into v_balance;

  insert into public.whatsapp_credit_transactions (organization_id, delta, reason, balance_after, created_by)
    values (p_organization_id, p_amount, 'purchase', v_balance, auth.uid());

  return v_balance;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.recent_duplicate_payment_exists(p_member_id uuid, p_amount_minor bigint, p_method text, p_window_minutes integer DEFAULT 15)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1
    from payments p
    where p.member_id = p_member_id
      and p.organization_id = any (app.current_user_org_ids())
      and p.branch_id = any (app.current_user_branch_ids())
      and p.amount_minor = p_amount_minor
      and p.method = p_method
      and p.status in ('succeeded', 'pending_confirmation')
      and p.created_at >= now() - make_interval(mins => greatest(p_window_minutes, 0))
  );
$function$
;

CREATE OR REPLACE FUNCTION public.record_inventory_adjustment(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_transaction_type text, p_quantity_change integer, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_stock_before integer;
  v_avg_cost bigint;
  v_stock_after integer;
  v_transaction_id bigint;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Not authorized to adjust stock for this branch.' using errcode = '42501';
  end if;

  if p_transaction_type not in ('adjustment', 'damaged', 'expired', 'return') then
    raise exception 'Invalid adjustment type.' using errcode = '22023';
  end if;

  if p_quantity_change is null or p_quantity_change = 0 then
    raise exception 'Enter a non-zero quantity change.' using errcode = '22023';
  end if;

  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required for a stock adjustment.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  v_stock_after := v_stock_before + p_quantity_change;
  if v_stock_after < 0 then
    raise exception 'This would take stock below zero (currently %).', v_stock_before
      using errcode = '23514';
  end if;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reason, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_transaction_type, p_quantity_change,
    v_stock_before, v_stock_after, v_avg_cost, p_reason, auth.uid()
  ) returning id into v_transaction_id;

  update public.inventory_products
  set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_transaction_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.record_inventory_purchase(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_quantity integer, p_unit_cost_minor bigint, p_gst_percent numeric, p_supplier text, p_purchase_date date, p_reference text, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_stock_before integer;
  v_avg_cost_before bigint;
  v_stock_after integer;
  v_avg_cost_after bigint;
  v_total_cost bigint;
  v_gst_amount bigint;
  v_purchase_id uuid;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner(p_organization_id)
  ) then
    raise exception 'Not authorized to record a purchase for this branch.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
  end if;
  if p_unit_cost_minor is null or p_unit_cost_minor < 0 then
    raise exception 'Unit cost cannot be negative.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost_before
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  v_stock_after := v_stock_before + p_quantity;
  v_avg_cost_after := round(
    ((v_stock_before * v_avg_cost_before) + (p_quantity * p_unit_cost_minor))::numeric / v_stock_after
  );
  v_total_cost := p_quantity * p_unit_cost_minor;
  v_gst_amount := case when p_gst_percent is not null then round(v_total_cost * p_gst_percent / 100.0) else 0 end;

  insert into public.inventory_purchases (
    organization_id, branch_id, product_id, quantity, unit_cost_minor, total_cost_minor,
    gst_percent, gst_amount_minor, supplier, purchase_date, reference, notes, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_quantity, p_unit_cost_minor, v_total_cost,
    p_gst_percent, v_gst_amount, p_supplier, p_purchase_date, p_reference, p_notes, auth.uid()
  ) returning id into v_purchase_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'purchase', p_quantity,
    v_stock_before, v_stock_after, p_unit_cost_minor, 'inventory_purchases', v_purchase_id, auth.uid()
  );

  update public.inventory_products
  set current_stock = v_stock_after, average_cost_minor = v_avg_cost_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_purchase_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.record_inventory_sale(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_member_id uuid, p_quantity integer, p_unit_price_minor bigint, p_discount_minor bigint, p_gst_percent numeric, p_payment_method text, p_sale_date date, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_stock_before integer;
  v_avg_cost bigint;
  v_stock_after integer;
  v_base_amount bigint;
  v_gst_amount bigint;
  v_final_amount bigint;
  v_total_cost bigint;
  v_sale_id uuid;
begin
  if not (
    p_organization_id = any (app.current_user_org_ids())
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
  ) then
    raise exception 'Not authorized to record a sale for this branch.' using errcode = '42501';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Enter a quantity greater than zero.' using errcode = '22023';
  end if;
  if p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque') then
    raise exception 'Choose a valid payment method.' using errcode = '22023';
  end if;

  select current_stock, average_cost_minor into v_stock_before, v_avg_cost
  from public.inventory_products
  where id = p_product_id and organization_id = p_organization_id and branch_id = p_branch_id
  for update;

  if not found then
    raise exception 'Product not found.' using errcode = 'P0002';
  end if;

  if v_stock_before < p_quantity then
    raise exception 'Only % left in stock — cannot sell %.', v_stock_before, p_quantity
      using errcode = '23514';
  end if;

  v_stock_after := v_stock_before - p_quantity;
  v_base_amount := greatest((p_quantity * p_unit_price_minor) - coalesce(p_discount_minor, 0), 0);
  v_gst_amount := case when p_gst_percent is not null then round(v_base_amount * p_gst_percent / 100.0) else 0 end;
  v_final_amount := v_base_amount + v_gst_amount;
  v_total_cost := v_avg_cost * p_quantity;

  insert into public.inventory_sales (
    organization_id, branch_id, product_id, member_id, quantity, unit_price_minor, discount_minor,
    gst_percent, gst_amount_minor, base_amount_minor, final_amount_minor, unit_cost_minor,
    total_cost_minor, payment_method, sale_date, notes, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, p_member_id, p_quantity, p_unit_price_minor,
    coalesce(p_discount_minor, 0), p_gst_percent, v_gst_amount, v_base_amount, v_final_amount,
    v_avg_cost, v_total_cost, p_payment_method, coalesce(p_sale_date, current_date), p_notes, auth.uid()
  ) returning id into v_sale_id;

  insert into public.inventory_transactions (
    organization_id, branch_id, product_id, transaction_type, quantity_change,
    stock_before, stock_after, unit_cost_minor, reference_table, reference_id, created_by
  ) values (
    p_organization_id, p_branch_id, p_product_id, 'sale', -p_quantity,
    v_stock_before, v_stock_after, v_avg_cost, 'inventory_sales', v_sale_id, auth.uid()
  );

  update public.inventory_products
  set current_stock = v_stock_after
  where id = p_product_id and organization_id = p_organization_id;

  return v_sale_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_match(citext, citext)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_match( $1::pg_catalog.text, $2::pg_catalog.text, 'i' );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_match(citext, citext, text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_match( $1::pg_catalog.text, $2::pg_catalog.text, CASE WHEN pg_catalog.strpos($3, 'c') = 0 THEN  $3 || 'i' ELSE $3 END );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_matches(citext, citext)
 RETURNS SETOF text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT ROWS 1
AS $function$
    SELECT pg_catalog.regexp_matches( $1::pg_catalog.text, $2::pg_catalog.text, 'i' );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_matches(citext, citext, text)
 RETURNS SETOF text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT ROWS 10
AS $function$
    SELECT pg_catalog.regexp_matches( $1::pg_catalog.text, $2::pg_catalog.text, CASE WHEN pg_catalog.strpos($3, 'c') = 0 THEN  $3 || 'i' ELSE $3 END );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_replace(citext, citext, text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_replace( $1::pg_catalog.text, $2::pg_catalog.text, $3, 'i');
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_replace(citext, citext, text, text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_replace( $1::pg_catalog.text, $2::pg_catalog.text, $3, CASE WHEN pg_catalog.strpos($4, 'c') = 0 THEN  $4 || 'i' ELSE $4 END);
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_split_to_array(citext, citext)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_split_to_array( $1::pg_catalog.text, $2::pg_catalog.text, 'i' );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_split_to_array(citext, citext, text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_split_to_array( $1::pg_catalog.text, $2::pg_catalog.text, CASE WHEN pg_catalog.strpos($3, 'c') = 0 THEN  $3 || 'i' ELSE $3 END );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_split_to_table(citext, citext)
 RETURNS SETOF text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_split_to_table( $1::pg_catalog.text, $2::pg_catalog.text, 'i' );
$function$
;

CREATE OR REPLACE FUNCTION public.regexp_split_to_table(citext, citext, text)
 RETURNS SETOF text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_split_to_table( $1::pg_catalog.text, $2::pg_catalog.text, CASE WHEN pg_catalog.strpos($3, 'c') = 0 THEN  $3 || 'i' ELSE $3 END );
$function$
;

CREATE OR REPLACE FUNCTION public.replace(citext, citext, citext)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.regexp_replace( $1::pg_catalog.text, pg_catalog.regexp_replace($2::pg_catalog.text, '([^a-zA-Z_0-9])', E'\\\\\\1', 'g'), $3::pg_catalog.text, 'gi' );
$function$
;

CREATE OR REPLACE FUNCTION public.report_category_badges(p_org uuid)
 RETURNS TABLE(category text, unread_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with since as (
    select c.category,
           coalesce(v.last_viewed_at, '-infinity'::timestamptz) as last_viewed_at
    from (values ('revenue'), ('memberships'), ('sales'), ('expenses'), ('accounts')) as c(category)
    left join public.report_category_views v
      on v.category = c.category
     and v.organization_id = p_org
     and v.user_id = (select auth.uid())
  )
  select
    s.category,
    (case s.category
      when 'revenue' then
        (select count(*) from public.payments p where p.organization_id = p_org and p.created_at > s.last_viewed_at)
      when 'memberships' then
        (select count(*) from public.member_subscriptions ms where ms.organization_id = p_org and ms.created_at > s.last_viewed_at)
      when 'sales' then
        (select count(*) from public.inventory_sales inv where inv.organization_id = p_org and inv.created_at > s.last_viewed_at)
      when 'expenses' then
        (select count(*) from public.expenses e where e.organization_id = p_org and e.created_at > s.last_viewed_at)
      when 'accounts' then
        (select count(*) from public.payments p2 where p2.organization_id = p_org and p2.created_at > s.last_viewed_at)
        + (select count(*) from public.expenses e2 where e2.organization_id = p_org and e2.created_at > s.last_viewed_at)
      else 0
    end)::integer as unread_count
  from since s
$function$
;

CREATE OR REPLACE FUNCTION public.request_own_staff_deletion()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update staff_memberships
    set deletion_requested_at = now()
      where user_id = auth.uid();
      $function$
;

CREATE OR REPLACE FUNCTION public.resolve_plan_group_id(p_organization_id uuid, p_gym_id uuid, p_group_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_id uuid;
begin
  if p_group_id is not null then
    return p_group_id;
  end if;

  select id into v_id from plan_groups
    where organization_id = p_organization_id and gym_id = p_gym_id and is_default = true
    limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into plan_groups (organization_id, gym_id, name, is_default)
  values (p_organization_id, p_gym_id, 'General', true)
  on conflict (organization_id, gym_id, name) do update set is_default = true
  returning id into v_id;

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.run_retention()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_result jsonb;
begin
  v_result := jsonb_build_object(
    'payment_provider_events',   public.prune_payment_provider_events(),
    'query_perf_events',         public.prune_query_perf_events(),
    'audit_log',                 public.prune_audit_log(),
    'reminder_dispatches',       public.prune_reminder_dispatches(),
    'rate_limits',                public.prune_rate_limits(),
    'whatsapp_messages',         public.prune_whatsapp_messages(),
    'bulk_communication_runs',   public.prune_bulk_communication_runs()
  );
  return v_result;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.sell_membership_write(p_organization_id uuid, p_member_id uuid, p_branch_id uuid, p_plan_id uuid, p_plan_name_snapshot text, p_start_date date, p_end_date date, p_agreed_price_minor bigint, p_list_price_minor bigint, p_currency text, p_price_override_reason text, p_trainer_id uuid, p_group_id uuid, p_superseded_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
declare
  v_new_id uuid;
  v_cancelled_count int;
  v_expected_count int;
begin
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
      and group_id = p_group_id
      and status in ('active', 'frozen');
    get diagnostics v_cancelled_count = row_count;

    if v_cancelled_count <> v_expected_count then
      raise exception 'This member''s membership changed since it was last checked -- please try again.'
        using errcode = 'P0002';
    end if;
  end if;

  insert into member_subscriptions (
    organization_id, member_id, branch_id, plan_id, plan_name_snapshot,
    start_date, end_date, agreed_price_minor, list_price_minor, currency,
    price_override_reason, trainer_id, group_id
  ) values (
    p_organization_id, p_member_id, p_branch_id, p_plan_id, p_plan_name_snapshot,
    p_start_date, p_end_date, p_agreed_price_minor, p_list_price_minor, p_currency,
    p_price_override_reason, p_trainer_id, p_group_id
  )
  returning id into v_new_id;

  return v_new_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.settle_whatsapp_credit_purchase(p_purchase_id uuid, p_provider_payment_id text, p_provider_metadata jsonb)
 RETURNS TABLE(outcome text, balance integer, credits integer, org_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app', 'pg_temp'
AS $function$
                                                                                  declare
                                                                                    v_purchase public.whatsapp_credit_purchases%rowtype;
                                                                                      v_balance integer;
                                                                                      begin
                                                                                        if not app.is_service_role() then
                                                                                            raise exception 'Only the payment verification service can settle a WhatsApp credit purchase.' using errcode = '42501';
                                                                                              end if;

                                                                                                update public.whatsapp_credit_purchases
                                                                                                    set status = 'succeeded',
                                                                                                            provider_payment_id = p_provider_payment_id,
                                                                                                                    provider_metadata = p_provider_metadata,
                                                                                                                            paid_at = now()
                                                                                                                                where id = p_purchase_id and status = 'created'
                                                                                                                                    returning * into v_purchase;

                                                                                                                                      if v_purchase.id is null then
                                                                                                                                          -- Either genuinely unknown or already resolved — the caller re-reads
                                                                                                                                              -- the row to tell those two apart, same pattern settlePlatformPayment/
                                                                                                                                                  -- settleGatewayPayment already use.
                                                                                                                                                      return query select 'not_updated'::text, null::integer, null::integer, null::uuid;
                                                                                                                                                          return;
                                                                                                                                                            end if;

                                                                                                                                                              insert into public.whatsapp_credit_balances (organization_id, balance, purchased_total)
                                                                                                                                                                  values (v_purchase.organization_id, v_purchase.credits, v_purchase.credits)
                                                                                                                                                                    on conflict (organization_id) do update
                                                                                                                                                                        set balance = whatsapp_credit_balances.balance + excluded.balance,
                                                                                                                                                                                purchased_total = whatsapp_credit_balances.purchased_total + excluded.purchased_total,
                                                                                                                                                                                        updated_at = now()
                                                                                                                                                                                          returning whatsapp_credit_balances.balance into v_balance;

                                                                                                                                                                                            insert into public.whatsapp_credit_transactions
                                                                                                                                                                                                  (organization_id, delta, reason, purchase_id, balance_after, created_by)
                                                                                                                                                                                                      values (v_purchase.organization_id, v_purchase.credits, 'purchase', v_purchase.id, v_balance, v_purchase.initiated_by);

                                                                                                                                                                                                        return query select 'settled'::text, v_balance, v_purchase.credits, v_purchase.organization_id;
                                                                                                                                                                                                        end;
                                                                                                                                                                                                        $function$
;

CREATE OR REPLACE FUNCTION public.split_part(citext, citext, integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT (pg_catalog.regexp_split_to_array( $1::pg_catalog.text, pg_catalog.regexp_replace($2::pg_catalog.text, '([^a-zA-Z_0-9])', E'\\\\\\1', 'g'), 'i'))[$3];
$function$
;

CREATE OR REPLACE FUNCTION public.strpos(citext, citext)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.strpos( pg_catalog.lower( $1::pg_catalog.text ), pg_catalog.lower( $2::pg_catalog.text ) );
$function$
;

CREATE OR REPLACE FUNCTION public.subscription_paid_minor(p_subscription_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(sum(p.amount_minor), 0)::bigint
  from payments p
  where p.subscription_id = p_subscription_id
    and p.organization_id = any (app.current_user_org_ids())
    and p.branch_id = any (app.current_user_branch_ids())
    and p.status = 'succeeded';
$function$
;

CREATE OR REPLACE FUNCTION public.texticlike(citext, citext)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticlike$function$
;

CREATE OR REPLACE FUNCTION public.texticlike(citext, text)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticlike$function$
;

CREATE OR REPLACE FUNCTION public.texticnlike(citext, citext)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticnlike$function$
;

CREATE OR REPLACE FUNCTION public.texticnlike(citext, text)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticnlike$function$
;

CREATE OR REPLACE FUNCTION public.texticregexeq(citext, citext)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticregexeq$function$
;

CREATE OR REPLACE FUNCTION public.texticregexeq(citext, text)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticregexeq$function$
;

CREATE OR REPLACE FUNCTION public.texticregexne(citext, citext)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticregexne$function$
;

CREATE OR REPLACE FUNCTION public.texticregexne(citext, text)
 RETURNS boolean
 LANGUAGE internal
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$texticregexne$function$
;

CREATE OR REPLACE FUNCTION public.time_dist(time without time zone, time without time zone)
 RETURNS interval
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$time_dist$function$
;

CREATE OR REPLACE FUNCTION public.translate(citext, citext, text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE STRICT
AS $function$
    SELECT pg_catalog.translate( pg_catalog.translate( $1::pg_catalog.text, pg_catalog.lower($2::pg_catalog.text), $3), pg_catalog.upper($2::pg_catalog.text), $3);
$function$
;

CREATE OR REPLACE FUNCTION public.ts_dist(timestamp without time zone, timestamp without time zone)
 RETURNS interval
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$ts_dist$function$
;

CREATE OR REPLACE FUNCTION public.tstz_dist(timestamp with time zone, timestamp with time zone)
 RETURNS interval
 LANGUAGE c
 IMMUTABLE PARALLEL SAFE STRICT
AS '$libdir/btree_gist', $function$tstz_dist$function$
;

CREATE OR REPLACE FUNCTION public.unread_notification_count(p_org uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select count(*)::integer
  from public.notifications n
  where n.organization_id = p_org
    and not exists (
      select 1 from public.notification_reads r
      where r.notification_id = n.id
        and r.user_id = (select auth.uid())
    )
$function$
;

CREATE OR REPLACE FUNCTION public.unresolved_gateway_events(p_org uuid)
 RETURNS TABLE(id uuid, provider text, event_type text, received_at timestamp with time zone, processing_error text, attempts integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     begin
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       if p_org is null or not app.is_owner(p_org) then
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           raise exception 'unresolved_gateway_events: owner access required'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 using errcode = '42501';
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   end if;

                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     return query
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       select e.id, e.provider, e.event_type, e.received_at, e.processing_error, e.attempts
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         from public.payment_provider_events e
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           where e.organization_id = p_org
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               and e.processed_at is null
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   and e.processing_error is not null
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     order by e.received_at desc
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       limit 20;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       end;
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       $function$
;