-- ─────────────────────────────────────────────────────────────────────────
-- Human-readable business IDs — organizations.gym_code, members.member_code,
-- inventory_products.product_code.
--
-- The Supabase UUID stays the real primary key and every foreign key
-- everywhere in this schema keeps referencing it unchanged. These columns
-- are a second, purely display-oriented identifier: short, readable, and
-- generated server-side so the frontend never invents one.
--
-- All three are generated in a BEFORE INSERT trigger (so every write path —
-- the app, bulk import, a future admin tool — gets one automatically with no
-- application code deciding the format) and backfilled once for existing
-- rows below. Concurrency safety: gym_code and member_code use an advisory
-- transaction lock (scoped globally for gym_code, per-organization for
-- member_code) so two rows computing a candidate at the same instant cannot
-- both pick the same suffix before either commits — the same problem
-- next_invoice_number()/document_sequences solve with a row lock, just for a
-- lookup-based generator rather than a dense counter. product_code instead
-- uses a real gapless-style row-locked counter (product_code_sequences),
-- since a product has no natural mnemonic input to make collisions rare in
-- the first place.
-- ─────────────────────────────────────────────────────────────────────────

-- ── shared helpers ─────────────────────────────────────────────────────

-- Two-letter (by default) initials from a business name: first letter of
-- each significant word, in order; if the name has fewer significant words
-- than requested letters, pads from the name's own remaining letters; never
-- returns an empty/invalid prefix (falls back to "GY", then pads with "X").
-- Ignores punctuation and digits when forming initials, per the "ignore
-- special characters" / "never an empty prefix" requirements.
create or replace function app.gym_initials(p_name text, p_len int default 2)
returns text
language plpgsql
immutable
set search_path = public, app, pg_temp
as $$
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
$$;

-- Bijective base-26 letter suffix: 0 -> A, 1 -> B, ... 25 -> Z, 26 -> AA,
-- 27 -> AB, ... — the same scheme spreadsheet column names use, so a
-- uniqueness collision never runs out of suffixes.
create or replace function app.suffix_letters(p_index int)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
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
$$;

revoke execute on function app.gym_initials(text, int) from public, anon;
grant execute on function app.gym_initials(text, int) to authenticated, service_role;
revoke execute on function app.suffix_letters(int) from public, anon;
grant execute on function app.suffix_letters(int) to authenticated, service_role;

-- ── organizations.gym_code ─────────────────────────────────────────────
-- Format: "{2-letter initials}-{MMYY}{suffix}", e.g. "GG-0926A" for
-- Gold's Gym onboarded September 2026. Unique across the whole app (this is
-- shown as the gym's own identity, not scoped to anything).

alter table organizations add column if not exists gym_code text;

create or replace function app.compute_gym_code(p_name text, p_created_at timestamptz)
returns text
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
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
$$;

create or replace function app.assign_gym_code()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if new.gym_code is null then
    new.gym_code := app.compute_gym_code(new.name, coalesce(new.created_at, now()));
  end if;
  return new;
end;
$$;

drop trigger if exists assign_gym_code on organizations;
create trigger assign_gym_code
  before insert on organizations
  for each row execute function app.assign_gym_code();

revoke execute on function app.compute_gym_code(text, timestamptz) from public, anon;
grant execute on function app.compute_gym_code(text, timestamptz) to authenticated, service_role;

do $$
declare r record;
begin
  for r in select id, name, created_at from organizations where gym_code is null order by created_at loop
    update organizations set gym_code = app.compute_gym_code(r.name, r.created_at) where id = r.id;
  end loop;
end $$;

alter table organizations alter column gym_code set not null;
alter table organizations add constraint organizations_gym_code_key unique (gym_code);

-- ── members.member_code ────────────────────────────────────────────────
-- Format: "{2-letter gym initials}{first 3 digits}{last 2 digits of the
-- member's local phone number}{suffix}", e.g. "GG98701A" — readable and
-- meaningful to staff (ties back to the gym and the phone on file), unique
-- per organization. The 5 phone digits alone are not unique (many numbers
-- share a first-3/last-2), so the trailing A/B/C… suffix is what actually
-- guarantees uniqueness — resolved with the same advisory-lock technique as
-- gym_code, scoped per organization so two different gyms never contend.

alter table members add column if not exists member_code text;

create or replace function app.compute_member_code(p_organization_id uuid, p_phone_e164 text, p_member_id uuid)
returns text
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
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
    -- No usable phone digits (shouldn't happen — phone is required at the
    -- application layer — but a trigger must never fail a member insert
    -- over a formatting surprise). Pad from the row's own id so the
    -- mnemonic stays deterministic and non-empty.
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
$$;

create or replace function app.assign_member_code()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if new.member_code is null then
    new.member_code := app.compute_member_code(new.organization_id, new.phone_e164, new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists assign_member_code on members;
create trigger assign_member_code
  before insert on members
  for each row execute function app.assign_member_code();

revoke execute on function app.compute_member_code(uuid, text, uuid) from public, anon;
grant execute on function app.compute_member_code(uuid, text, uuid) to authenticated, service_role;

do $$
declare r record;
begin
  for r in select id, organization_id, phone_e164 from members where member_code is null order by created_at loop
    update members set member_code = app.compute_member_code(r.organization_id, r.phone_e164, r.id) where id = r.id;
  end loop;
end $$;

alter table members alter column member_code set not null;
alter table members add constraint members_org_member_code_key unique (organization_id, member_code);
create index if not exists members_member_code_search_idx on members (organization_id, member_code);

-- ── inventory_products.product_code ────────────────────────────────────
-- Format: "PROD-000001", one gapless-style counter per organization —
-- exactly next_invoice_number()'s row-locked upsert-increment shape, just
-- for a product code instead of an invoice number.

create table if not exists product_code_sequences (
  organization_id uuid primary key references organizations (id) on delete cascade,
  next_value bigint not null default 1
);

alter table product_code_sequences enable row level security;
alter table product_code_sequences force row level security;
-- No client policies at all — service-role/SECURITY DEFINER only, same
-- shape as document_sequences (migration 0047's fix for the exact same
-- "staff could reset the counter" class of bug).

alter table inventory_products add column if not exists product_code text;

create or replace function app.next_product_code(p_organization_id uuid)
returns text
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_next bigint;
begin
  insert into product_code_sequences (organization_id, next_value)
  values (p_organization_id, 2)
  on conflict (organization_id) do update set next_value = product_code_sequences.next_value + 1
  returning next_value - 1 into v_next;

  return 'PROD-' || lpad(v_next::text, 6, '0');
end;
$$;

create or replace function app.assign_product_code()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if new.product_code is null then
    new.product_code := app.next_product_code(new.organization_id);
  end if;
  return new;
end;
$$;

drop trigger if exists assign_product_code on inventory_products;
create trigger assign_product_code
  before insert on inventory_products
  for each row execute function app.assign_product_code();

revoke execute on function app.next_product_code(uuid) from public, anon;
grant execute on function app.next_product_code(uuid) to authenticated, service_role;

do $$
declare r record;
begin
  for r in select id, organization_id from inventory_products where product_code is null order by created_at loop
    update inventory_products set product_code = app.next_product_code(r.organization_id) where id = r.id;
  end loop;
end $$;

alter table inventory_products alter column product_code set not null;
alter table inventory_products add constraint inventory_products_org_product_code_key unique (organization_id, product_code);
create index if not exists inventory_products_product_code_search_idx on inventory_products (organization_id, product_code);
