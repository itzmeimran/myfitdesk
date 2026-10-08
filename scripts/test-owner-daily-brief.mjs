/** Exercise Supabase's real PostgREST query builder against SQL fixtures, including a
 * deliberately small PostgREST row cap. No live messages or database writes. */
import assert from "node:assert/strict";
const { PGlite } = await import("@electric-sql/pglite");
const { PostgrestClient } = await import("@supabase/postgrest-js");

const { buildDailyBrief } = await import("@/features/owner-notifications/daily-brief");
const db = new PGlite();
await db.exec(`
  create table payments (id text primary key, organization_id text, amount_minor bigint, currency text default 'INR', status text, paid_at timestamptz, refunded_at timestamptz);
  create table members (id text primary key, organization_id text, first_name text, last_name text, phone_e164 text, status text default 'active', created_at timestamptz, deleted_at timestamptz);
  create table member_subscriptions (id text primary key, organization_id text, member_id text, group_id text default 'gym', start_date date, end_date date, status text default 'active', plan_name_snapshot text default 'Gym', created_at timestamptz, deleted_at timestamptz);
  create table inventory_sales (id text primary key, organization_id text, currency text default 'INR', final_amount_minor bigint, sale_date date);
  create table inventory_returns (id text primary key, organization_id text, currency text default 'INR', refund_amount_minor bigint, return_date date);
  create table expenses (id text primary key, organization_id text, currency text default 'INR', total_amount_minor bigint, expense_date date);
  create table leads (id text primary key, organization_id text, created_at timestamptz, converted_at timestamptz, status text default 'new', follow_up_date date, follow_up_completed_at timestamptz);
  create table inventory_products (id text primary key, organization_id text, current_stock integer, low_stock_threshold integer, status text default 'active', deleted_at timestamptz);
`);

const tables = ["payments", "members", "member_subscriptions", "inventory_sales", "inventory_returns", "expenses", "leads", "inventory_products"];
let rowCap = 1000;
let failure = () => false;
let missingCount = false;
let truncate = false;
let changeCount = false;
let requests = [];

// This adapter evaluates the emitted filters in PostgreSQL rather than
// recreating comparison/null/timestamp semantics in JavaScript.
const client = new PostgrestClient("https://brief-test.supabase.co/rest/v1", {
  fetch: async (url, init) => {
    const parsed = new URL(url);
    const table = parsed.pathname.split("/").at(-1);
    assert.ok(tables.includes(table));
    const offset = Number(parsed.searchParams.get("offset") ?? 0);
    requests.push({ table, offset, query: parsed.searchParams.toString() });
    if (failure(table, offset)) return new Response(JSON.stringify({ message: "fixture query failure" }), { status: 500 });
    const values = [];
    const clauses = [];
    for (const [column, filter] of parsed.searchParams) {
      if (["select", "order", "offset", "limit"].includes(column)) continue;
      assert.match(column, /^[a-z_][a-z0-9_]*$/);
      const dot = filter.indexOf(".");
      let op = filter.slice(0, dot);
      let value = filter.slice(dot + 1);
      let negated = false;
      if (op === "not") {
        negated = true;
        op = value.slice(0, value.indexOf("."));
        value = value.slice(value.indexOf(".") + 1);
      }
      let condition;
      if (op === "is") {
        assert.equal(value, "null");
        condition = `${column} is null`;
      } else if (op === "in") {
        const items = value.slice(1, -1).split(",");
        condition = `${column} in (${items.map((item) => { values.push(item); return `$${values.length}`; }).join(",")})`;
      } else {
        const operator = { eq: "=", gte: ">=", lt: "<", lte: "<=", gt: ">", neq: "<>" }[op];
        assert.ok(operator, `Unsupported fixture filter ${op}`);
        values.push(value);
        condition = `${column} ${operator} $${values.length}`;
      }
      clauses.push(negated ? `not (${condition})` : condition);
    }
    const where = clauses.length ? `where ${clauses.join(" and ")}` : "";
    const { rows: counts } = await db.query(`select count(*)::integer as total from ${table} ${where}`, values);
    const total = counts[0].total + (changeCount && offset > 0 ? 1 : 0);
    const head = init.method === "HEAD";
    const columns = parsed.searchParams.get("select");
    assert.match(columns, /^[a-z0-9_,]+$/);
    const dateColumns = new Set(["start_date", "end_date", "sale_date", "return_date", "expense_date", "follow_up_date"]);
    const selected = columns.split(",").map((column) => dateColumns.has(column) ? `${column}::text as ${column}` : column).join(",");
    const limit = Math.min(Number(parsed.searchParams.get("limit") ?? rowCap), rowCap);
    const { rows } = head || (truncate && offset > 0) ? { rows: [] } : await db.query(
      `select ${selected} from ${table} ${where} order by id limit ${limit} offset ${offset}`, values,
    );
    const headers = { "content-type": "application/json" };
    if (!missingCount) headers["content-range"] = `${offset}-${Math.max(offset, offset + rows.length - 1)}/${total}`;
    return new Response(head ? null : JSON.stringify(rows, (_key, value) => typeof value === "bigint" ? Number(value) : value), { status: 200, headers });
  },
});

