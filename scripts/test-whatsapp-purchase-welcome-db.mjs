import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
await db.exec(`
  create role anon;
  create role authenticated;
  create schema app;
  create table public.whatsapp_integrations (
    organization_id uuid primary key,
    auto_notifications_enabled boolean not null default false
  );
  create table public.whatsapp_messages (
    id uuid primary key,
    organization_id uuid not null,
    member_id uuid,
    subscription_id uuid,
    direction text not null default 'outbound',
    template_key text,
    origin text not null default 'single',
    constraint whatsapp_messages_origin_check
      check (origin in ('single','bulk','cron_reminder','auto_receipt','auto_invoice','owner_notification','webhook_inbound'))
  );
  create table public.whatsapp_credit_transactions (
    id bigint generated always as identity primary key,
    organization_id uuid not null,
    message_id uuid,
    reason text not null
  );
  create function app.require_enabled_automation_for_whatsapp_debit()
  returns trigger language plpgsql as $$ begin return new; end $$;
`);

const migration = await readFile(
  new URL("../supabase/migrations/0158_whatsapp_purchase_confirmation_and_member_welcome.sql", import.meta.url),
  "utf8",
);
await db.exec(migration);
await db.exec(`
  create trigger whatsapp_credit_debit_require_automation
  before insert on public.whatsapp_credit_transactions
  for each row execute function app.require_enabled_automation_for_whatsapp_debit();
`);

const ORG = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";
const SUB = "00000000-0000-4000-8000-000000000003";
const MESSAGE = "00000000-0000-4000-8000-000000000004";
await db.query(
  `insert into public.whatsapp_messages
    (id, organization_id, member_id, subscription_id, template_key, origin)
   values ($1, $2, $3, $4, 'welcome_member', 'auto_welcome')`,
  [MESSAGE, ORG, MEMBER, SUB],
);

await assert.rejects(
  db.query(
    `insert into public.whatsapp_messages
      (id, organization_id, member_id, subscription_id, template_key, origin)
     values ('00000000-0000-4000-8000-000000000005', $1, $2, $3, 'welcome_member', 'auto_welcome')`,
    [ORG, MEMBER, SUB],
  ),
  /whatsapp_messages_auto_welcome_uq/,
);
await assert.rejects(
  db.query(
    `insert into public.whatsapp_messages
      (id, organization_id, member_id, subscription_id, template_key, origin)
     values ('00000000-0000-4000-8000-000000000006', $1, null, $2, 'welcome_member', 'auto_welcome')`,
    [ORG, SUB],
  ),
  /whatsapp_messages_auto_welcome_shape_check/,
);
await assert.rejects(
  db.query(
    `insert into public.whatsapp_credit_transactions (organization_id, message_id, reason)
     values ($1, $2, 'consumption')`,
    [ORG, MESSAGE],
  ),
  /WhatsApp automation is off/,
);
await db.query(
  `insert into public.whatsapp_integrations (organization_id, auto_notifications_enabled) values ($1, true)`,
  [ORG],
);
await db.query(
  `insert into public.whatsapp_credit_transactions (organization_id, message_id, reason)
   values ($1, $2, 'consumption')`,
  [ORG, MESSAGE],
);

console.log("Migration 0158: SQL applies, welcome shape/dedupe and server-side automation debit guard passed.");
await db.close();
