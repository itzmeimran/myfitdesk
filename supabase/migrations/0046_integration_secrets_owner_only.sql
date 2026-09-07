-- Audit finding M-14 (medium): every staff member can read the gym's
-- encrypted gateway and WhatsApp secrets.
--
-- Both integration tables are readable by owner-or-staff, because the app
-- needs staff to know whether an integration is *connected*. RLS is
-- row-level, not column-level, so "can read the row" means "can read
-- key_secret_encrypted, webhook_secret_encrypted and
-- access_token_encrypted too" — a plain `select=*` through PostgREST with
-- an ordinary staff token returns all three. The application code is
-- careful never to select them into a page (see queries.ts in both
-- features), but that is an application convention, and PostgREST is a
-- public API that does not have to follow it.
--
-- Encrypted is not the same as safe: the ciphertext is offline-attackable
-- and becomes plaintext the moment SECRET_ENCRYPTION_KEY leaks from
-- anywhere. A gym's Razorpay key secret can move that gym's money; the
-- webhook secret can forge "this payment succeeded".
--
-- Fixed by splitting the row rather than by convention. The secrets move
-- into side tables whose only policy is owner-only, so the display-safe
-- columns stay exactly as readable as they are today and the secrets stop
-- being reachable by staff or trainers at all. The service role bypasses
-- RLS, which is how the payments webhook still resolves a webhook secret
-- with no signed-in user.
--
-- ROLLOUT ORDER: deploy the code first, then apply this. The code reads the
-- side table and falls back to the old columns when the side table is
-- missing (isMissingTableError), so it is correct either side of this
-- migration; an older build that only knows the old columns would break
-- the moment they are dropped, which is why the drops come last here and
-- the deploy comes first.

-- ─────────────────────────────────────────────────────────────────────────
-- Payment gateway
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.payment_gateway_secrets (
  organization_id uuid primary key
    references public.payment_gateway_integrations(organization_id) on delete cascade,
  key_secret_encrypted text,
  webhook_secret_encrypted text,
  updated_at timestamptz not null default now()
);

alter table public.payment_gateway_secrets enable row level security;
alter table public.payment_gateway_secrets force row level security;

-- Owner-only, for every operation. Deliberately narrower than
-- payment_gateway_integrations_select (owner-or-staff): the only
-- staff-reachable action that ever needed these was sendPaymentLink, and
-- the UI has always gated that behind the same owner check that gates
-- confirming a payment — plus payments UPDATE has been owner-only since
-- 0025, so a staff-run link could never have saved itself anyway. The
-- action now returns an explicit owner-only message instead of failing
-- halfway.
drop policy if exists payment_gateway_secrets_owner on public.payment_gateway_secrets;
create policy payment_gateway_secrets_owner on public.payment_gateway_secrets for all to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));

drop trigger if exists set_updated_at on public.payment_gateway_secrets;
create trigger set_updated_at before update on public.payment_gateway_secrets
  for each row execute function app.set_updated_at();

insert into public.payment_gateway_secrets (organization_id, key_secret_encrypted, webhook_secret_encrypted)
select organization_id, key_secret_encrypted, webhook_secret_encrypted
from public.payment_gateway_integrations
where key_secret_encrypted is not null or webhook_secret_encrypted is not null
on conflict (organization_id) do update
  set key_secret_encrypted = excluded.key_secret_encrypted,
      webhook_secret_encrypted = excluded.webhook_secret_encrypted;

alter table public.payment_gateway_integrations
  drop column if exists key_secret_encrypted,
  drop column if exists webhook_secret_encrypted;

-- ─────────────────────────────────────────────────────────────────────────
-- WhatsApp
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.whatsapp_secrets (
  organization_id uuid primary key
    references public.whatsapp_integrations(organization_id) on delete cascade,
  access_token_encrypted text,
  updated_at timestamptz not null default now()
);

alter table public.whatsapp_secrets enable row level security;
alter table public.whatsapp_secrets force row level security;

-- Owner-only for the same reason. Nothing sends a WhatsApp message today
-- (there is still no scheduled trigger — see CLAUDE.md "Not built yet"),
-- and in production the recommended credential is the ISV-level
-- WHATSAPP_SYSTEM_USER_TOKEN from the environment rather than a per-gym
-- stored token, so this narrows an access path that is currently used by
-- connect / disconnect / test only — all three already owner-only.
-- A future staff-triggered send must resolve its token through a
-- service-client path (as the reminders cron does), not the caller's.
drop policy if exists whatsapp_secrets_owner on public.whatsapp_secrets;
create policy whatsapp_secrets_owner on public.whatsapp_secrets for all to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));

drop trigger if exists set_updated_at on public.whatsapp_secrets;
create trigger set_updated_at before update on public.whatsapp_secrets
  for each row execute function app.set_updated_at();

insert into public.whatsapp_secrets (organization_id, access_token_encrypted)
select organization_id, access_token_encrypted
from public.whatsapp_integrations
where access_token_encrypted is not null
on conflict (organization_id) do update
  set access_token_encrypted = excluded.access_token_encrypted;

alter table public.whatsapp_integrations
  drop column if exists access_token_encrypted;
