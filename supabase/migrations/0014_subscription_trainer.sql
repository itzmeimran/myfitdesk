-- Optional trainer assignment on a membership term, for the "personal
-- coaching" case in the redesigned Add-Member onboarding flow (a member
-- who bought personal training can have a trainer picked at sale time).
-- Nullable and additive — every existing row and every other sell path
-- (Extend/Change plan) keeps working unchanged with trainer_id left null.
alter table public.member_subscriptions
  add column trainer_id uuid references public.staff_memberships(id) on delete set null;

create index member_subscriptions_trainer_id_idx on public.member_subscriptions (trainer_id)
  where trainer_id is not null;
