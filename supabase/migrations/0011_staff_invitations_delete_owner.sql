-- staff_invitations has select/insert/update policies (0002) but no delete
-- policy at all. RLS is force-enabled on this table, so the "don't leave a
-- tracking row behind for an invite email that never went out" delete in
-- dashboard/staff/actions.ts has been silently matching zero rows the whole
-- time — no error (RLS just filters it out), the row just never goes away.
-- Matches the owner-scoped USING clause every other owner-only policy on
-- this table already uses.

create policy staff_invitations_delete_owner on staff_invitations for delete to authenticated
  using (app.is_owner(organization_id));
