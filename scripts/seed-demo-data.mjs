// One-off test-data seed: populates the demo org (created by seed-demo.mjs)
// with members covering different billing scenarios — active/expiring/
// expired/no-plan memberships, a price-override discount, a fully custom
// (no catalogue plan) membership, and payments across every method
// (cash/upi/card/bank_transfer/cheque) and every status (succeeded/
// pending_confirmation/cancelled).
//
// This is NOT part of the regular seed flow — scripts/seed-demo.mjs stays
// exactly as documented ("no fake members/payments/plans"). Run this only
// when you want realistic test data to click through locally:
//
//   node --env-file=.env.local scripts/seed-demo-data.mjs
//
// Safe to re-run: each member is looked up by phone first and skipped
// (subscription/payments included) if it already exists.

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;

if (!url || !secretKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}

const DEMO_EMAIL = process.env.SEED_DEMO_EMAIL || "owner@fitdesk.demo";
const ORG_SLUG = "demo";

const supabase = createClient(url, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/** Mirrors `addDaysToIsoDate` in src/core/dates/add-days.ts — inclusive of
 * the start day, i.e. a `durationDays`-day term adds `durationDays - 1`. */
function endDateFor(startDate, durationDays) {
  return isoDate(addDays(startDate, durationDays - 1));
}

async function findUserByEmail(email) {
  let page = 1;
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email === email);
    if (found) return found;
    if (data.users.length < 200) return null;
    page += 1;
  }
}

async function findOrCreatePlan(orgId, gymId, { name, durationDays, priceMinor }) {
  const { data: existingRows, error: findError } = await supabase
    .from("membership_plans")
    .select("*")
    .eq("organization_id", orgId)
    .eq("gym_id", gymId)
    .eq("name", name)
    .order("created_at", { ascending: true })
    .limit(1);
  if (findError) throw findError;
  if (existingRows?.[0]) return existingRows[0];

  const { data, error } = await supabase
    .from("membership_plans")
    .insert({
      organization_id: orgId,
      gym_id: gymId,
      name,
      duration_days: durationDays,
      list_price_minor: priceMinor,
      currency: "INR",
    })
    .select()
    .single();
  if (error) throw error;
  console.log(`  created plan: ${name}`);
  return data;
}

