-- Automatic WhatsApp delivery of a product-sale invoice (the PDF) through the
-- `inventory_purchase_receipt` template.
--
-- Reuses the one durable queue every automatic WhatsApp send already goes
-- through (`whatsapp_messages`), so the invoice gets the same credit check,
-- retry/backoff, stale-lock recovery and delivery tracking as a payment
-- receipt, instead of a second sender that could drift from it.
--
--   1. `whatsapp_messages.invoice_id` — which invoice a row is about, with the
--      same composite tenancy FK as `payment_id`.
--   2. origin `auto_invoice` — joins the allowed origins.
--   3. One automatic message per invoice, enforced by a unique index — the
--      same guarantee the receipt has per payment — so a retried request or a
--      double submit can never send a customer the same invoice twice. A
--      `skipped` row (never attempted, never charged) frees the key, so buying
--      credits later can legitimately send it.
--   4. `whatsapp_integrations.invoice_enabled` — its own sub-switch beneath the
--      master Auto Notifications switch, like `receipt_enabled`. Defaults to
--      true: the master switch already gates it, and an invoice only sends when
--      the sale recorded a phone number to send it to.

begin;

alter table public.whatsapp_messages add column if not exists invoice_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'whatsapp_messages_invoice_fk') then
    alter table public.whatsapp_messages
      add constraint whatsapp_messages_invoice_fk
      foreign key (invoice_id, organization_id)
      references public.inventory_invoices (id, organization_id) on delete restrict;
  end if;
end;
$$;

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
  check (origin in (
    'single', 'bulk', 'cron_reminder', 'auto_receipt', 'auto_invoice',
    'owner_notification', 'webhook_inbound'
  ));

create unique index if not exists whatsapp_messages_auto_invoice_uq
  on public.whatsapp_messages (organization_id, invoice_id)
  where origin = 'auto_invoice'
    and invoice_id is not null
    and status <> 'skipped';

alter table public.whatsapp_integrations
  add column if not exists invoice_enabled boolean not null default true;

comment on column public.whatsapp_integrations.invoice_enabled is
  'Sub-switch of auto_notifications_enabled: whether a recorded product sale automatically sends the customer its invoice as a WhatsApp PDF.';

commit;
