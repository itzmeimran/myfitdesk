import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const a = "00000000-0000-0000-0000-000000000001";
const b = "00000000-0000-0000-0000-000000000002";
const run = sql => db.exec(sql);
const revision = async branch => {
  const result = await db.query("select members,expiry from dashboard_list_revisions where branch_id=$1", [branch]);
  return result.rows.map(row => [Number(row.members), Number(row.expiry)]);
};
try {
  await run(`
    create role authenticated; create role anon; create role service_role; create schema app;
    create publication supabase_realtime;
    create table branches(id uuid primary key);
    create table members(id int primary key, organization_id uuid, branch_id uuid, first_name text, last_name text,
      phone_e164 text, email text, joined_on date, created_at timestamptz, avatar_path text, avatar_url text,
      status text, deleted_at timestamptz, member_code text, updated_at timestamptz);
    create table member_subscriptions(id int primary key, branch_id uuid, organization_id uuid, member_id int,
      group_id uuid, status text, start_date date, end_date date, deleted_at timestamptz, plan_name_snapshot text);
    create table payments(id int, organization_id uuid, branch_id uuid, member_id int, status text,
      paid_at timestamptz, amount_minor int);
    create table expiry_watch_contacts(organization_id uuid, branch_id uuid, subscription_id int, contact_date date);
    create table expiry_reminders(id int, organization_id uuid, branch_id uuid, subscription_id int,
      scheduled_date date, status text, case_status text);
    create table whatsapp_messages(id int, organization_id uuid, subscription_id int, template_key text,
      status text, created_at timestamptz);
    insert into branches values ('${a}'), ('${b}');
  `);
  await run(await readFile(new URL("../supabase/migrations/0218_dashboard_list_revisions.sql", import.meta.url), "utf8"));
  await run(`insert into members(id, branch_id) values (1,'${a}'),(2,'${a}')`);
  assert.deepEqual(await revision(a), [[1, 1]]);
  await run("update members set updated_at=now()");
  assert.deepEqual(await revision(a), [[1, 1]]);
  await run(`update members set branch_id='${b}' where id=1`);
  assert.deepEqual(await revision(a), [[2, 2]]);
  assert.deepEqual(await revision(b), [[1, 1]]);
  await run(`insert into payments(branch_id) values ('${a}'); update payments set amount_minor=100;`);
  assert.deepEqual(await revision(a), [[4, 2]]);
  await run(`insert into member_subscriptions(id, branch_id) values (1,'${a}');
    insert into whatsapp_messages(id,subscription_id,template_key) values (1,1,'other');
    update whatsapp_messages set status='sent';`);
  assert.deepEqual(await revision(a), [[5, 3]]);
  await run("update whatsapp_messages set template_key='membership_expiry'; delete from whatsapp_messages;");
  assert.deepEqual(await revision(a), [[5, 5]]);
  await run(`insert into expiry_watch_contacts(branch_id) values ('${a}'); update expiry_watch_contacts set contact_date=current_date;
    insert into expiry_reminders(branch_id) values ('${a}'); update expiry_reminders set status='sent';`);
  assert.deepEqual(await revision(a), [[5, 9]]);
  await run("begin; delete from members; rollback;");
  assert.deepEqual(await revision(a), [[5, 9]]);
  assert.deepEqual(await revision(b), [[1, 1]]);
  await run(`grant select on branches to authenticated; alter table branches enable row level security;
    create policy only_visible on branches for select to authenticated using (id='${a}'); set role authenticated;`);
  assert.deepEqual(await revision(b), []);
  assert.deepEqual(await revision(a), [[5, 9]]);
  await assert.rejects(run("update dashboard_list_revisions set members=0"), /permission denied/);
  console.log("Dashboard list revision trigger, isolation and rollback checks passed.");
} finally {
  await db.close();
}
