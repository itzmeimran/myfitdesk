import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  SUPABASE_SECRET_KEY: "sb_secret_test",
  WHATSAPP_MANAGED_PHONE_NUMBER_ID: "test-phone",
  WHATSAPP_MANAGED_ACCESS_TOKEN: "test-token",
});
let role = "owner";
const db = createFakeSupabase({
  whatsapp_credit_balances: [{ organization_id: "gym", balance: 0, purchased_total: 0, used_total: 500 }],
  whatsapp_integrations: [{ organization_id: "gym", status: "disconnected", auto_notifications_enabled: false }],
});
const from = db.from.bind(db);
db.from = (table) => {
  const query = from(table);
  if (table === "whatsapp_integrations") {
    query.upsert = (patch) => query.update(patch).eq("organization_id", patch.organization_id);
  }
  return query;
};
globalThis.__whatsappCreditGuard = { db, context: () => ({ role, userId: "viewer", organization: { id: "gym" } }) };
// Run with test-server-hooks.mjs and whatsapp-test-hooks.mjs; neither client
// is permitted to make a network request in this focused action check.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/core/auth/get-session-context") return { url: "credit-test:session", shortCircuit: true };
    if (specifier === "@/core/db/server-client") return { url: "credit-test:db", shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "credit-test:session") return { format: "module", source: "export async function getSessionContext(){return globalThis.__whatsappCreditGuard.context()}", shortCircuit: true };
    if (url === "credit-test:db") return { format: "module", source: "export async function createClient(){return globalThis.__whatsappCreditGuard.db}", shortCircuit: true };
    return next(url, context);
  },
});
const { setWhatsAppAutomationPreference } = await import("@/features/whatsapp/actions");
for (const key of ["autoNotifications", "receipt", "expiryReminder", "expiredReminder"]) {
  const result = await setWhatsAppAutomationPreference({ key, value: true });
  assert.match(result.error, /Add WhatsApp credits/);
}
assert.equal(db.db.tables.whatsapp_integrations[0].auto_notifications_enabled, false);
assert.equal((await setWhatsAppAutomationPreference({ key: "autoNotifications", value: false })).error, null);
db.db.tables.whatsapp_credit_balances[0].balance = 100;
assert.equal((await setWhatsAppAutomationPreference({ key: "autoNotifications", value: true })).error, null);
assert.equal(db.db.tables.whatsapp_integrations[0].auto_notifications_enabled, true);
role = "staff";
assert.match((await setWhatsAppAutomationPreference({ key: "autoNotifications", value: true })).error, /Only the gym owner/);
delete globalThis.__whatsappCreditGuard;
console.log("WhatsApp automation action passed: zero-credit enable blocked, turning off allowed, granted credits allow explicit enable, owner-only access.");