async function seed(data) {
  for (const table of tables) {
    await db.exec(`truncate ${table}`);
    for (const row of data[table] ?? []) {
      const full = { organization_id: "org-a", ...row };
      const columns = Object.keys(full);
      await db.query(`insert into ${table} (${columns.join(",")}) values (${columns.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(full));
    }
  }
  rowCap = 1000;
  failure = () => false;
  missingCount = truncate = changeCount = false;
  requests = [];
}

const input = { organizationId: "org-a", localDate: "2026-10-02", timeZone: "Asia/Kolkata" };
const atStart = "2026-09-30T18:30:00Z";
const atEnd = "2026-10-01T18:30:00Z";
const during = "2026-10-01T09:00:00Z";
const term = (id, member_id, extra = {}) => ({ id, member_id, start_date: "2026-09-01", end_date: "2026-10-02", created_at: "2026-09-01T00:00:00Z", ...extra });
const member = (id, extra = {}) => ({ id, first_name: id, created_at: "2026-09-01T00:00:00Z", ...extra });
const payment = (id, extra = {}) => ({ id, status: "succeeded", amount_minor: 10025, paid_at: during, ...extra });

async function test(name, work) {
  await work();
  console.log(`  ✓ ${name}`);
}

try {
  console.log("\nDaily brief SQL / calculation audit");
  await test("IST day is half-open; collected/refunded money matches reports and retains paise", async () => {
    await seed({
      payments: [payment("p1", { paid_at: atStart }), payment("p2", { paid_at: "2026-10-01T18:29:59.999Z", status: "refunded", refunded_at: "2026-10-02T09:00:00Z" }),
        payment("p3", { paid_at: "2026-09-20T09:00:00Z", status: "refunded", refunded_at: during, amount_minor: 5050 }),
        payment("legacy", { status: "refunded", amount_minor: 25 }),
        payment("before", { paid_at: "2026-09-30T18:29:59.999Z" }), payment("after", { paid_at: atEnd }),
        ...["pending_confirmation", "voided", "cancelled"].map((status) => payment(status, { status })),
        payment("other-gym", { organization_id: "org-b", amount_minor: 999999 })],
      members: [member("start", { created_at: atStart }), member("end", { created_at: atEnd }), member("deleted", { created_at: during, deleted_at: during })],
      inventory_sales: [{ id: "s1", final_amount_minor: 12345, sale_date: "2026-10-01" }, { id: "s2", final_amount_minor: 999, sale_date: "2026-10-02" }],
      expenses: [{ id: "e1", total_amount_minor: 5555, expense_date: "2026-10-01" }],
      leads: [{ id: "l1", created_at: atStart, converted_at: during }, { id: "l2", created_at: atEnd, converted_at: atEnd }],
    });
    const brief = await buildDailyBrief(client, input);
    assert.equal(brief.summaryDate, "2 Oct 2026");
    assert.match(brief.yesterdaySummary, /Collections: ₹200\.75/);
    assert.match(brief.yesterdaySummary, /Payments received: 3/);
    assert.match(brief.yesterdaySummary, /Refunds: ₹50\.75/);
    assert.match(brief.yesterdaySummary, /New members: 1/);
    assert.match(brief.yesterdaySummary, /Net product sales: ₹123\.45/);
    assert.match(brief.yesterdaySummary, /Expenses: ₹55\.55/);
    assert.match(brief.yesterdaySummary, /New leads: 1/);
    assert.match(brief.yesterdaySummary, /Leads converted: 1/);
  });

  await test("renewals include same-day history and future bookings, exclude new groups/cancellations/deletions", async () => {
    await seed({ members: [member("m1"), member("m2"), member("m3"), member("gone", { deleted_at: during })],
      member_subscriptions: [term("old", "m1", { end_date: "2026-09-30" }),
        term("renewal", "m1", { start_date: "2026-10-01", end_date: "2026-10-31", created_at: atStart }),
        term("next", "m1", { start_date: "2026-11-01", end_date: "2026-11-30", created_at: during }),
        term("other-group", "m1", { group_id: "zumba", created_at: during }),
        term("first-same-day", "m2", { end_date: "2026-10-31", created_at: atStart }),
        term("same-day-renewal", "m2", { start_date: "2026-11-01", end_date: "2026-11-30", created_at: during }),
        term("cancelled", "m1", { start_date: "2026-12-01", end_date: "2026-12-31", created_at: during, status: "cancelled" }),
        term("deleted", "m1", { created_at: during, deleted_at: during }),
        term("today", "m1", { created_at: atEnd }), term("first", "m3", { created_at: during }),
        term("gone-old", "gone"), term("gone-new", "gone", { start_date: "2026-11-01", created_at: during })],
    });
    assert.match((await buildDailyBrief(client, input)).yesterdaySummary, /Membership renewals: 3/);
  });

  await test("expiry actions use continuous same-group coverage and unique eligible members", async () => {
    const ids = ["two-plans", "renewed", "gap", "other-group", "frozen", "deleted", "inactive", "old-live", "old-frozen", "expired", "too-old", "future", "end-boundary"];
    await seed({ members: ids.map((id) => member(id, id === "deleted" ? { deleted_at: during } : id === "inactive" ? { status: "inactive" } : {})),
      member_subscriptions: [term("two-1", "two-plans"), term("two-2", "two-plans", { group_id: "zumba", plan_name_snapshot: "Zumba" }),
        term("renewed-1", "renewed"), term("renewed-2", "renewed", { start_date: "2026-10-03", end_date: "2026-11-03" }),
        term("gap-1", "gap"), term("gap-2", "gap", { start_date: "2026-10-05", end_date: "2026-11-05" }),
        term("group-1", "other-group"), term("group-2", "other-group", { group_id: "zumba", start_date: "2026-10-03", end_date: "2026-11-03" }),
        term("frozen", "frozen", { status: "frozen" }), term("deleted", "deleted"), term("inactive", "inactive"),
        term("old-live-1", "old-live", { end_date: "2026-10-01" }), term("old-live-2", "old-live", { group_id: "zumba", end_date: "2026-11-01" }),
        term("old-frozen", "old-frozen", { end_date: "2026-09-05", status: "frozen" }),
        term("expired-1", "expired", { end_date: "2026-10-01" }), term("expired-2", "expired", { group_id: "zumba", end_date: "2026-09-15", status: "expired" }),
        term("too-old", "too-old", { end_date: "2026-08-31" }),
        term("future-old", "future", { end_date: "2026-10-01" }), term("future-new", "future", { start_date: "2026-10-05", end_date: "2026-11-05" }),
        term("boundary", "end-boundary", { end_date: "2026-09-02", status: "expired" })],
    });
    const brief = await buildDailyBrief(client, input);
    assert.match(brief.todaySummary, /Members expiring today: 3/);
    assert.match(brief.todaySummary, /two-plans .*Gym, Zumba/);
    assert.match(brief.todaySummary, /gap —/);
    assert.match(brief.todaySummary, /other-group —/);
    assert.match(brief.todaySummary, /Members already expired: 2 \(last 30 days\)/);
    assert.doesNotMatch(brief.todaySummary, /renewed —|deleted —|inactive —|frozen —/);
  });

  await test("follow-ups and low-stock alerts honor nulls, completed/lost/converted status and thresholds", async () => {
    await seed({ leads: [
      { id: "due", follow_up_date: "2026-10-02" }, { id: "overdue", follow_up_date: "2026-10-01" },
      { id: "future", follow_up_date: "2026-10-03" }, { id: "none" },
      { id: "done", follow_up_date: "2026-10-01", follow_up_completed_at: during },
      ...["lost", "converted"].map((status) => ({ id: status, status, follow_up_date: "2026-10-01" }))],
      inventory_products: [
        { id: "low", current_stock: 1, low_stock_threshold: 2 }, { id: "equal", current_stock: 2, low_stock_threshold: 2 },
        { id: "okay", current_stock: 3, low_stock_threshold: 2 }, { id: "deleted", current_stock: 0, low_stock_threshold: 2, deleted_at: during },
        { id: "inactive", current_stock: 0, low_stock_threshold: 2, status: "inactive" }],
    });
    const brief = await buildDailyBrief(client, input);
    assert.match(brief.todaySummary, /Lead follow-ups due: 2/);
    assert.match(brief.todaySummary, /Low inventory alerts: 2/);
  });

  await test("totals and counts include more than 1,000 rows, even with a lower server cap", async () => {
    const count = 1007;
    const rows = Array.from({ length: count }, (_, i) => ({ id: `id-${String(i).padStart(4, "0")}` }));
    await seed({ payments: rows.map((r) => payment(r.id, { amount_minor: 100 })),
      members: rows.map((r) => member(r.id, { created_at: during })),
      member_subscriptions: rows.flatMap((r) => [term(r.id, r.id),
        term(`${r.id}-classes-old`, r.id, { group_id: "classes", start_date: "2026-08-01", end_date: "2026-08-31", created_at: "2026-08-01T00:00:00Z" }),
        term(`${r.id}-classes-renewal`, r.id, { group_id: "classes", end_date: "2026-10-01", created_at: during })]),
      inventory_sales: rows.map((r) => ({ ...r, sale_date: "2026-10-01", final_amount_minor: 100 })),
      inventory_returns: rows.map((r) => ({ ...r, return_date: "2026-10-01", refund_amount_minor: 1 })),
      expenses: rows.map((r) => ({ ...r, expense_date: "2026-10-01", total_amount_minor: 100 })),
      leads: rows.map((r) => ({ ...r, created_at: during, converted_at: during, follow_up_date: "2026-10-02", status: "follow_up" })),
      inventory_products: rows.map((r) => ({ ...r, current_stock: 0, low_stock_threshold: 0 })),
    });
    rowCap = 73;
    const brief = await buildDailyBrief(client, input);
    assert.match(brief.yesterdaySummary, /Collections: ₹1,007/);
    assert.match(brief.yesterdaySummary, /Payments received: 1007/);
    assert.match(brief.yesterdaySummary, /New members: 1007/);
    assert.match(brief.yesterdaySummary, /Membership renewals: 1007/);
    assert.match(brief.yesterdaySummary, /Net product sales: ₹996\.93/);
    assert.match(brief.yesterdaySummary, /Expenses: ₹1,007/);
    assert.match(brief.yesterdaySummary, /New leads: 1007/);
    assert.match(brief.yesterdaySummary, /Leads converted: 1007/);
    assert.match(brief.todaySummary, /Members expiring today: 1007/);
    assert.match(brief.todaySummary, /\+1002 more members/);
    assert.match(brief.todaySummary, /Lead follow-ups due: 1007/);
    assert.match(brief.todaySummary, /Low inventory alerts: 1007/);
    assert.ok(requests.some((r) => r.table === "payments" && r.offset === 949));
    for (const table of ["members", "member_subscriptions", "inventory_sales", "inventory_returns", "expenses", "inventory_products"])
      assert.ok(requests.some((r) => r.table === table && r.offset > 0), `${table} must paginate`);
  });

  await test("product refunds reduce net sales on their own return date", async () => {
    await seed({ inventory_sales: [{ id: "sale", final_amount_minor: 12000, sale_date: "2026-10-01" }], inventory_returns: [{ id: "refund", refund_amount_minor: 4000, return_date: "2026-10-01" }, { id: "other-date", refund_amount_minor: 2000, return_date: "2026-10-02" }, { id: "other-gym", organization_id: "org-b", refund_amount_minor: 9000, return_date: "2026-10-01" }] });
    assert.match((await buildDailyBrief(client, input)).yesterdaySummary, /Net product sales: ₹80/);
  });

  await test("missing counts, later-page failures, truncation and changing counts block the brief", async () => {
    const data = { payments: [payment("p1"), payment("p2")] };
    for (const kind of ["missing", "failure", "truncate", "changing"]) {
      await seed(data);
      rowCap = 1;
      missingCount = kind === "missing";
      failure = (table, offset) => kind === "failure" && table === "payments" && offset > 0;
      truncate = kind === "truncate";
      changeCount = kind === "changing";
      await assert.rejects(() => buildDailyBrief(client, input), /Couldn't build the daily gym brief/);
    }
  });

  await test("mixed currencies, unsafe amounts and invalid dates cannot produce plausible totals", async () => {
    for (const extra of [{ currency: "USD" }, { amount_minor: "9007199254740992" }, { amount_minor: -1 }]) {
      await seed({ payments: [payment("p1", extra)] });
      await assert.rejects(() => buildDailyBrief(client, input), /invalid amount or unsupported currency/);
    }
    for (const localDate of ["2026-02-30", "2026-99-01", "not-a-date"]) {
      await assert.rejects(() => buildDailyBrief(client, { ...input, localDate }), /invalid summary date/);
    }
  });
  console.log("\nAll daily brief SQL / calculation checks passed.\n");
} finally {
  await db.close();
}
