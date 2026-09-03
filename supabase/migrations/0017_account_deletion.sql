-- Account deactivation/deletion-request state — distinct from a hard
-- delete. An owner requesting deletion marks the whole organization;
-- staff/trainer marks just their own staff_memberships row. Neither column
-- being set is the normal case; getSessionContext() checks both and blocks
-- further access once either is set, but nothing here ever actually erases
-- data — final permanent deletion is a manual platform-owner step, per the
-- requirement that this not be automated.
alter table public.organizations add column deletion_requested_at timestamptz;
alter table public.staff_memberships add column deletion_requested_at timestamptz;
