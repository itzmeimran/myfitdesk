/**
 * Automatic WhatsApp delivery of a product-sale invoice through the approved
 * `inventory_purchase_receipt` template (PDF header, two named body
 * variables): what reaches Meta, who is and is not messaged, what it costs,
 * and that a second attempt for one invoice cannot send twice.
 *
 * Run: `npm run test:whatsapp-invoice` (same hooks as test:whatsapp-managed).
 *
 * Same honesty as the other WhatsApp suites: no egress from here, so this
 * runs the real `sendAutoInvoice` + `dispatchQueuedWhatsAppMessage` against
 * scripts/lib/fake-supabase.mjs and a programmable fake `fetch`. It proves the
 * logic and the exact request shape — never Meta's own acceptance of it.
 */
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY ??= "sb_secret_test";
process.env.WHATSAPP_SYSTEM_USER_TOKEN ??= "own-waba-system-token";
process.env.WHATSAPP_MANAGED_PHONE_NUMBER_ID ??= "managed-phone-1";
process.env.WHATSAPP_MANAGED_ACCESS_TOKEN ??= "managed-token-1";
process.env.WHATSAPP_MANAGED_WABA_ID ??= "managed-waba-1";

import assert from "node:assert/strict";
import { createFakeSupabase } from "./lib/fake-supabase.mjs";

const { sendAutoInvoice } = await import("@/features/whatsapp/auto-notifications");

// ── A programmable fake for graph.facebook.com ─────────────────────────────

let calls = [];
let templateComponents;
let messageId = "wamid.invoice-1";

const APPROVED_COMPONENTS = [
  { type: "HEADER", format: "DOCUMENT" },
  {
    type: "BODY",
    text: "Hi, your invoice {{invoice_number}} is attached. Thank you for purchasing from {{gym_name}}. We hope to see you again soon!",
    example: { body_text_named_params: [{ param_name: "invoice_number" }, { param_name: "gym_name" }] },
  },
];

globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith("/subscribed_apps")) return { ok: true, status: 200, json: async () => ({ success: true }) };
  const call = { url: u, method: init?.method ?? "GET" };
  if (init?.body instanceof FormData) {
    const file = init.body.get("file");
    call.upload = { type: file.type, name: file.name, size: file.size, bytes: new Uint8Array(await file.arrayBuffer()) };
  } else if (init?.body) {
    call.body = JSON.parse(init.body);
  }
  calls.push(call);
  if (u.includes("/message_templates")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ name: "inventory_purchase_receipt", language: "en", status: "APPROVED", parameter_format: "NAMED", components: templateComponents }],
      }),
    };
  }
  if (u.endsWith("/media")) return { ok: true, status: 200, json: async () => ({ id: "media-1" }) };
  if (u.endsWith("/messages")) return { ok: true, status: 200, json: async () => ({ messages: [{ id: messageId }] }) };
  throw new Error(`test error: unexpected Meta call ${u}`);
};

// ── Fixtures ────────────────────────────────────────────────────────────────

const ORG = "org-1";
const MEMBER = "member-1";
const INVOICE = "inv-1";

function seed({ master = true, invoicesOn = true, credits = 10, phone = "+919876543210", memberId = null, optedOut = false, ownWaba = false } = {}) {
  return createFakeSupabase({
    organizations: [{
      id: ORG, name: "Iron Pulse Fitness", default_currency: "INR", default_timezone: "Asia/Kolkata", deletion_requested_at: null,
      address_line: "Shop 4, Lane 7", city: "Pune", state: "Maharashtra", postal_code: "411001",
      contact_phone: "+919876543210", contact_email: "hello@ironpulse.in", logo_url: null,
    }],
    whatsapp_integrations: [{
      organization_id: ORG,
      status: ownWaba ? "connected" : "disconnected",
      phone_number_id: ownWaba ? "own-phone-1" : null,
      auto_notifications_enabled: master,
      invoice_enabled: invoicesOn,
      receipt_enabled: true,
    }],
    whatsapp_secrets: ownWaba ? [{ organization_id: ORG, access_token_encrypted: null }] : [],
    whatsapp_credit_balances: [{ organization_id: ORG, balance: credits, purchased_total: credits, used_total: 0 }],
    members: [{
      id: MEMBER, organization_id: ORG, first_name: "Rohan", last_name: "Mehta", phone_e164: "+919876511220",
      status: "active", deleted_at: null, whatsapp_opt_out: optedOut,
    }],
    inventory_invoices: [{
      id: INVOICE, organization_id: ORG, branch_id: "b1", invoice_number: "INV-2026-0004", member_id: memberId,
      customer_name: memberId ? "Rohan Mehta" : null, customer_code: null, customer_phone: phone,
      payment_method: "upi", sale_date: "2026-10-08", notes: null, subtotal_minor: 440000, discount_minor: 0,
      base_amount_minor: 440000, gst_amount_minor: 0, total_minor: 440000, currency: "INR",
    }],
    inventory_sales: [{
      id: "s1", organization_id: ORG, invoice_id: INVOICE, quantity: 2, unit_price_minor: 220000, discount_minor: 0,
      gst_percent: null, gst_amount_minor: 0, created_at: "2026-10-08T10:00:00Z",
    }],
  });
}

const run = (supabase) => sendAutoInvoice(supabase, { organizationId: ORG, gymName: "Iron Pulse Fitness", invoiceId: INVOICE });
const metaSends = () => calls.filter((c) => c.url.endsWith("/messages"));
const balance = (supabase) => supabase.db.tables.whatsapp_credit_balances.find((b) => b.organization_id === ORG).balance;

