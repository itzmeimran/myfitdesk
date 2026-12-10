import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "https://test.invalid",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test",
  SUPABASE_SECRET_KEY: "test",
  WHATSAPP_MANAGED_WABA_ID: "waba-test",
  WHATSAPP_MANAGED_PHONE_NUMBER_ID: "phone-test",
  WHATSAPP_MANAGED_ACCESS_TOKEN: "token-test",
});

const { enqueueFirstMembershipWelcome } = await import("../src/features/whatsapp/member-welcome.ts");
const { resolveTemplatePayload } = await import("../src/features/whatsapp/messaging-service.ts");

const ORG = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";
const FIRST = "00000000-0000-4000-8000-000000000003";

function seed(overrides = {}) {
  return createFakeSupabase({
    whatsapp_integrations: [{
      organization_id: ORG,
      status: "disconnected",
      auto_notifications_enabled: overrides.autoNotifications ?? true,
      expiry_reminder_enabled: true,
      expiry_reminder_days: 3,
      receipt_enabled: true,
      welcome_enabled: overrides.welcomeEnabled ?? true,
    }],
    whatsapp_credit_balances: [{ organization_id: ORG, balance: 20, purchased_total: 20, used_total: 0 }],
    whatsapp_credit_rates: [{ category: "utility", credits_cost: 5 }],
    member_subscriptions: [{
      id: FIRST,
      organization_id: ORG,
      member_id: MEMBER,
      plan_name_snapshot: "Gold Monthly",
      end_date: "2026-11-30",
      created_at: "2026-10-31T05:00:00.000Z",
    }],
    members: [{
      id: MEMBER,
      organization_id: ORG,
      first_name: "Priya",
      last_name: "Shah",
      member_code: "MFD-1042",
      phone_e164: "+919876543210",
      joined_on: overrides.joinedOn === undefined ? "2026-10-31" : overrides.joinedOn,
      status: "active",
      deleted_at: null,
      whatsapp_opt_out: false,
    }],
    whatsapp_messages: [],
  });
}

const client = seed();
assert.deepEqual(
  await enqueueFirstMembershipWelcome(client, {
    organizationId: ORG,
    gymName: "Iron Yard",
    memberId: MEMBER,
    subscriptionId: FIRST,
  }),
  { outcome: "queued" },
);
const row = client.db.tables.whatsapp_messages[0];
assert.equal(row.origin, "auto_welcome");
assert.equal(row.template_name, "gym_member_welcome");
assert.equal(row.subscription_id, FIRST);
assert.deepEqual(row.payload.namedVariables, {
  member_name: "Priya Shah",
  gym_name: "Iron Yard",
  member_id: "MFD-1042",
  plan_name: "Gold Monthly",
  date_of_joining: "31 Oct 2026",
  expiry_date: "30 Nov 2026",
});
for (const sender of [
  { mode: "managed", phoneNumberId: "phone-test", accessToken: "token-test", wabaId: "waba-test" },
  { mode: "own_waba", phoneNumberId: "gym-phone", accessToken: "gym-token", wabaId: "gym-waba" },
]) {
  const resolved = resolveTemplatePayload("welcome_member", sender, {
    variables: [],
    namedVariables: row.payload.namedVariables,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.metaTemplateName, "gym_member_welcome");
  assert.equal(resolved.parameterFormat, "named");
  assert.deepEqual(resolved.namedValues, row.payload.namedVariables);
}
assert.deepEqual(
  await enqueueFirstMembershipWelcome(client, {
    organizationId: ORG,
    gymName: "Iron Yard",
    memberId: MEMBER,
    subscriptionId: FIRST,
  }),
  { outcome: "duplicate" },
);
assert.equal(client.db.tables.whatsapp_messages.length, 1);

const renewalId = "00000000-0000-4000-8000-000000000004";
client.db.tables.member_subscriptions.push({
  id: renewalId,
  organization_id: ORG,
  member_id: MEMBER,
  plan_name_snapshot: "Gold Monthly",
  end_date: "2026-12-31",
  created_at: "2026-11-30T05:00:00.000Z",
});
assert.deepEqual(
  await enqueueFirstMembershipWelcome(client, {
    organizationId: ORG,
    gymName: "Iron Yard",
    memberId: MEMBER,
    subscriptionId: renewalId,
  }),
  { outcome: "skipped", reason: "not_first_membership" },
);

const disabled = seed({ autoNotifications: false });
assert.deepEqual(
  await enqueueFirstMembershipWelcome(disabled, {
    organizationId: ORG,
    gymName: "Iron Yard",
    memberId: MEMBER,
    subscriptionId: FIRST,
  }),
  { outcome: "skipped", reason: "disabled" },
);

const welcomeOff = seed({ welcomeEnabled: false });
assert.deepEqual(await enqueueFirstMembershipWelcome(welcomeOff, {
  organizationId: ORG, gymName: "Iron Yard", memberId: MEMBER, subscriptionId: FIRST,
}), { outcome: "skipped", reason: "disabled" });
assert.equal(welcomeOff.db.tables.whatsapp_messages.length, 0);

const missing = seed({ joinedOn: null });
assert.deepEqual(
  await enqueueFirstMembershipWelcome(missing, {
    organizationId: ORG,
    gymName: "Iron Yard",
    memberId: MEMBER,
    subscriptionId: FIRST,
  }),
  { outcome: "skipped", reason: "missing_values" },
);

console.log("Member welcome: first-membership trigger, exact named values, clear dates, automation gate and one-time dedupe passed.");
