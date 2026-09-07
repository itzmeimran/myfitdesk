-- Audit finding M-10: four Settings controls do nothing.
--
-- Three of them were reminder controls that saved a value nothing ever
-- read: "Payment due reminders", "Weekly owner digest" and the default
-- reminder channel (the channel picker was already hidden from the form for
-- the same reason). The fourth, the WhatsApp/Razorpay connect cards, are
-- already hidden behind their own comment in dashboard/settings/page.tsx.
--
-- The weekly digest is the one of these that could be made real without
-- inventing a capability: the numbers all exist, the email pipeline exists,
-- and the reminders cron already runs daily. This column is what stops it
-- sending the same digest twice — the job runs every day and a digest goes
-- out once a week, so "did this gym already get this week's?" has to be
-- recorded somewhere.
--
-- A date rather than a timestamp on purpose: the comparison is against the
-- gym's own calendar date, so storing an instant would invite exactly the
-- UTC-vs-local mistake M-11 fixed in the same job.
--
-- "Payment due reminders" is NOT wired, here or anywhere: this schema has
-- no due date or instalment to trigger one from, so building it would mean
-- inventing the trigger point. It is hidden from the form instead, the same
-- treatment the channel picker already had, and the column is kept so
-- nothing is lost when a due-date concept does exist.

alter table public.notification_preferences
  add column if not exists digest_last_sent_on date;
