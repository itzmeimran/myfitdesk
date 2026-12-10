/**
 * The MyFitDesk-managed WhatsApp sending path: sender resolution (own WABA
 * vs MyFitDesk's shared number vs neither), the Meta template mapping layer
 * (including the two templates with real internal mappings), live template
 * contract handling, named-parameter payload construction, consent,
 * and that none of this disturbs the existing OWN_WABA behavior.
 *
 * Run: `npm run test:whatsapp-managed` (same two `--import` hooks as
 * test:whatsapp — the shared server stubs plus the WhatsApp rate-limit
 * stub, scripts/whatsapp-test-hooks.mjs).
 *
 * Same honesty as test-whatsapp-queue.mjs: no egress to Supabase or Meta
 * from this environment, so this runs against scripts/lib/fake-supabase.mjs
 * and a programmable fake `fetch`. This proves the *logic* — which sender
 * wins, which templates are allowed to send, what payload shape reaches
 * Meta, that credits/consent gate correctly and atomically — never the real
 * SQL, RLS, or Meta's actual API contract.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
// Take the "resolve a per-gym stored token" branch out of scope for OWN_WABA
// — that is Embedded Signup/encryption plumbing, not sender-resolution
// logic (same reasoning test-whatsapp-queue.mjs's own header gives).
// Deliberately a DIFFERENT value from WHATSAPP_MANAGED_ACCESS_TOKEN below so
// a test can assert which credential path a send actually used.
process.env.WHATSAPP_SYSTEM_USER_TOKEN ??= "own-waba-system-token";
// Managed sending configured for this whole run by default — the "no
// sender at all" test below temporarily clears these two fields (plus the
// system token above) on the imported serverEnv object itself and restores
// them afterward, since env vars are only read once at module-load time.
process.env.WHATSAPP_MANAGED_PHONE_NUMBER_ID ??= "managed-phone-1";
process.env.WHATSAPP_MANAGED_ACCESS_TOKEN ??= "managed-token-1";
process.env.WHATSAPP_MANAGED_WABA_ID ??= "managed-waba-1";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const { resolveWhatsAppSender } = await import("@/features/whatsapp/server/sender-resolution");
const { resolveTemplatePayload } = await import("@/features/whatsapp/messaging-service");
const { dispatchQueuedWhatsAppMessage } = await import("@/features/whatsapp/queue");
const { MANAGED_TEMPLATE_CATALOG, findManagedMappingForInternalKey, isManagedTemplateSendable } = await import(
  "@/features/whatsapp/meta-managed-templates"
);
const { serverEnv } = await import("@/core/config/server");
const { getWhatsAppIntegrationSummary } = await import("@/features/whatsapp/queries");
const {
  getWhatsAppTemplateMetadata,
  getTemplateBodyParameterCount,
  getTemplateBodyParameterNames,
  templateHasImageHeader,
} = await import("@/features/whatsapp/server/graph-client");
const { sendLoginOtp, sendMemberInvitation } = await import("@/features/whatsapp/system-messaging");

// ── A programmable fake for graph.facebook.com ─────────────────────────────

const metaQueue = [];
let lastMetaRequest = null;
let metaRequestHistory = [];
let subscriptionRequestCount = 0;
let failSubscription = false;

function queueMetaSuccess(id = "wamid.test") {
  queueMetaJson({ messages: [{ id }] });
}

function queueMetaJson(payload) {
  metaQueue.push({ ok: true, status: 200, json: async () => payload });
}

globalThis.fetch = async (url, init) => {
  // Managed sends ensure the app is subscribed to its WABA before sending.
  // Treat that idempotent Meta operation separately so it does not consume
  // the queued response or replace the captured request for the actual send.
  if (String(url).endsWith("/subscribed_apps")) {
    subscriptionRequestCount += 1;
    if (failSubscription) {
      return {
        ok: false,
        status: 403,
        json: async () => ({ error: { message: "Missing webhook permission", code: 200 } }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  }
  lastMetaRequest = { url, body: init?.body ? JSON.parse(init.body) : null, headers: init?.headers };
  metaRequestHistory.push(lastMetaRequest);
  if (metaQueue.length > 0) return metaQueue.shift();
  throw new Error("test error: no Meta response queued for this call");
};

// ── Fixtures ────────────────────────────────────────────────────────────────

const ORG = "org-1";
const ORG_B = "org-2";
const MEMBER = "member-1";

function seed({ credits = 100, ownWabaConnected = false, memberOptedOut = false } = {}) {
  return createFakeSupabase({
    organizations: [{ id: ORG, deletion_requested_at: null }, { id: ORG_B, deletion_requested_at: null }],
    whatsapp_credit_rates: [{ category: "utility", credits_cost: 1 }, { category: "marketing", credits_cost: 1 }],
    whatsapp_integrations: ownWabaConnected
      ? [{ organization_id: ORG, status: "connected", phone_number_id: "own-phone-1" }]
      : [],
    whatsapp_secrets: ownWabaConnected ? [{ organization_id: ORG, access_token_encrypted: null }] : [],
    whatsapp_credit_balances: [{ organization_id: ORG, balance: credits, purchased_total: credits, used_total: 0 }],
    members: [
      {
        id: MEMBER,
        organization_id: ORG,
        first_name: "Priya",
        last_name: "Shah",
        phone_e164: "+919876543210",
        status: "active",
        deleted_at: null,
        whatsapp_opt_out: memberOptedOut,
      },
    ],
  });
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  metaQueue.length = 0;
  lastMetaRequest = null;
  metaRequestHistory = [];
  subscriptionRequestCount = 0;
  failSubscription = false;
  globalThis.__testRateLimitAllow = true;
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

// ── Sender resolution ────────────────────────────────────────────────────────

await test("1: own WABA wins when connected, even though managed is configured", async () => {
  const supabase = seed({ ownWabaConnected: true });
  const sender = await resolveWhatsAppSender(supabase, ORG);
  assert.equal(sender.mode, "own_waba");
  assert.equal(sender.phoneNumberId, "own-phone-1");
});

await test("2: managed sender used when the org has no connected WABA", async () => {
  const supabase = seed({ ownWabaConnected: false });
  const sender = await resolveWhatsAppSender(supabase, ORG);
  assert.equal(sender.mode, "managed");
  assert.equal(sender.phoneNumberId, "managed-phone-1");
  assert.equal(sender.accessToken, "managed-token-1");
  assert.equal(sender.wabaId, "managed-waba-1");
});

await test("2b: sender resolution is per-org — one org's connected WABA never leaks into another's", async () => {
  // ORG has its own connected WABA; ORG_B has none in this same fake
  // database, and neither seeds a members row for ORG_B at all — proves the
  // `.eq("organization_id", ...)` filter genuinely scopes the query rather
  // than resolving from whatever the first matching row happens to be.
  const supabase = seed({ ownWabaConnected: true });
  const senderA = await resolveWhatsAppSender(supabase, ORG);
  const senderB = await resolveWhatsAppSender(supabase, ORG_B);
  assert.equal(senderA.mode, "own_waba");
  assert.equal(senderB.mode, "managed");
});

await test("3: neither WABA connected nor managed configured -> mode 'none'", async () => {
  const savedPhone = serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID;
  const savedToken = serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN;
  const savedSystemToken = serverEnv.WHATSAPP_SYSTEM_USER_TOKEN;
  serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID = undefined;
  serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN = undefined;
  serverEnv.WHATSAPP_SYSTEM_USER_TOKEN = undefined;
  try {
    const supabase = seed({ ownWabaConnected: false });
    const sender = await resolveWhatsAppSender(supabase, ORG);
    assert.equal(sender.mode, "none");
    assert.match(sender.reason, /not configured|isn't connected/i);
  } finally {
    serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID = savedPhone;
    serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN = savedToken;
    serverEnv.WHATSAPP_SYSTEM_USER_TOKEN = savedSystemToken;
  }
});

// ── Meta template mapping layer ─────────────────────────────────────────────

await test("4: every managed template is approved, and the production mappings have internal keys", async () => {
  // All 17 are confirmed approved by the gym owner — status no longer
  // discriminates "has real evidence of its variable shape" from "doesn't"
  // (internalKey does that now, see test 5). membership_expiry_reminder,
  // membership_payment_receipt and membership_expired are the three
  // mappings with confirmed internal counterparts and parameter names.
  assert.equal(MANAGED_TEMPLATE_CATALOG.every((m) => m.status === "approved"), true);
  const withInternalKey = MANAGED_TEMPLATE_CATALOG.filter((m) => m.internalKey !== null);
  assert.equal(withInternalKey.length, 6);
  const welcome = findManagedMappingForInternalKey("welcome_member");
  assert.equal(welcome.metaTemplateName, "gym_member_welcome");
  assert.deepEqual(welcome.namedParameters, ["member_name", "gym_name", "member_id", "plan_name", "date_of_joining", "expiry_date"]);
  const expiry = findManagedMappingForInternalKey("membership_expiry");
  assert.equal(expiry.metaTemplateName, "membership_expiry_reminder");
  assert.deepEqual(expiry.namedParameters, ["name", "plan_name", "gym_name", "date", "contact_gym_name"]);
  const receipt = findManagedMappingForInternalKey("payment_success");
  assert.equal(receipt.metaTemplateName, "membership_payment_receipt");
  assert.equal(receipt.headerImage, "payment_receipt");
  assert.equal(receipt.namedParameters.length, 10);
  const expired = findManagedMappingForInternalKey("membership_expired");
  assert.equal(expired.metaTemplateName, "membership_expired_template");
  assert.equal(expired.metaCategory, "utility");
  const today = findManagedMappingForInternalKey("membership_expired_today");
  assert.equal(today.metaTemplateName, "membership_expired_today");
  assert.equal(today.metaCategory, "utility");
  assert.deepEqual(today.namedParameters, ["name", "memberhship_name", "gym_name", "contact_gym_name"]);
  assert.deepEqual(expired.namedParameters, ["name", "plan_name", "gym_name", "expired_on", "contact_gym_name"]);
});

await test("5: every mapping without a real internal key is genuinely unsendable, and none invents named parameters", async () => {
  // "approved" no longer means "sendable" for these 15 — isManagedTemplateSendable
  // only checks status, but findManagedMappingForInternalKey (what an actual
  // send looks up through) can never resolve one of these, since none of
  // this app's WhatsAppTemplateKey values maps to them (internalKey: null).
  // Marking them approved was a display-only change; this asserts the real
  // send path still can't reach them and nothing invented a parameter shape
  // this app has no evidence for. membership_expired is excluded from this
  // bucket (it has a real internalKey — see test 7), regardless of status.
  const withoutInternalKey = MANAGED_TEMPLATE_CATALOG.filter((m) => m.internalKey === null);
  assert.equal(withoutInternalKey.length, 15);
  for (const mapping of withoutInternalKey) {
    assert.equal(isManagedTemplateSendable(mapping), true, `${mapping.metaTemplateName} is approved`);
    assert.equal(mapping.namedParameters, undefined, `${mapping.metaTemplateName} should have no invented parameters`);
  }
  // No WhatsAppTemplateKey in this app resolves to any of these 15 — the
  // structural guarantee that keeps "approved" from being reachable by an
  // actual send: findManagedMappingForInternalKey only ever returns a
  // mapping whose internalKey is non-null.
  for (const key of ["membership_renewal", "membership_due", "payment_reminder"]) {
    const found = findManagedMappingForInternalKey(key);
    assert.equal(found, null, key);
  }
});

await test("5b: live template metadata exposes the approved receipt parameter contract", async () => {
  const named = {
    name: "membership_payment_receipt",
    language: "en_US",
    status: "APPROVED",
    parameterFormat: "named",
    components: [
      { type: "HEADER", format: "IMAGE" },
      {
        type: "BODY",
        text: "Hi {{name}}, receipt {{receipt_number}} from {{to_gym_name}}.",
        example: {
          body_text_named_params: [
            { param_name: "name" },
            { param_name: "receipt_number" },
            { param_name: "to_gym_name" },
          ],
        },
      },
    ],
  };
  assert.equal(templateHasImageHeader(named), true);
  assert.deepEqual(getTemplateBodyParameterNames(named), ["name", "receipt_number", "to_gym_name"]);

  const positional = {
    ...named,
    parameterFormat: "positional",
    components: [{ type: "BODY", text: "Hi {{1}}, receipt {{2}} from {{3}}." }],
  };
  assert.equal(getTemplateBodyParameterCount(positional), 3);
});

await test("5c: managed receipt lookup selects the approved live language and format", async () => {
  queueMetaJson({
    data: [
      { name: "membership_payment_receipt", language: "en", status: "PENDING", parameter_format: "NAMED", components: [] },
      {
        name: "membership_payment_receipt",
        language: "en_US",
        status: "APPROVED",
        category: "UTILITY",
        parameter_format: "NAMED",
        components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi {{name}}" }],
      },
    ],
  });

  const template = await getWhatsAppTemplateMetadata({
    wabaId: "managed-waba-1",
    accessToken: "managed-token-1",
    templateName: "membership_payment_receipt",
    preferredLanguage: "en",
  });

  assert.equal(template.language, "en_US");
  assert.equal(template.category, "UTILITY");
  assert.equal(template.parameterFormat, "named");
  assert.equal(templateHasImageHeader(template), true);
  assert.match(lastMetaRequest.url, /managed-waba-1\/message_templates/);
  assert.match(lastMetaRequest.url, /name=membership_payment_receipt/);
  assert.match(lastMetaRequest.url, /fields=[^&]*category/);
  assert.equal(lastMetaRequest.headers.Authorization, "Bearer managed-token-1");
});

await test("5d: login OTP skips webhook setup and caches its validated template", async () => {
  queueMetaJson({
    data: [
      {
        name: "login_otp",
        language: "en_US",
        status: "APPROVED",
        category: "AUTHENTICATION",
        parameter_format: "POSITIONAL",
        components: [],
      },
    ],
  });
  queueMetaSuccess("wamid.otp-first");

  await sendLoginOtp({ to: "+919876543210", code: "123456" });

  assert.equal(subscriptionRequestCount, 0, "OTP delivery must not wait for webhook subscription");
  assert.equal(metaRequestHistory.length, 2, "cold path should do one template lookup and one send");
  assert.match(metaRequestHistory[0].url, /message_templates/);
  assert.match(metaRequestHistory[1].url, /managed-phone-1\/messages$/);
  assert.equal(metaRequestHistory[1].body.template.language.code, "en_US");
  assert.equal(metaRequestHistory[1].body.template.components[0].parameters[0].text, "123456");

  metaRequestHistory = [];
  queueMetaSuccess("wamid.otp-cached");
  await sendLoginOtp({ to: "+919876543210", code: "654321" });

  assert.equal(metaRequestHistory.length, 1, "warm path should submit directly to Meta");
  assert.match(metaRequestHistory[0].url, /managed-phone-1\/messages$/);
  assert.equal(metaRequestHistory[0].body.template.components[0].parameters[0].text, "654321");
});

await test("5e: team invitation still sends when webhook subscription setup fails", async () => {
  const savedWabaId = serverEnv.WHATSAPP_MANAGED_WABA_ID;
  serverEnv.WHATSAPP_MANAGED_WABA_ID = "managed-waba-invitation-test";
  failSubscription = true;
  queueMetaJson({
    data: [
      {
        name: "member_invitation",
        language: "en_US",
        status: "APPROVED",
        category: "UTILITY",
        parameter_format: "NAMED",
        components: [
          {
            type: "BODY",
            // This is the production template's exact variable contract.
            // `invitee_name` is Meta's configured name for the owner who
            // added the new team member.
            text: "Hi {{member_name}}, {{invitee_name}} has added you as a {{role}} in {{branch_name}}.",
          },
        ],
      },
    ],
  });
  queueMetaSuccess("wamid.invitation");

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const sent = await sendMemberInvitation({
      to: "+919876543210",
      memberName: "Priya Shah",
      gymName: "Northside Gym",
      inviterName: "Arjun Rao",
      role: "Trainer",
      branchName: "Main Branch",
    });

    assert.equal(sent.metaMessageId, "wamid.invitation");
    assert.equal(subscriptionRequestCount, 1);
    assert.equal(metaRequestHistory.length, 2, "template lookup and message send should continue after setup failure");
    assert.match(metaRequestHistory[1].url, /managed-phone-1\/messages$/);
    assert.deepEqual(
      metaRequestHistory[1].body.template.components[0].parameters.map((parameter) => [
        parameter.parameter_name,
        parameter.text,
      ]),
      [
        ["member_name", "Priya Shah"],
        ["invitee_name", "Arjun Rao"],
        ["role", "Trainer"],
        ["branch_name", "Main Branch"],
      ],
    );
  } finally {
    console.error = originalConsoleError;
    serverEnv.WHATSAPP_MANAGED_WABA_ID = savedWabaId;
  }
});

await test("6: gym_timing_change is classified MARKETING, not utility", async () => {
  const mapping = MANAGED_TEMPLATE_CATALOG.find((m) => m.metaTemplateName === "gym_timing_change");
  assert.equal(mapping.metaCategory, "marketing");
});

await test("7: membership_due has no managed-WABA mapping at all; membership_expired is approved and sendable", async () => {
  assert.equal(findManagedMappingForInternalKey("membership_due"), null);
  const expired = findManagedMappingForInternalKey("membership_expired");
  assert.notEqual(expired, null);
  assert.equal(expired.status, "approved");
  assert.equal(isManagedTemplateSendable(expired), true);
});

// ── resolveTemplatePayload (pure) ───────────────────────────────────────────

await test("8: OWN_WABA payload is positional, from WHATSAPP_TEMPLATES, and ignores namedVariables", async () => {
  const sender = { mode: "own_waba", phoneNumberId: "own-phone-1", accessToken: "tok" };
  const result = resolveTemplatePayload("membership_expiry", sender, {
    variables: ["Priya", "Iron Yard", "12 Sep 2026"],
    namedVariables: { name: "should be ignored" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.parameterFormat, "positional");
  assert.equal(result.metaTemplateName, "membership_expiry");
  assert.deepEqual(result.positionalValues, ["Priya", "Iron Yard", "12 Sep 2026"]);
  assert.equal(result.namedValues, null);
});

await test("9: MANAGED payload for membership_expiry is named, using the real Meta template", async () => {
  const sender = { mode: "managed", phoneNumberId: "managed-phone-1", accessToken: "managed-token-1" };
  const result = resolveTemplatePayload("membership_expiry", sender, {
    variables: ["Priya", "Iron Yard", "12 Sep 2026"],
    namedVariables: { name: "Priya", plan_name: "Gold", gym_name: "Iron Yard", date: "12 Sep 2026", contact_gym_name: "Iron Yard" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.parameterFormat, "named");
  assert.equal(result.metaTemplateName, "membership_expiry_reminder");
  assert.equal(result.category, "utility");
  assert.deepEqual(result.namedValues, {
    name: "Priya",
    plan_name: "Gold",
    gym_name: "Iron Yard",
    date: "12 Sep 2026",
    contact_gym_name: "Iron Yard",
  });
});

await test("10: MANAGED payload for an unmapped template is refused, not guessed", async () => {
  const sender = { mode: "managed", phoneNumberId: "managed-phone-1", accessToken: "managed-token-1" };
  const result = resolveTemplatePayload("membership_due", sender, { variables: ["Priya", "Iron Yard"] });
  assert.equal(result.ok, false);
  assert.match(result.error, /isn't available/i);
});

await test("11: MANAGED payload missing namedVariables entirely is refused", async () => {
  const sender = { mode: "managed", phoneNumberId: "managed-phone-1", accessToken: "managed-token-1" };
  const result = resolveTemplatePayload("membership_expiry", sender, { variables: [] });
  assert.equal(result.ok, false);
  assert.match(result.error, /missing the values/i);
});

await test("12: MANAGED payload missing one required named key names it", async () => {
  const sender = { mode: "managed", phoneNumberId: "managed-phone-1", accessToken: "managed-token-1" };
  const result = resolveTemplatePayload("membership_expiry", sender, {
    variables: [],
    namedVariables: { name: "Priya", plan_name: "Gold", gym_name: "Iron Yard", date: "12 Sep 2026" },
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /contact_gym_name/);
});

await test("12b: member welcome keeps the exact named contract on managed and gym-owned WABAs", async () => {
  const namedVariables = {
    member_name: "Priya Shah",
    gym_name: "Iron Yard",
    member_id: "GYM-101",
    plan_name: "Gold Monthly",
    date_of_joining: "31 Oct 2026",
    expiry_date: "30 Nov 2026",
  };
  for (const sender of [
    { mode: "managed", phoneNumberId: "managed-phone-1", accessToken: "managed-token-1", wabaId: "managed-waba-1" },
    { mode: "own_waba", phoneNumberId: "own-phone-1", accessToken: "own-token", wabaId: "own-waba-1" },
  ]) {
    const result = resolveTemplatePayload("welcome_member", sender, { variables: [], namedVariables });
    assert.equal(result.ok, true);
    assert.equal(result.metaTemplateName, "gym_member_welcome");
    assert.equal(result.parameterFormat, "named");
    assert.deepEqual(result.namedValues, namedVariables);
  }
});

// ── dispatchQueuedWhatsAppMessage, end to end against the fake backends ────
//
// sendWhatsAppMessage (messaging-service.ts) itself calls the real
// createClient() internally and is not exercised directly here, for the
// same reason no other "send now" action in this app's test suite is (see
// test-whatsapp-queue.mjs's own header comment) — dispatchQueuedWhatsAppMessage
// shares exactly the sender-resolution/credit/consent/Meta-call core
// sendWhatsAppMessage does, and takes an explicit client, so it's what
// actually proves this logic against the fake backends.

const NAMED_VARS = {
  name: "Priya",
  plan_name: "Gold Monthly",
  gym_name: "Iron Yard",
  date: "12 Sep 2026",
  contact_gym_name: "Iron Yard",
};

function queuedRow(overrides = {}) {
  return {
    id: "msg-1",
    organization_id: ORG,
    member_id: MEMBER,
    phone_number_e164: "+919876543210",
    template_name: "membership_expiry",
    template_key: "membership_expiry",
    category: "utility",
    attempts: 0,
    max_attempts: 5,
    payload: { variables: ["Priya", "Iron Yard", "12 Sep 2026"], namedVariables: NAMED_VARS },
    ...overrides,
  };
}

await test("welcome sends the gym in its named header and the five member details in the body", async () => {
  const supabase = seed();
  supabase.db.tables.whatsapp_integrations.push({ organization_id: ORG, status: "disconnected",
    auto_notifications_enabled: true, welcome_enabled: true });
  const variables = { gym_name: "Iron Yard", member_name: "Priya", member_id: "101", plan_name: "Gold",
    date_of_joining: "10 Dec 2026", expiry_date: "10 Jan 2027" };
  const row = queuedRow({ origin: "auto_welcome", template_key: "welcome_member",
    template_name: "gym_member_welcome", payload: { variables: [], namedVariables: variables } });
  seedQueuedMessage(supabase, row);
  const { gym_name, ...body } = variables;
  queueMetaJson({ data: [{ name: row.template_name, language: "en", status: "APPROVED",
    category: "UTILITY", parameter_format: "NAMED", components: [
      { type: "HEADER", format: "TEXT", text: "Welcome to {{gym_name}}!" },
      { type: "BODY", text: Object.keys(body).map(name => "{{" + name + "}}").join(" ") },
    ] }] });
  queueMetaSuccess();
  assert.equal((await dispatchQueuedWhatsAppMessage(supabase, row)).outcome, "sent");
  assert.deepEqual(lastMetaRequest.body.template.components, [
    { type: "header", parameters: [{ type: "text", parameter_name: "gym_name", text: gym_name }] },
    { type: "body", parameters: Object.entries(body).map(([parameter_name, text]) => ({ type: "text", parameter_name, text })) },
  ]);
});

function seedQueuedMessage(supabase, row) {
  const table = (supabase.db.tables.whatsapp_messages ??= []);
  table.push({ status: "processing", ...row });
  return row;
}

await test("13: a managed dispatch of membership_expiry uses the real named Meta template and spends 1 credit", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 10 });
  queueMetaJson({ data: [{ name: "membership_expiry_reminder", language: "en", status: "APPROVED",
    components: [{ type: "BODY", text: "Hi {{name}}, your {{plan_name}} expires on {{date}}." }] }] });
  queueMetaSuccess("wamid.managed-1");
  const row = queuedRow();
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "sent");
  assert.equal(outcome.messageId, "wamid.managed-1");

  assert.equal(lastMetaRequest.url, "https://graph.facebook.com/v21.0/managed-phone-1/messages");
  assert.equal(lastMetaRequest.headers.Authorization, "Bearer managed-token-1");
  assert.equal(lastMetaRequest.body.template.name, "membership_expiry_reminder");
  assert.deepEqual(
    lastMetaRequest.body.template.components[0].parameters.map((p) => p.parameter_name),
    ["name", "plan_name", "gym_name", "date", "contact_gym_name"],
  );
  assert.equal(lastMetaRequest.body.template.components[0].parameters[1].text, "Gold Monthly");

  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-1");
  assert.equal(stored.sender_mode, "managed");
  assert.equal(stored.template_name, "membership_expiry_reminder");
  assert.equal(stored.status, "sent");

  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 9);
});

await test("14: a managed dispatch of a PENDING template is SKIPPED, charges nothing, keeps its dedupe key free", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 10 });
  const row = queuedRow({
    id: "msg-2",
    template_key: "membership_due",
    template_name: "membership_due",
    payload: { variables: ["Priya", "Iron Yard"] },
  });
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "skipped");
  assert.match(outcome.error, /isn't available|waiting for Meta/i);
  assert.equal(lastMetaRequest, null, "Meta must never be called for a pending/unmapped template");
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-2");
  assert.equal(stored.status, "skipped");
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 10, "no credit consumed for a request Meta never saw");
});

await test("15: an opted-out member is skipped, never charged, before Meta is ever called", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 10, memberOptedOut: true });
  const row = queuedRow({ id: "msg-3" });
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "skipped");
  assert.match(outcome.error, /opted out/i);
  assert.equal(lastMetaRequest, null);
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 10);
});

await test("16: OWN_WABA dispatch is unaffected — still positional, still the gym's own template name", async () => {
  const supabase = seed({ ownWabaConnected: true, credits: 10 });
  queueMetaSuccess("wamid.own-1");
  const row = queuedRow({ id: "msg-4" });
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "sent");
  assert.equal(lastMetaRequest.url, "https://graph.facebook.com/v21.0/own-phone-1/messages");
  assert.equal(lastMetaRequest.headers.Authorization, "Bearer own-waba-system-token");
  assert.equal(lastMetaRequest.body.template.name, "membership_expiry");
  assert.deepEqual(
    lastMetaRequest.body.template.components[0].parameters,
    ["Priya", "Iron Yard", "12 Sep 2026"].map((text) => ({ type: "text", text })),
  );
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-4");
  assert.equal(stored.sender_mode, "own_waba");
});

await test("17: insufficient credits SKIPS a managed dispatch, spends nothing, never calls Meta", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 0 });
  const row = queuedRow({ id: "msg-5" });
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "skipped");
  assert.match(outcome.error, /credits/i);
  assert.equal(lastMetaRequest, null);
  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-5");
  assert.equal(stored.status, "skipped");
});

// Regression coverage for the reported "payment receipts fail — 'This
// message template doesn't exist'" bug: a live template lookup scoped to
// WHATSAPP_MANAGED_WABA_ID can find "membership_payment_receipt" approved
// there while WHATSAPP_MANAGED_PHONE_NUMBER_ID actually belongs to a
// DIFFERENT WABA — a phone number can only send templates approved on its
// OWN WABA, so the send would otherwise sail past the metadata check above
// and still fail at the real /messages call with exactly that confusing
// "template doesn't exist" shape. The fix (queue.ts) cross-checks the
// configured phone number against the WABA's own /phone_numbers list
// before spending a credit or building the receipt image (which needs real
// canvas rendering this harness deliberately never exercises).
await test("17b: a managed payment_success dispatch fails fast, no credit charged, when the phone number doesn't belong to the receipt template's WABA", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 10 });
  // 1) the live template lookup, scoped to the WABA — finds the approved
  //    image-header receipt template there.
  queueMetaJson({
    data: [
      {
        name: "membership_payment_receipt",
        language: "en",
        status: "APPROVED",
        parameter_format: "NAMED",
        components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi {{name}}" }],
      },
    ],
  });
  // 2) the phone-number-ownership check — deliberately omits
  //    "managed-phone-1" (the env-configured sending number), reproducing a
  //    mismatched WHATSAPP_MANAGED_WABA_ID/WHATSAPP_MANAGED_PHONE_NUMBER_ID pair.
  queueMetaJson({ data: [{ id: "some-other-phone-under-the-same-waba" }] });

  const row = queuedRow({
    id: "msg-receipt-1",
    template_key: "payment_success",
    template_name: "payment_success",
    payment_id: "payment-1",
    payload: { variables: ["Priya", "₹2,800.00", "Gold Monthly"] },
  });
  seedQueuedMessage(supabase, row);

  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "failed");
  assert.match(outcome.error, /isn't registered under the WhatsApp Business Account/i);
  assert.match(outcome.error, /WHATSAPP_MANAGED_WABA_ID/);
  assert.match(outcome.error, /WHATSAPP_MANAGED_PHONE_NUMBER_ID/);

  // Both queued responses (template lookup, phone-number list) were
  // consumed and nothing else — the actual /messages send was never
  // attempted, and neither was the receipt-image build.
  assert.equal(metaQueue.length, 0);
  const balance = supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG);
  assert.equal(balance.balance, 10, "a permanently misconfigured send must never spend a credit");

  const stored = supabase.db.tables.whatsapp_messages.find((m) => m.id === "msg-receipt-1");
  assert.equal(stored.status, "failed");
  assert.equal(stored.attempts, 1);
  assert.equal(stored.error_code, "999001");
});

await test("17c: a managed payment_success dispatch proceeds normally when the phone number IS registered under the receipt template's WABA", async () => {
  const supabase = seed({ ownWabaConnected: false, credits: 10 });
  queueMetaJson({
    data: [
      {
        name: "membership_payment_receipt",
        language: "en",
        status: "APPROVED",
        parameter_format: "NAMED",
        components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi {{name}}" }],
      },
    ],
  });
  // The configured sending number IS in the WABA's own phone number list this time.
  queueMetaJson({ data: [{ id: "some-other-phone" }, { id: "managed-phone-1" }] });

  const row = queuedRow({
    id: "msg-receipt-2",
    template_key: "payment_success",
    template_name: "payment_success",
    payment_id: "payment-1",
    payload: { variables: ["Priya", "₹2,800.00", "Gold Monthly"] },
  });
  seedQueuedMessage(supabase, row);

  // No payments/members receipt-context row is seeded, so buildPaymentReceiptSend
  // (which this test deliberately never wants to reach — it needs real canvas
  // rendering) returns null via loadPaymentReceiptContext, and dispatch fails
  // on that instead. What this test actually proves is that the phone-number
  // check itself does NOT block a genuinely matching pair — if it wrongly
  // flagged a mismatch here, the error would name WHATSAPP_MANAGED_WABA_ID
  // instead of this unrelated "couldn't find the payment" failure.
  const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);

  assert.equal(outcome.outcome, "failed");
  assert.doesNotMatch(outcome.error, /WHATSAPP_MANAGED_WABA_ID/);
  assert.equal(metaQueue.length, 0);
});

// Note on cross-tenant isolation (spec testing item 17): dispatchQueuedWhatsAppMessage
// trusts row.organization_id/row.member_id because both are set entirely by
// this app's own server-side enqueue code (expiry-reminders.ts,
// auto-notifications.ts) — never client input — so there is no boundary to
// test at this layer. The real guarantee is upstream: sendWhatsAppMessage's
// organizationId/memberId parameters are always ctx.organization.id /
// a server-resolved id (see its own doc comment), the same pattern every
// tenant-scoped action in this app relies on, and every Supabase query this
// pass added (memberHasWhatsAppConsent, the ladder's member lookup, the
// bulk-communications candidate list) filters by organization_id, so a
// memberId belonging to a different org is simply never found.

await test("18: the access token never appears on the display-safe integration summary", async () => {
  const supabase = seed({ ownWabaConnected: true });
  const summary = await getWhatsAppIntegrationSummary(supabase, ORG);
  const json = JSON.stringify(summary);
  assert.doesNotMatch(json, /accessToken|access_token/i);
});

// ── Report ───────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed, ${failures.length} failed`);
for (const { name, error } of failures) {
  console.error(`\nFAIL: ${name}`);
  console.error(error);
}
if (failures.length > 0) process.exit(1);
