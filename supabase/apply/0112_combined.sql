-- Paste into the Supabase SQL Editor. Same content as supabase/migrations/0112_organization_tagline.sql, in one transaction.
begin;
-- 0112: an optional gym tagline (e.g. "Unisex Gym • Fully Air-Conditioned"),
-- shown under the gym name on receipts and invoices.
--
-- Additive and backward compatible:
--   * nullable, no default, no backfill: every existing gym keeps tagline
--     null, and its name is not touched;
--   * at most 120 characters, and never blank, so "no tagline" has exactly one
--     representation (null) that every renderer can test for;
--   * no new policy: organizations_update (0001) already restricts every
--     update of this row to an owner of that organization (app.is_owner), and
--     organizations_select limits reads to members, so the tagline inherits
--     the same tenant isolation as the gym name and address.
--
-- Repeatable: safe to run more than once.

alter table public.organizations
  add column if not exists tagline text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'organizations_tagline_check'
      and conrelid = 'public.organizations'::regclass
  ) then
    alter table public.organizations
      add constraint organizations_tagline_check
      check (tagline is null or (char_length(tagline) <= 120 and btrim(tagline) <> ''));
  end if;
end
$$;

comment on column public.organizations.tagline is
  'Optional short description or slogan shown under the gym name on receipts and invoices. Null when not set; at most 120 characters.';
commit;
