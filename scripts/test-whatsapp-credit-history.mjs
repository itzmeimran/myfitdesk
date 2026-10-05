import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolveHistoryPeriod } from "@/features/whatsapp/history-period";
import { getCreditUsageSummary, listCreditTransactionPage } from "@/features/whatsapp/credit-history";
import { resolveWhatsAppHistoryPageSize } from "@/features/preferences/whatsapp-page-size";
import { getUserPreferences } from "@/features/preferences/queries";
import { readFileSync } from "node:fs";

const IST = "Asia/Kolkata";
const { PostgrestClient } = createRequire(import.meta.url)("@supabase/postgrest-js");
const now = new Date("2026-10-05T06:00:00Z");
const lastMonth = resolveHistoryPeriod({ record: "credits", period: "last_month" }, IST, now);
assert.equal(lastMonth.from, "2026-09-01");
assert.equal(lastMonth.to, "2026-09-30");
assert.equal(lastMonth.fromInstant, "2026-08-31T18:30:00.000Z");
assert.equal(lastMonth.toInstant, "2026-09-30T18:30:00.000Z");
const jan = resolveHistoryPeriod({ period: "last_month" }, IST, new Date("2026-01-01T00:00:00Z"));
assert.equal(jan.from, "2025-12-01");
assert.equal(jan.to, "2025-12-31");
assert.equal(resolveHistoryPeriod({ period: "last_month" }, IST, new Date("2024-03-01T00:00:00Z")).to, "2024-02-29");
assert.equal(resolveHistoryPeriod({ period: "this_month" }, IST, new Date("2026-09-30T19:00:00Z")).from, "2026-10-01");
assert.equal(resolveHistoryPeriod({ date: "2026-02-31" }, IST, now).date, "2026-10-05");
assert.equal(resolveHistoryPeriod({ date: "9999-99-99" }, IST, now).date, "2026-10-05");
assert.equal(resolveHistoryPeriod({ date: "2026-10-06" }, IST, now).date, "2026-10-05");
assert.equal(resolveHistoryPeriod({ date: "2026-09-12" }, IST, now).from, "2026-09-12");
assert.equal(resolveHistoryPeriod({ record: "credits" }, IST, now).period, "this_month");
assert.equal(resolveHistoryPeriod({}, IST, now).period, "today");
const reversed = resolveHistoryPeriod({ period: "custom", from: "2026-09-20", to: "2026-09-01" }, IST, now);
assert.equal(reversed.from, "2026-09-01");
assert.equal(reversed.to, "2026-09-20");

// Exercise the real Supabase query builder against a local PostgREST fixture.
// Simulate a row cap smaller than the requested batch to catch truncated totals.
let calls = 0;
const transactions = [];
function row(id, reason, delta, createdAt, organizationId = "gym-a") {
  return { id: String(id).padStart(8, "0"), reason, delta, created_at: createdAt,
    organization_id: organizationId, balance_after: 500, refunded_transaction_id: null,
    whatsapp_credit_purchases: reason === "purchase" ? { amount_minor: 39900, currency: "INR" } : null };
}
for (let i = 0; i < 1205; i++) transactions.push(row(i, "consumption", -5, "2026-09-15T08:00:00Z"));
transactions.push(row(2000, "refund", 10, "2026-09-16T08:00:00Z"));
transactions.at(-1).refunded_transaction_id = String(1).padStart(8, "0");
transactions.push(row(2001, "consumption", -12, lastMonth.fromInstant));
transactions.push(row(2002, "consumption", -99, lastMonth.toInstant)); // exclusive end
transactions.push(row(2003, "consumption", -99, "2026-08-31T18:29:59Z"));
transactions.push(row(2004, "consumption", -999, "2026-09-15T08:00:00Z", "gym-b"));
transactions.push(row(2005, "adjustment", 100, "2026-09-15T08:00:00Z"));
for (let i = 0; i < 7; i++) transactions.push(row(3000 + i, "purchase", 1000, "2026-09-01T08:00:00Z"));
transactions.push(row(4000, "refund", 5, "2026-10-01T08:00:00Z"));
transactions.at(-1).refunded_transaction_id = String(2).padStart(8, "0");

const client = new PostgrestClient("https://fixture.supabase.co/rest/v1", {
  fetch: async (input) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.pathname, "/rest/v1/whatsapp_credit_transactions");
    assert.equal(url.searchParams.get("organization_id"), "eq.gym-a");
    const reasonFilter = url.searchParams.get("reason");
    const reasons = !reasonFilter ? null : reasonFilter.startsWith("eq.") ? [reasonFilter.slice(3)] : reasonFilter.slice(4, -1).split(",").map((item) => item.replaceAll('"', ""));
    const timeFilters = url.searchParams.getAll("created_at");
    let rows = transactions.filter((r) => r.organization_id === "gym-a" && (!reasons || reasons.includes(r.reason)));
    for (const key of ["id", "refunded_transaction_id"]) {
      const filter = url.searchParams.get(key);
      if (filter) {
        const ids = filter.slice(4, -1).split(",").map((item) => item.replaceAll('"', ""));
        rows = rows.filter((r) => ids.includes(r[key]));
      }
    }
    for (const filter of timeFilters) {
      const bound = Date.parse(filter.slice(filter.indexOf(".") + 1));
      rows = rows.filter((r) => filter.startsWith("gte.") ? Date.parse(r.created_at) >= bound : Date.parse(r.created_at) < bound);
    }
    const descending = url.searchParams.get("order")?.includes("created_at.desc");
    rows.sort((a, b) => ((Date.parse(a.created_at) - Date.parse(b.created_at)) || a.id.localeCompare(b.id)) * (descending ? -1 : 1));
    const total = rows.length;
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 100);
    rows = rows.slice(offset, offset + limit);
    return new Response(JSON.stringify(rows), { status: 200, headers: {
      "content-type": "application/json", "content-range": `${offset}-${offset + rows.length - 1}/${total}`,
    } });
  },
});

