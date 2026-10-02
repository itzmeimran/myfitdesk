import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
export const migrationSql = name => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url),'utf8');
export async function createAutoPayDb() {
  const db=new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema app;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.user_id',true),'')::uuid $$;
    create function app.current_user_org_ids() returns uuid[] language sql as $$ select array[nullif(current_setting('test.org_id',true),'')::uuid] $$;
    create function app.is_owner(uuid) returns boolean language sql as $$ select current_setting('test.role',true)='owner' $$;
    create function app.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;
    create table organizations(id uuid primary key default gen_random_uuid());
    create table owner_whatsapp_automation_settings(organization_id uuid primary key references organizations(id));
    create table audit_log(id bigserial primary key,organization_id uuid,actor_id uuid,action text,table_name text,record_id uuid,after jsonb);
    create table payment_provider_events(id uuid primary key default gen_random_uuid(),provider text,provider_event_id text,event_type text,payload jsonb,signature_verified boolean,organization_id uuid,processed_at timestamptz,processing_error text,received_at timestamptz default now(),unique(provider,provider_event_id));
  `);
  await db.exec(migrationSql('0028_platform_billing.sql'));
  await db.exec(migrationSql('0074_scheduled_subscription_package.sql'));
  await db.exec(`create table plans(id uuid primary key,status text,is_purchasable boolean);
    alter table platform_packages add plan_id uuid references plans(id),add is_purchasable boolean default true;
    create function plan_effective_price(p_package_id uuid) returns table(effective_price_minor bigint) language sql as $$ select price_minor from platform_packages where id=p_package_id $$;
    grant usage on schema app,auth to authenticated;
    grant usage on schema auth to service_role;
    grant select on organization_subscriptions,platform_packages,platform_payments to authenticated;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on function next_platform_invoice_number() to service_role;`);
  await db.exec(migrationSql('0095_platform_autopay.sql'));
  return db;
}
