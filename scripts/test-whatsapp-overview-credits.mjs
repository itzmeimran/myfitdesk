// Run: node --import ./scripts/test-server-hooks.mjs scripts/test-whatsapp-overview-credits.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
const { hasWhatsAppCredits, whatsappCreditReminder, claimWhatsAppCreditReminder } = await import("@/features/whatsapp/overview-credits");
const { creditUsage } = await import("@/features/whatsapp/credit-usage");
const { getWhatsAppCreditSummary } = await import("@/features/whatsapp/credits");
const { buildOverviewAlerts, EMPTY_ALERT_DATA } = await import("@/features/dashboard/alerts");

const granted = { balance: 135, purchasedTotal: 0, usedTotal: 365 };
assert.equal(hasWhatsAppCredits(granted), true);
assert.deepEqual(creditUsage(135, 0, 365), {
  remaining: 135, total: 500, usedPercent: 73, blackPercent: 73, rustPercent: 0, tone: "watch",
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

// Persist across visits, branch switches and decreasing low balances. A
// separate empty stage is allowed once; only a new grant/purchase re-arms it.
const saved = new Map();
const storage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
};
const funded = { balance: 50, purchasedTotal: 500, usedTotal: 450 };
const low = whatsappCreditReminder(funded, "owner");
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", low), true);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", low), false);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", whatsappCreditReminder({ ...funded, balance: 5, usedTotal: 495 }, "owner")), false);
const empty = whatsappCreditReminder({ ...funded, balance: 0, usedTotal: 500 }, "owner");
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", empty), true);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", empty), false);
// A different tab or mounted component reads the same persistent records.
const revisitedStorage = { ...storage };
assert.equal(claimWhatsAppCreditReminder(revisitedStorage, "gym-a:owner-a", empty), false);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-b", empty), true);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-b:owner-a", empty), true);
const afterRefill = { balance: 50, purchasedTotal: 1000, usedTotal: 950 };
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", whatsappCreditReminder(afterRefill, "owner")), true);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", whatsappCreditReminder({ ...afterRefill, balance: 0, usedTotal: 1000 }, "owner")), true);
assert.equal(claimWhatsAppCreditReminder(storage, "gym-a:owner-a", whatsappCreditReminder({ ...afterRefill, balance: 0, usedTotal: 1000 }, "owner")), false);

// The neutral balance card keeps the number accessible without another
// permanent recharge prompt or a setup warning for an empty account.
const React = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
// Render the card outside Next's router runtime with a plain anchor shim.
const linkHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/link") return { url: "stub:credit-card-link", shortCircuit: true };
    return nextResolve(specifier, context.parentURL === "stub:credit-card-link" ? { ...context, parentURL: import.meta.url } : context);
  },
  load(url, context, nextLoad) {
    if (url === "stub:credit-card-link") return {
      format: "module", shortCircuit: true,
      source: 'import { createElement } from "react"; export default function Link(props) { return createElement("a", props); }',
    };
    return nextLoad(url, context);
  },
});
const { WhatsAppCreditsCard } = await import("@/features/whatsapp/components/WhatsAppCreditsCard");
linkHook.deregister();
for (const mode of ["none", "managed"]) {
  const html = renderToStaticMarkup(React.createElement(WhatsAppCreditsCard, {
    balance: 0, creditsPerMessage: 1, sentThisMonth: 0, monthLabel: "December 2026", mode, href: "/dashboard/whatsapp",
  }));
  assert.match(html, /Available now/);
  assert.doesNotMatch(html, /Add credits|Fix this|Sending isn’t set up|bg-accent\/8/);
}

const monthlyCard = renderToStaticMarkup(React.createElement(WhatsAppCreditsCard, {
  balance: 5939, creditsPerMessage: 1, sentThisMonth: 61, monthLabel: "December 2026",
  mode: "managed", href: "/dashboard/whatsapp",
}));
for (const expected of ["December 2026", "Sent this month", ">61<", "5,939", "View message breakdown"]) {
  assert.ok(monthlyCard.includes(expected), expected);
}

const db = createFakeSupabase({ whatsapp_credit_balances: [
  { organization_id: "gym-a", balance: 135, purchased_total: 0, used_total: 365 },
  { organization_id: "gym-b", balance: 900, purchased_total: 1000, used_total: 100 },
] });
assert.deepEqual(await getWhatsAppCreditSummary(db, "gym-a"), granted);
assert.deepEqual(await getWhatsAppCreditSummary(db, "gym-missing"), { balance: 0, purchasedTotal: 0, usedTotal: 0 });
console.log("WhatsApp overview credits: adoption, all roles, brief reminders once per refill across visits, neutral empty cards and org-scoped query passed.");
