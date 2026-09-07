-- The "reason for price change" field is a UX nicety, not a required audit
-- trail — the app-level requirement it backed (sellMembershipCore) has been
-- relaxed to make the field optional, so this constraint must be relaxed to
-- match. Without this, a price override submitted with no reason would
-- still fail at the database with a 23514 check-constraint violation even
-- though the app itself no longer asks for one.
alter table member_subscriptions drop constraint price_override_needs_reason;
