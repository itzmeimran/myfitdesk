// Run: node --import ./scripts/test-server-hooks.mjs scripts/test-whatsapp-overview-credits.mjs
import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
const { hasWhatsAppCredits, whatsappCreditReminder } = await import("@/features/whatsapp/overview-credits");
const { creditUsage } = await import("@/features/whatsapp/credit-usage");
const { getWhatsAppCreditSummary } = await import("@/features/whatsapp/credits");
const { buildOverviewAlerts, EMPTY_ALERT_DATA } = await import("@/features/dashboard/alerts");

const granted = { balance: 135, purchasedTotal: 0, usedTotal: 365 };
assert.equal(hasWhatsAppCredits(granted), true);
assert.deepEqual(creditUsage(135, 0, 365), {
  remaining: 135, total: 500, usedPercent: 73, blackPercent: 73, rustPercent: 0,
});
assert.equal(hasWhatsAppCredits({ balance: 500, purchasedTotal: 0, usedTotal: 0 }), true);
assert.equal(hasWhatsAppCredits({ balance: 0, purchasedTotal: 0, usedTotal: 500 }), true);
assert.equal(hasWhatsAppCredits({ balance: 0, purchasedTotal: 0, usedTotal: 0 }), false);
assert.equal(creditUsage(500, 500, 0).usedPercent, 0);
assert.equal(creditUsage(20, 0, 480).usedPercent, 96);

for (const role of ["owner", "staff", "trainer"]) {
  assert.equal(whatsappCreditReminder(granted, role), null);
  assert.equal(whatsappCreditReminder({ ...granted, balance: 51 }, role), null);
  assert.equal(whatsappCreditReminder({ balance: 0, purchasedTotal: 0, usedTotal: 0 }, role), null);
  for (const balance of [50, 49, 1, 0]) {
    const reminder = whatsappCreditReminder({ ...granted, balance }, role);
    assert.ok(reminder, `${role} should see reminder at ${balance}`);
    assert.equal(reminder.level, balance === 0 ? "empty" : "low");
    assert.equal(reminder.action?.href, role === "owner" ? "/dashboard/whatsapp#buy-credits" : undefined);
    assert.match(reminder.message, role === "owner" ? /Recharge/ : /ask the owner/);
  }
}

const alerts = buildOverviewAlerts({
  ...EMPTY_ALERT_DATA, whatsappCredits: 135, whatsappUsedTotal: 365,
}, { role: "owner", branchSuffix: "?branch=b", pendingPaymentsCount: 0 });
assert.equal(alerts[0].id, "whatsapp-credits-stranded");
assert.match(alerts[0].detail, /135 credits remaining/);
assert.doesNotMatch(alerts[0].detail, /purchased/);

const db = createFakeSupabase({ whatsapp_credit_balances: [
  { organization_id: "gym-a", balance: 135, purchased_total: 0, used_total: 365 },
  { organization_id: "gym-b", balance: 900, purchased_total: 1000, used_total: 100 },
] });
assert.deepEqual(await getWhatsAppCreditSummary(db, "gym-a"), granted);
assert.deepEqual(await getWhatsAppCreditSummary(db, "gym-missing"), { balance: 0, purchasedTotal: 0, usedTotal: 0 });
console.log("WhatsApp overview credits: grants, usage, inclusive 50-credit threshold, all roles and org-scoped query passed.");