async function main() {
  const owner = await findUserByEmail(DEMO_EMAIL);
  if (!owner) {
    console.error(`No auth user for ${DEMO_EMAIL} — run seed-demo.mjs first.`);
    process.exit(1);
  }

  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("*")
    .eq("slug", ORG_SLUG)
    .maybeSingle();
  if (orgError) throw orgError;
  if (!org) {
    console.error("No demo organization found — run seed-demo.mjs first.");
    process.exit(1);
  }

  const { data: branches, error: branchError } = await supabase
    .from("branches")
    .select("*")
    .eq("organization_id", org.id)
    .order("created_at", { ascending: true })
    .limit(1);
  if (branchError) throw branchError;
  const branch = branches?.[0];
  if (!branch) {
    console.error("No demo branch found — run seed-demo.mjs first.");
    process.exit(1);
  }

  console.log(`Seeding test data into ${org.name} / ${branch.name}...\n`);

  const monthly = await findOrCreatePlan(org.id, branch.gym_id, {
    name: "Monthly",
    durationDays: 30,
    priceMinor: 280_00,
  });
  const quarterly = await findOrCreatePlan(org.id, branch.gym_id, {
    name: "Quarterly",
    durationDays: 90,
    priceMinor: 750_00,
  });
  const annual = await findOrCreatePlan(org.id, branch.gym_id, {
    name: "Annual",
    durationDays: 365,
    priceMinor: 2400_00,
  });

  const today = new Date();

  const members = [
    {
      firstName: "Rahul",
      lastName: "Verma",
      phone: "+919900011001",
      subscription: { plan: monthly, start: addDays(today, -1) },
      payments: [
        { method: "cash", status: "succeeded", amountMinor: 280_00, daysAgo: 1 },
        { method: "upi", status: "cancelled", amountMinor: 280_00, daysAgo: 0 },
      ],
    },
    {
      firstName: "Kavya",
      lastName: "Iyer",
      phone: "+919900011002",
      subscription: { plan: quarterly, start: addDays(today, -30) },
      payments: [{ method: "upi", status: "succeeded", amountMinor: 750_00, daysAgo: 30 }],
    },
    {
      firstName: "Aisha",
      lastName: "Khan",
      phone: "+919900011003",
      // Ends in 3 days — falls in the "Expiring" bucket (active, end_date
      // within 7 days), same threshold as getOverviewStats/listMembersWithStatus.
      subscription: { plan: monthly, start: addDays(today, -26) },
      payments: [{ method: "card", status: "succeeded", amountMinor: 280_00, daysAgo: 26 }],
    },
    {
      firstName: "Farhan",
      lastName: "Ali",
      phone: "+919900011004",
      // Ended 12 days ago and marked expired outright (a still-"active" row
      // with a past end_date is not how this schema represents lapsed terms
      // — see member_subscriptions.status).
      subscription: {
        plan: quarterly,
        start: addDays(today, -101),
        statusOverride: "expired",
      },
      payments: [{ method: "bank_transfer", status: "succeeded", amountMinor: 750_00, daysAgo: 101 }],
    },
    {
      firstName: "Meera",
      lastName: "Joshi",
      phone: "+919900011005",
      // Loyalty discount off the Quarterly list price — exercises
      // price_override_reason and the not-yet-confirmed UPI path together.
      subscription: {
        plan: quarterly,
        start: addDays(today, -40),
        agreedPriceMinor: 650_00,
        priceOverrideReason: "Loyalty renewal discount",
      },
      payments: [{ method: "upi", status: "pending_confirmation", amountMinor: 650_00, daysAgo: 40 }],
    },
    {
      firstName: "Sanjay",
      lastName: "Pillai",
      phone: "+919900011006",
      subscription: { plan: annual, start: addDays(today, -65) },
      payments: [
        { method: "cheque", status: "succeeded", amountMinor: 2400_00, daysAgo: 65 },
        { method: "cash", status: "succeeded", amountMinor: 1500_00, daysAgo: 66, label: "joining fee" },
      ],
    },
    {
      firstName: "Vikram",
      lastName: "Nair",
      phone: "+919900011007",
      // Fully custom membership — no catalogue plan_id at all.
      subscription: {
        custom: { name: "Personal training package", durationDays: 60 },
        start: addDays(today, -5),
        agreedPriceMinor: 600_00,
      },
      payments: [{ method: "card", status: "succeeded", amountMinor: 600_00, daysAgo: 5 }],
    },
    {
      firstName: "Neha",
      lastName: "Gupta",
      phone: "+919900011008",
      // No subscription, no payment — a freshly added member who hasn't
      // bought a membership yet ("No plan" status).
      subscription: null,
      payments: [],
    },
  ];

  for (const spec of members) {
    const { data: existing, error: findError } = await supabase
      .from("members")
      .select("id")
      .eq("organization_id", org.id)
      .eq("phone_e164", spec.phone)
      .is("deleted_at", null)
      .maybeSingle();
    if (findError) throw findError;
    if (existing) {
      console.log(`skip (already exists): ${spec.firstName} ${spec.lastName}`);
      continue;
    }

    const { data: member, error: memberError } = await supabase
      .from("members")
      .insert({
        organization_id: org.id,
        branch_id: branch.id,
        first_name: spec.firstName,
        last_name: spec.lastName,
        phone_e164: spec.phone,
      })
      .select()
      .single();
    if (memberError) throw memberError;

    let subscription = null;
    if (spec.subscription) {
      const sub = spec.subscription;
      const startIso = isoDate(sub.start);
      const durationDays = sub.custom ? sub.custom.durationDays : sub.plan.duration_days;
      const listPriceMinor = sub.custom ? sub.agreedPriceMinor : sub.plan.list_price_minor;
      const agreedPriceMinor = sub.agreedPriceMinor ?? listPriceMinor;

      // migration 0067 — every term belongs to a group; a catalogue plan
      // already carries its own, a custom membership falls back to the
      // gym's own "General" default (same resolution the app itself uses).
      const groupId = sub.custom
        ? (
            await supabase.rpc("resolve_plan_group_id", {
              p_organization_id: org.id,
              p_gym_id: branch.gym_id,
              p_group_id: null,
            })
          ).data
        : sub.plan.group_id;

      const { data, error } = await supabase
        .from("member_subscriptions")
        .insert({
          organization_id: org.id,
          member_id: member.id,
          branch_id: branch.id,
          plan_id: sub.custom ? null : sub.plan.id,
          plan_name_snapshot: sub.custom ? sub.custom.name : sub.plan.name,
          start_date: startIso,
          end_date: endDateFor(startIso, durationDays),
          status: sub.statusOverride ?? "active",
          agreed_price_minor: agreedPriceMinor,
          list_price_minor: listPriceMinor,
          currency: "INR",
          price_override_reason: sub.priceOverrideReason ?? null,
          group_id: groupId,
        })
        .select()
        .single();
      if (error) throw error;
      subscription = data;
    }

    for (const p of spec.payments) {
      const paidAt = addDays(today, -p.daysAgo).toISOString();
      // audit M-2: a cancelled (rejected) payment gets rejected_by/at, not
      // confirmed_by/at — those are reserved for an actual confirmation.
      const isConfirmed = p.method === "upi" && p.status === "succeeded";
      const isRejected = p.method === "upi" && p.status === "cancelled";
      const { error } = await supabase.from("payments").insert({
        organization_id: org.id,
        branch_id: branch.id,
        member_id: member.id,
        subscription_id: subscription?.id ?? null,
        amount_minor: p.amountMinor,
        currency: "INR",
        method: p.method,
        status: p.status,
        paid_at: paidAt,
        recorded_by: owner.id,
        confirmed_by: isConfirmed ? owner.id : null,
        confirmed_at: isConfirmed ? paidAt : null,
        rejected_by: isRejected ? owner.id : null,
        rejected_at: isRejected ? paidAt : null,
      });
      if (error) throw error;
    }

    console.log(`created: ${spec.firstName} ${spec.lastName} (${spec.payments.length} payment${spec.payments.length === 1 ? "" : "s"})`);
  }

  console.log("\nDone. Refresh the dashboard to see the new members.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
