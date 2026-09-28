-- Fixes a real defect: whatsapp_messages has never had an UPDATE policy for
-- `authenticated` (only select + insert, since migration 0006). Every queued
-- WhatsApp send is inserted as `status: 'processing'` and then updated to its
-- real outcome (`sent`/`failed`, sent_at, meta_message_id, credits_used,
-- sender_mode, ...) by `dispatchQueuedWhatsAppMessage` (src/features/
-- whatsapp/queue.ts) — a plain `.update()`, not a SECURITY DEFINER RPC.
--
-- That function is explicitly designed to take whichever Supabase client its
-- caller holds (see its own doc comment: "works identically whether the
-- caller holds a service-role client ... or an RLS-scoped one"). The
-- queue-drain cron always calls it with the service-role client, which
-- bypasses RLS, so that path was never affected. But the automatic payment
-- receipt is dispatched INLINE, synchronously, right after a payment is
-- recorded (features/payments/receipt-delivery.ts -> auto-notifications.ts
-- -> queue.ts), using the *signed-in owner/staff's own RLS-scoped client* —
-- and with force RLS on and no UPDATE policy at all, that update matched
-- zero rows and silently no-opped. The WhatsApp send to Meta itself still
-- succeeded (it doesn't touch Postgres), so the member really did receive
-- the receipt — but the row was stranded at 'processing' forever: never
-- counted in "This month" stats (sent/delivered/read/failed only), and,
-- since claim_whatsapp_queue_batch's stale-lock recovery (migration 0063)
-- reclaims ANY row stuck in 'processing' past its lock window regardless of
-- origin, eligible to be picked up and re-sent a second time by the next
-- queue-drain cron tick — a real duplicate-message risk, not just a display
-- bug.
--
-- Same predicate as the existing insert/select policies (organization
-- membership + owner-or-staff), so this grants nothing an owner/staff
-- session couldn't already do by inserting the row in the first place.
drop policy if exists whatsapp_messages_update on public.whatsapp_messages;
create policy whatsapp_messages_update on public.whatsapp_messages for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  )
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
