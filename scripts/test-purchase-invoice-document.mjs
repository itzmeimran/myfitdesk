/**
 * The invoice PDF attached to the WhatsApp purchase confirmation
 * (src/features/owner-notifications/purchase-invoice-document.ts).
 *
 * Run: `npm run test:purchase-invoice-document` (same two `--import` hooks as
 * the other server-module tests). Drives the real builder against a tiny
 * in-memory stand-in for the database, for both a subscription payment and a
 * WhatsApp credit pack, and checks the result is a real PDF carrying the right
 * invoice number. It does not talk to Meta or Postgres.
 */
import assert from "node:assert/strict";
// The invoice modules reach the app config, which insists on these being set;
// placeholders are enough because nothing here connects to Supabase.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "test-publishable-key";
process.env.SUPABASE_SECRET_KEY ??= "test-secret-key";
const { buildPurchaseInvoiceDocument } = await import("../src/features/owner-notifications/purchase-invoice-document.ts");

const ORG = "org-1";
const tables = {
  organizations: {
    name: "Titans Arena",
    default_timezone: "Asia/Kolkata",
    address_line: "12 MG Road",
    city: "Kadapa",
    state: "Andhra Pradesh",
    postal_code: "516001",
    country: "India",
    contact_phone: "+919876543210",
    contact_email: "gym@example.com",
  },
  staff_memberships: { email: "owner@example.com", first_name: "Imran", last_name: "Khan", phone_e164: "+919876543210" },
  platform_payments: {
    id: "pay-1",
    amount_minor: 244900,
    currency: "INR",
    provider: "razorpay",
    status: "succeeded",
    invoice_number: "MFD-2026-00012",
    paid_at: "2026-10-31T06:00:00Z",
    period_start: "2026-10-31T06:00:00Z",
    period_end: "2026-11-30T06:00:00Z",
    provider_payment_id: "pay_ABC123",
    provider_metadata: null,
    initiated_by: "user-1",
    platform_packages: { name: "Growth", billing_period: "monthly" },
  },
  whatsapp_credit_purchases: {
    id: "buy-1",
    credits: 5000,
    amount_minor: 100000,
    currency: "INR",
    status: "succeeded",
    paid_at: "2026-10-31T06:00:00Z",
    provider_payment_id: "pay_DEF456",
    provider_metadata: null,
    initiated_by: "user-1",
    invoice_number: "MFD-2026-00013",
  },
};

/** A chainable stand-in: every filter is accepted, `maybeSingle` returns the table's one row. */
function fakeClient(overrides = {}) {
  const data = { ...tables, ...overrides };
  return {
    from(table) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: data[table] ?? null, error: null }),
      };
      return chain;
    },
  };
}

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

await check("a subscription payment builds a real PDF named after its invoice", async () => {
  const doc = await buildPurchaseInvoiceDocument(fakeClient(), {
    organizationId: ORG,
    platformPaymentId: "pay-1",
    creditPurchaseId: null,
  });
  assert.ok(doc);
  assert.equal(doc.filename, "MFD-2026-00012.pdf");
  assert.equal(doc.pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(doc.pdf.length > 1500);
});

await check("a WhatsApp credit pack builds a real PDF named after its invoice", async () => {
  const doc = await buildPurchaseInvoiceDocument(fakeClient(), {
    organizationId: ORG,
    platformPaymentId: null,
    creditPurchaseId: "buy-1",
  });
  assert.ok(doc);
  assert.equal(doc.filename, "MFD-2026-00013.pdf");
  assert.equal(doc.pdf.subarray(0, 5).toString("latin1"), "%PDF-");
});

await check("a purchase with no invoice number yields nothing rather than a blank document", async () => {
  const doc = await buildPurchaseInvoiceDocument(
    fakeClient({ platform_payments: { ...tables.platform_payments, invoice_number: null } }),
    { organizationId: ORG, platformPaymentId: "pay-1", creditPurchaseId: null },
  );
  assert.equal(doc, null);
});

await check("a purchase that cannot be found yields nothing", async () => {
  const doc = await buildPurchaseInvoiceDocument(fakeClient({ whatsapp_credit_purchases: null }), {
    organizationId: ORG,
    platformPaymentId: null,
    creditPurchaseId: "buy-1",
  });
  assert.equal(doc, null);
});

await check("no purchase reference yields nothing", async () => {
  const doc = await buildPurchaseInvoiceDocument(fakeClient(), {
    organizationId: ORG,
    platformPaymentId: null,
    creditPurchaseId: null,
  });
  assert.equal(doc, null);
});

console.log(`\n${passed}/5 passed`);
