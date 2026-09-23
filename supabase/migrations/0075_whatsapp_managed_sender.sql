-- ===========================================================================
-- 0075 — MyFitDesk-managed WhatsApp sending: consent, and audit columns for
--        which sender/template a message actually used.
--
-- Adds the MyFitDesk-managed WhatsApp Cloud API sending path (gym owners who
-- have not connected their own WhatsApp Business Account via Embedded Signup
-- can still send through MyFitDesk's own number, consuming the same credits
-- as everything else in features/whatsapp/). Deliberately NOT a new table or
-- a new "sender_mode" column on whatsapp_integrations — which sender a
-- message uses is resolved at send time from whether the org has a connected
-- integration (own_waba) or not (falls back to the managed sender, when one
-- is configured on this deployment via env — see
-- src/features/whatsapp/server/sender-resolution.ts). That is pure logic,
-- not state, so it needs no column of its own.
--
-- What genuinely needs a column:
--   1. Consent. This app had NO per-member WhatsApp opt-out anywhere before
--      this — every automated path already implicitly treated "has a phone
--      number on file" as sendable. `whatsapp_opt_out` defaults to false so
--      existing behavior for every existing member is byte-identical; an
--      owner can now explicitly opt a member out from Edit Member, and every
--      WhatsApp send path (single, bulk, the automated expiry ladder,
--      automatic receipts) checks it before sending.
--   2. Audit. `whatsapp_messages.sender_mode` records which sender actually
--      handled a message ('own_waba' | 'managed') — the admin dashboard
--      couldn't otherwise tell "sent from the gym's own number" apart from
--      "sent from MyFitDesk's shared number" after the fact.
--      `whatsapp_messages.template_key` records this app's own internal
--      template key (e.g. 'membership_expiry') separately from
--      `template_name` (the literal Meta template name actually sent, which
--      now differs by sender mode — a gym's own WABA and MyFitDesk's managed
--      WABA can have templates with the same internal purpose but different
--      real Meta names). This is what lets a queued/retried reminder
--      re-resolve the correct Meta template at dispatch time even if the
--      org's sender mode changed between enqueue and dispatch (e.g. the gym
--      connected their own number in between).
-- ===========================================================================

alter table public.members
  add column if not exists whatsapp_opt_out boolean not null default false;

comment on column public.members.whatsapp_opt_out is
  'true = this member must never receive a WhatsApp message from this app (single send, bulk reminders, the automated expiry ladder, automatic receipts). Defaults false so every existing member keeps being messaged exactly as before this column existed — this is an explicit opt-out, not an opt-in gate. Set from Edit Member.';

alter table public.whatsapp_messages
  add column if not exists sender_mode text
  check (sender_mode is null or sender_mode in ('own_waba', 'managed'));

comment on column public.whatsapp_messages.sender_mode is
  'Which WhatsApp number actually sent this message: ''own_waba'' (the gym''s own connected WhatsApp Business number) or ''managed'' (MyFitDesk''s own shared number, used when the gym has not connected one). Null for a row written before this column existed, or for one that never reached a send attempt (e.g. blocked on a pending Meta template).';

alter table public.whatsapp_messages
  add column if not exists template_key text;

comment on column public.whatsapp_messages.template_key is
  'This app''s own internal template key (features/whatsapp/templates.ts, e.g. ''membership_expiry'') — distinct from template_name, which is the literal Meta template name actually sent and can differ by sender_mode (the gym''s own WABA and MyFitDesk''s managed WABA are approved for different real template names even for the same internal purpose). Lets a queued/retried message re-resolve the correct Meta template mapping at dispatch time if sender_mode changes between enqueue and dispatch. Null for a row written before this column existed.';