let passed = 0;
const failures = [];
async function test(name, fn) {
  calls = [];
  templateComponents = APPROVED_COMPONENTS;
  messageId = "wamid.invoice-1";
  globalThis.__testRateLimitAllow = true;
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL ${name}`);
    console.log(error);
  }
}

await test("1: sends the template with the invoice PDF as its document header and two named body variables", async () => {
  const supabase = seed();
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "sent");
  assert.equal(outcome.messageId, "wamid.invoice-1");

  const upload = calls.find((c) => c.upload);
  assert.equal(upload.url, "https://graph.facebook.com/v21.0/managed-phone-1/media");
  assert.equal(upload.upload.type, "application/pdf");
  assert.equal(upload.upload.name, "INV-2026-0004.pdf");
  assert.equal(new TextDecoder().decode(upload.upload.bytes.slice(0, 5)), "%PDF-", "the attachment is a real PDF");

  const [send] = metaSends();
  assert.equal(send.body.template.name, "inventory_purchase_receipt");
  assert.equal(send.body.to, "+919876543210");
  const [header, body] = send.body.template.components;
  assert.deepEqual(header, { type: "header", parameters: [{ type: "document", document: { id: "media-1", filename: "INV-2026-0004.pdf" } }] });
  assert.deepEqual(
    body.parameters.map((p) => [p.parameter_name, p.text]),
    [["invoice_number", "INV-2026-0004"], ["gym_name", "Iron Pulse Fitness"]],
  );

  const row = supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_invoice");
  assert.equal(row.invoice_id, INVOICE);
  const { historyMessageContent } = await import("@/features/whatsapp/message-content");
  assert.equal(historyMessageContent(row.payload, row.template_name),
    "INV-2026-0004.pdf\n\nHi, your invoice INV-2026-0004 is attached. Thank you for purchasing from Iron Pulse Fitness. We hope to see you again soon!");
  assert.equal(row.status, "sent");
  assert.equal(row.template_name, "inventory_purchase_receipt");
  assert.equal(row.sender_mode, "managed");
  assert.equal(balance(supabase), 9, "one utility credit spent");
});

await test("2: a second attempt for the same invoice is a duplicate — nothing more is uploaded, sent or charged", async () => {
  const supabase = seed();
  await run(supabase);
  const before = calls.length;
  const again = await run(supabase);
  assert.equal(again.outcome, "duplicate");
  assert.equal(calls.length, before, "no further Meta calls");
  assert.equal(balance(supabase), 9);
  assert.equal(supabase.db.tables.whatsapp_messages.filter((m) => m.origin === "auto_invoice").length, 1);
});

await test("3: a member's invoice goes to the number on the sale and is linked to the member", async () => {
  const supabase = seed({ memberId: MEMBER, phone: "+919876511220" });
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "sent");
  assert.equal(metaSends()[0].body.to, "+919876511220");
  assert.equal(supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_invoice").member_id, MEMBER);
});

await test("4: an opted-out member is never messaged and never charged", async () => {
  const supabase = seed({ memberId: MEMBER, phone: "+919876511220", optedOut: true });
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "skipped");
  assert.equal(calls.filter((c) => c.upload || c.url.endsWith("/messages")).length, 0);
  assert.equal(balance(supabase), 10);
});

await test("5: a sale with no phone number sends nothing", async () => {
  const supabase = seed({ phone: null });
  assert.deepEqual(await run(supabase), { outcome: "skipped", reason: "no_phone" });
  assert.equal(calls.length, 0);
  assert.equal((supabase.db.tables.whatsapp_messages ?? []).length, 0);
});

await test("6: the invoices switch and the master switch each stop it before anything is queued", async () => {
  const off = seed({ invoicesOn: false });
  assert.deepEqual(await run(off), { outcome: "skipped", reason: "invoices_off" });
  const master = seed({ master: false });
  assert.equal((await run(master)).outcome, "skipped");
  assert.equal(calls.length, 0);
  assert.equal((off.db.tables.whatsapp_messages ?? []).length + (master.db.tables.whatsapp_messages ?? []).length, 0);
});

await test("7: with no credit left it is skipped, not failed, and nothing is uploaded or sent", async () => {
  const supabase = seed({ credits: 0 });
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "skipped");
  assert.equal(calls.filter((c) => c.upload || c.url.endsWith("/messages")).length, 0);
  assert.equal(balance(supabase), 0);
});

await test("8: the PDF template only exists on MyFitDesk's number — a gym's own number is skipped, never sent through", async () => {
  const supabase = seed({ ownWaba: true });
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "skipped");
  assert.equal(calls.filter((c) => c.upload || c.url.endsWith("/messages")).length, 0);
});

await test("9: if the live template has lost its PDF header, nothing is sent and the message is marked failed", async () => {
  templateComponents = [APPROVED_COMPONENTS[1]];
  const supabase = seed();
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "failed");
  assert.equal(metaSends().length, 0);
  assert.equal(supabase.db.tables.whatsapp_messages.find((m) => m.origin === "auto_invoice").status, "failed");
});

await test("10: if the live template wants a body variable we do not have, it fails rather than sending a partial message", async () => {
  templateComponents = [
    APPROVED_COMPONENTS[0],
    { type: "BODY", text: "Hi {{invoice_number}} {{customer}}", example: { body_text_named_params: [{ param_name: "invoice_number" }, { param_name: "customer" }] } },
  ];
  const supabase = seed();
  const outcome = await run(supabase);
  assert.equal(outcome.outcome, "failed");
  assert.equal(metaSends().length, 0);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