const totals = await getCreditUsageSummary(client, "gym-a", lastMonth.fromInstant, lastMonth.toInstant);
assert.deepEqual(totals, { used: 6037, refunded: 10, netUsed: 6027 });
assert.ok(calls > 12, "totals must continue past the API row cap");
const purchases = await listCreditTransactionPage(client, "gym-a", { record: "purchases" }, 2, 5);
assert.equal(purchases.total, 7);
assert.equal(purchases.transactions.length, 2);
assert.equal(purchases.transactions[0].amountMinor, 39900);
assert.equal(purchases.transactions[0].currency, "INR");
assert.ok(purchases.transactions.every((r) => r.reason === "purchase"));
const page = await listCreditTransactionPage(client, "gym-a", { record: "credits", ...lastMonth }, 1, 25);
assert.equal(page.total, 1215);
assert.equal(page.transactions.length, 25);
assert.equal(page.transactions[0].reason, "refund");
assert.equal(page.transactions[0].originalDebitAt, "2026-09-15T08:00:00Z");
const older = await listCreditTransactionPage(client, "gym-a", { record: "credits", ...lastMonth }, 49, 25);
assert.equal(older.transactions.find((r) => r.id === String(2).padStart(8, "0")).refundedAt, "2026-10-01T08:00:00Z");
assert.equal(older.transactions.find((r) => r.id === String(1).padStart(8, "0")).refundedAt, "2026-09-16T08:00:00Z");
const clamped = await listCreditTransactionPage(client, "gym-a", { record: "purchases" }, 999, 5);
assert.equal(clamped.page, 2);
assert.equal(clamped.transactions.length, 2);
const empty = await getCreditUsageSummary(client, "gym-a", "2026-07-01T00:00:00Z", "2026-08-01T00:00:00Z");
assert.deepEqual(empty, { used: 0, refunded: 0, netUsed: 0 });
console.log("WhatsApp credit history: IST month boundaries, validation, org/period filters, pagination and complete usage/refund totals passed.");

assert.equal(resolveWhatsAppHistoryPageSize(undefined), 25);
assert.equal(resolveWhatsAppHistoryPageSize(137), 137);
assert.equal(resolveWhatsAppHistoryPageSize(0), 25);
assert.equal(resolveWhatsAppHistoryPageSize(501), 25);
assert.equal(resolveWhatsAppHistoryPageSize(12.5), 25);
const preferenceClient = (data) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) }) });
assert.equal((await getUserPreferences(preferenceClient({}), "owner-a")).whatsappHistoryPageSize, 25);
assert.equal((await getUserPreferences(preferenceClient({ whatsapp_history_page_size: 137 }), "owner-a")).whatsappHistoryPageSize, 137);
const { PGlite } = await import("@electric-sql/pglite");
const db = new PGlite();
try {
  await db.exec(`create role authenticated;
    create table user_preferences (user_id text primary key, members_page_size integer default 50);
    alter table user_preferences enable row level security;
    create policy own_preference on user_preferences to authenticated
      using (user_id = current_setting('test.active_user', true)) with check (user_id = current_setting('test.active_user', true));
    grant select, insert, update on user_preferences to authenticated;
    insert into user_preferences(user_id) values ('owner-a'), ('owner-b');`);
  await db.exec(readFileSync(new URL("../supabase/migrations/0105_whatsapp_history_page_size_preference.sql", import.meta.url), "utf8"));
  assert.equal((await db.query("select whatsapp_history_page_size from user_preferences limit 1")).rows[0].whatsapp_history_page_size, 25);
  await db.exec("set role authenticated; set test.active_user = 'owner-a';");
  await db.exec("update user_preferences set whatsapp_history_page_size = 137 where user_id = 'owner-a';");
  assert.equal((await db.query("select whatsapp_history_page_size from user_preferences")).rows[0].whatsapp_history_page_size, 137);
  assert.equal((await db.query("update user_preferences set whatsapp_history_page_size = 100 where user_id = 'owner-b' returning *")).rows.length, 0);
  await assert.rejects(db.exec("update user_preferences set whatsapp_history_page_size = 501"), /check constraint/);
  await assert.rejects(db.exec("update user_preferences set whatsapp_history_page_size = 0"), /check constraint/);
  assert.equal((await db.query("select members_page_size from user_preferences")).rows[0].members_page_size, 50);
  console.log("WhatsApp page-size preference: custom counts, persistence, migration defaults and per-user access passed.");
} finally { await db.close(); }
