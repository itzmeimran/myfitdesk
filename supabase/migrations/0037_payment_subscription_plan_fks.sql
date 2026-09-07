-- Audit finding H-4 (high): payments.subscription_id and
-- member_subscriptions.plan_id are the only two relationships in this schema
-- with no foreign key behind them. Every other one is a composite
-- (id, organization_id) FK with `on delete restrict`, which is what makes
-- cross-tenant references structurally impossible rather than merely unlikely.
--
-- These two were almost certainly left unconstrained because both are
-- legitimately nullable — a payment need not be tied to a membership, and a
-- custom membership has no plan. A composite FK handles that on its own:
-- Postgres MATCH SIMPLE (the default) skips the check entirely when any
-- column of the key is null, so a null subscription_id or plan_id is still
-- perfectly legal after this.
--
-- Verified before writing this: the live data is currently clean — 0 rows
-- across all four checks (missing target, wrong org, wrong member, wrong
-- branch) — so these apply without any cleanup. The problem this closes is
-- the *next* mis-linked row, not an existing one. recordPaymentCore accepted
-- any uuid the browser sent as subscriptionId after only a z.string().uuid()
-- check, and a mis-linked payment silently corrupts the receipt's "covers
-- period", the member's lifetime value, and the reports' membership-revenue
-- and new-vs-renewal splits.
--
-- The matching application-side check (the subscription must belong to the
-- same *member*, which a composite FK on organization_id cannot express)
-- goes into recordPaymentCore separately.

-- A payment's membership term must exist and belong to the same organization.
alter table public.payments
  add constraint payments_subscription_id_organization_id_fkey
  foreign key (subscription_id, organization_id)
  references public.member_subscriptions (id, organization_id)
  on delete restrict;

-- A membership's catalogue plan must exist and belong to the same
-- organization. `on delete restrict` also makes the "plans are archived,
-- never deleted" rule (plan.md §7.5) a database guarantee rather than a
-- convention the application has to remember — a plan with any membership
-- history behind it can no longer be hard-deleted, even by an owner calling
-- PostgREST directly under plans_write_owner.
alter table public.member_subscriptions
  add constraint member_subscriptions_plan_id_organization_id_fkey
  foreign key (plan_id, organization_id)
  references public.membership_plans (id, organization_id)
  on delete restrict;

-- Supporting indexes for the new FKs. Postgres does not create these
-- automatically, and without them the referential-integrity check on the
-- parent side (and any future embed) does a sequential scan.
create index if not exists payments_subscription_id_idx
  on public.payments (subscription_id, organization_id)
  where subscription_id is not null;

create index if not exists member_subscriptions_plan_id_idx
  on public.member_subscriptions (plan_id, organization_id)
  where plan_id is not null;
