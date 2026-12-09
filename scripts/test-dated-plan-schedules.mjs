import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = "11111111-1111-4111-8111-111111111111";
const migration = name => readFileSync(new URL("../supabase/migrations/" + name, import.meta.url), "utf8");
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema app;
    create function app.set_updated_at() returns trigger language plpgsql as $$begin return new; end$$;
    create function app.is_owner(uuid) returns boolean language sql as $$select true$$;
    create function app.current_user_org_ids() returns uuid[] language sql as $$select '{}'::uuid[]$$;
    create table plan_groups(id uuid primary key, organization_id uuid, name text, unique(id, organization_id));
    create table members(id uuid, organization_id uuid, branch_id uuid, deleted_at timestamptz);
    create table branches(id uuid, organization_id uuid, timezone text);
    create table member_subscriptions(id uuid, organization_id uuid, member_id uuid, group_id uuid, status text,
      deleted_at timestamptz, start_date date, end_date date);
    insert into plan_groups values ('${id}', '${id}', 'Judo');
    insert into members values ('${id}', '${id}', '${id}', null);
    insert into branches values ('${id}', '${id}', 'Asia/Kolkata');
    insert into member_subscriptions values ('${id}', '${id}', '${id}', '${id}', 'active', null, '2026-01-01', '2027-12-31');
  `);
  await db.exec(migration("0168_group_access_schedules.sql"));
  const base = { weekday: 2, start_time: "06:00", end_time: "08:00" };
  const save = (name, slots) => db.query(`select public.${name}($1, 'scheduled', 0, 0, $2)`, [id, JSON.stringify(slots)]);
  const legacy = "save_plan_group_access_schedule";
  const dated = "save_dated_plan_group_access_schedule";
  await save(legacy, [base]);
  await db.exec(migration("0219_dated_plan_access_windows.sql"));
  async function allowed(date) {
    const { rows } = await db.query("select allowed from app.member_access_decision_at($1, $2)", [id, date + "T06:30:00+05:30"]);
    return rows[0].allowed;
  }
  assert.equal(await allowed("2026-12-01"), true);
  await save(dated, [
    { ...base, start_date: "2026-12-08", end_date: "2026-12-15" },
    { ...base, start_date: "2026-12-29", end_date: "2026-12-29" },
  ]);
  for (const [date, expected] of Object.entries({ "2026-12-01": false, "2026-12-08": true,
    "2026-12-15": true, "2026-12-22": false, "2026-12-29": true, "2027-01-05": false })) {
    assert.equal(await allowed(date), expected, date);
  }
  await assert.rejects(save(legacy, [base]), /updated Plans editor/);
  await assert.rejects(save(dated, [{ ...base, start_date: "2026-12-15", end_date: "2026-12-14" }]));
  assert.equal(await allowed("2026-12-29"), true);
  console.log("Passed legacy weekly coverage, dated saves, inclusive access boundaries, one-off access and rollback.");
} finally {
  await db.close();
}
