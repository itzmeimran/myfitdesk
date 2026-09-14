-- Overview's "Collected this month" card has had an eye toggle since it was
-- built, but its state lived in a `useState` inside the client component —
-- so hiding the amounts lasted exactly as long as the page did. Anyone who
-- hides takings from a screen at the front desk had to re-hide them after
-- every navigation and every reload, which makes the control worse than
-- useless: it looks like a setting and behaves like a keystroke.
--
-- This is a per-person choice, not gym configuration — two owners sharing a
-- gym can legitimately want opposite defaults, and a staff member's choice
-- must not change what an owner sees — so it belongs in `user_preferences`
-- (migration 0057) alongside the other four, not on `organizations`. See
-- that migration's own header for why this table is keyed on user_id alone.
--
-- Default false = amounts visible, which is exactly how the card behaves
-- today. No backfill is needed: the lazy-row convention means a user who has
-- never saved a preference has no row at all, and getUserPreferences()
-- resolves them to DEFAULT_USER_PREFERENCES.
alter table public.user_preferences
  add column if not exists hide_financial_amounts boolean not null default false;

comment on column public.user_preferences.hide_financial_amounts is
  'Whether this user has masked the money figures on Overview''s Collected card. '
  'Presentation only — it hides amounts this viewer is already authorised to see '
  '(the card is owner-only via canSeeFinancialReports, and payments_select in '
  'migration 0025 is what actually enforces that). Never treat it as an access '
  'control: a staff member cannot see these numbers whatever this column says.';
