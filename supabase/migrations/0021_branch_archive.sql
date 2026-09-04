-- Branches supported create only — no rename, no archive. Mirrors the
-- membership_plans catalogue pattern (migration 0001): a branch is never
-- hard-deleted (every tenant table has an FK to it), just marked
-- 'archived' so it stops being offered as a working/switchable branch
-- while its historical members/payments/staff assignments stay intact and
-- still resolvable by name.
alter table public.branches
  add column status text not null default 'active' check (status in ('active', 'archived'));
