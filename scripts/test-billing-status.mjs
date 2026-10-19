/**
 * What the dashboard tells a gym owner about their own MyFitDesk account.
 *
 * Run: `npm run test:billing-status`
 *
 * The header pill and the dashboard banner are the only places most owners
 * ever read their subscription state, so wording it wrong is not cosmetic:
 * "Renews 24 Sep" on a cancelled plan is a promise the product will not
 * keep, and a banner that nags a healthy gym is the reason banners get
 * ignored by the ones that matter.
 *
 * Both presenters are pure — they only word what `resolveBillingAccess`
 * already decided — so the whole lifecycle can be walked here without a
 * database, a clock or a browser. Dates are asserted in Asia/Kolkata
 * specifically: a `timestamptz` formatted in the server's zone puts an IST
 * gym a day out for the last 5½ hours of every day, which is the exact bug
 * class P0.1 fixed everywhere else in this app.
 */
import assert from "node:assert/strict";
import {
  resolveBillingAccess,
  billingStatusPill,
  billingNotice,
  formatBillingDate,
} from "@/features/billing/access";

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, error });
  }
}

const IST = "Asia/Kolkata";
const NOW = new Date("2026-09-10T06:00:00Z"); // 11:30 IST, mid-morning.
const DAY_MS = 24 * 60 * 60 * 1000;

/** A subscription row ending `days` from NOW. */
function sub(status, days, graceDays = 3) {
  return {
    status,
    current_period_end: new Date(NOW.getTime() + days * DAY_MS).toISOString(),
    grace_days: graceDays,
  };
}

const pillFor = (row) => billingStatusPill(resolveBillingAccess(row, NOW), IST);
const noticeFor = (row) => billingNotice(resolveBillingAccess(row, NOW), IST);

// ── The lifecycle, in order ──────────────────────────────────────────────

test("trial with room to spare is quiet, and says how long is left", () => {
  const pill = pillFor(sub("trialing", 12));
  assert.equal(pill.tone, "neutral");
  assert.equal(pill.label, "Trial");
  assert.equal(pill.detail, "12 days left");
  assert.equal(pill.short, "Trial · 12d");
  assert.equal(noticeFor(sub("trialing", 12)), null, "no banner 12 days out");
});

test("trial ending soon gets noticeable — and a banner with a CTA", () => {
  const pill = pillFor(sub("trialing", 3));
  assert.equal(pill.tone, "warn", "3 days out should be warn, not stop");
  assert.equal(pill.detail, "3 days left");

  const notice = noticeFor(sub("trialing", 3));
  assert.equal(notice.title, "Your trial ends in 3 days");
  assert.equal(notice.ctaLabel, "View plans");
  assert.match(notice.message, /Upgrade your plan/);
});

test("trial with one day left says 'day', not 'days'", () => {
  assert.equal(pillFor(sub("trialing", 1)).detail, "1 day left");
  assert.equal(noticeFor(sub("trialing", 1)).title, "Your trial ends in 1 day");
});

test("trial ending within hours reads as ending today, never '0 days left'", () => {
  // 4 hours out. daysUntilExpiry ceils to 1, so the pill must not be
  // allowed to render a bare number here without checking. 1 day is inside
  // the 0–2-day urgent tier, so this is also the sharpest "stop" tone, not
  // just a quiet warning.
  const hours = { status: "trialing", current_period_end: new Date(NOW.getTime() + 4 * 3600_000).toISOString(), grace_days: 3 };
  const pill = pillFor(hours);
  assert.equal(pill.tone, "stop");
  assert.ok(!/0 day/.test(pill.detail), `never "0 days": got ${pill.detail}`);
});

test("trial urgency is three tiers, not two: healthy / warning (3–7d) / urgent (0–2d)", () => {
  assert.equal(pillFor(sub("trialing", 8)).tone, "neutral", "8 days out is still healthy");
  assert.equal(pillFor(sub("trialing", 7)).tone, "warn", "7 days out crosses into warning");
  assert.equal(pillFor(sub("trialing", 3)).tone, "warn", "3 days out is still just a warning");
  assert.equal(pillFor(sub("trialing", 2)).tone, "stop", "2 days out is urgent");
  assert.equal(pillFor(sub("trialing", 0)).tone, "stop", "ending today is urgent");
});

test("expired trial is Expired, not Trial — grace does not soften it", () => {
  const pill = pillFor(sub("trialing", -1)); // 1 day past, inside 3-day grace
  assert.equal(pill.label, "Expired");
  assert.equal(pill.detail, "Renew now");
  assert.equal(pill.tone, "stop");
});

test("paid and healthy: quiet pill, renewal date, and NO banner", () => {
  const pill = pillFor(sub("active", 21));
  assert.equal(pill.tone, "neutral");
  assert.equal(pill.label, "Active");
  assert.equal(pill.detail, "Renews 1 Oct");
  assert.equal(pill.short, "Active", "short form drops the date, keeps the state");
  assert.equal(noticeFor(sub("active", 21)), null, "a healthy account is never nagged");
});

test("paid renewal approaching warns and asks for action", () => {
  const pill = pillFor(sub("active", 5));
  assert.equal(pill.tone, "warn");
  assert.equal(pill.detail, "Renews 15 Sep");

  const notice = noticeFor(sub("active", 5));
  assert.equal(notice.title, "Your subscription renews in 5 days");
  assert.equal(notice.ctaLabel, "Renew subscription");
});

test("cancelled but still inside the paid period never says 'Renews'", () => {
  const pill = pillFor(sub("cancelled", 20));
  assert.equal(pill.label, "Cancelled");
  assert.equal(pill.detail, "Ends 30 Sep");
  assert.ok(!/Renew/.test(pill.detail), "a cancelled plan does not renew");
  assert.match(pill.title, /will not renew/);
  // Still fully usable — the pill must not imply otherwise.
  assert.equal(resolveBillingAccess(sub("cancelled", 20), NOW).canWrite, true);
});

test("cancelled and running out gets its own banner, not the renewal one", () => {
  const notice = noticeFor(sub("cancelled", 4));
  assert.equal(notice.title, "Your subscription ends in 4 days");
  assert.match(notice.message, /won't renew/);
  assert.equal(notice.ctaLabel, "Renew subscription");
});

test("expired paid subscription: prominent, actionable, both surfaces", () => {
  const pill = pillFor(sub("active", -10, 3)); // past grace → read_only
  assert.equal(pill.tone, "stop");
  assert.equal(pill.label, "Expired");
  assert.equal(pill.detail, "Renew now");
  assert.equal(pill.short, "Expired");

  const access = resolveBillingAccess(sub("active", -10, 3), NOW);
  assert.equal(access.state, "read_only");
  assert.equal(access.canWrite, false);

  const notice = billingNotice(access, IST);
  assert.equal(notice.tone, "stop");
  assert.equal(notice.title, "Your subscription has expired");
  assert.equal(notice.ctaLabel, "Renew subscription");
  assert.match(notice.message, /Nothing has been deleted/);
});

test("grace: expired to the owner, but the banner says access remains", () => {
  const access = resolveBillingAccess(sub("active", -1, 3), NOW);
  assert.equal(access.state, "grace");
  assert.equal(access.canWrite, true, "an owner mid-shift is never stopped");

  assert.equal(billingStatusPill(access, IST).label, "Expired");
  const notice = billingNotice(access, IST);
  assert.match(notice.message, /full access left before the dashboard becomes read-only/);
});

// ── Edge cases ───────────────────────────────────────────────────────────

test("no subscription row at all: 'Active', no invented date, no banner", () => {
  const access = resolveBillingAccess(null, NOW);
  const pill = billingStatusPill(access, IST);
  assert.equal(pill.label, "Active");
  assert.equal(pill.detail, null, "must not fabricate a renewal date");
  assert.equal(pill.status ?? access.status, null);
  assert.equal(billingNotice(access, IST), null);
  assert.equal(access.canWrite, true, "degrades open");
});

test("unparseable period end degrades open and shows no date", () => {
  const access = resolveBillingAccess(
    { status: "active", current_period_end: "not-a-date", grace_days: 3 },
    NOW,
  );
  assert.equal(access.canWrite, true);
  assert.equal(billingStatusPill(access, IST).detail, null);
  assert.equal(billingNotice(access, IST), null);
});

test("status is carried through so cancelled is distinguishable at all", () => {
  assert.equal(resolveBillingAccess(sub("cancelled", 20), NOW).status, "cancelled");
  assert.equal(resolveBillingAccess(sub("trialing", 5), NOW).status, "trialing");
  assert.equal(resolveBillingAccess(sub("active", 5), NOW).status, "active");
});

test("zero grace days: expiry means read-only immediately", () => {
  const access = resolveBillingAccess(sub("active", -0.5, 0), NOW);
  assert.equal(access.state, "read_only");
  assert.equal(billingStatusPill(access, IST).tone, "stop");
});

test("dates render in the GYM's timezone, not the server's", () => {
  // 2026-09-24T19:00Z is already 25 Sep in IST. Formatting in UTC — which
  // is what a bare toLocaleDateString does on Vercel — would say 24 Sep.
  const lateEvening = new Date("2026-09-24T19:00:00Z");
  assert.equal(formatBillingDate(lateEvening, IST), "25 Sep");
  assert.equal(formatBillingDate(lateEvening, "UTC"), "24 Sep");
});

test("a period ending in a later year keeps its year", () => {
  assert.equal(formatBillingDate(new Date("2027-03-04T06:00:00Z"), IST), "4 Mar 2027");
  assert.equal(formatBillingDate(new Date("2026-03-04T06:00:00Z"), IST), "4 Mar");
});

test("the short form never gets long enough to break a phone header", () => {
  for (const row of [sub("trialing", 100), sub("active", 400), sub("cancelled", 9), sub("active", -30)]) {
    const { short } = pillFor(row);
    assert.ok(short.length <= 13, `short form too long: "${short}"`);
  }
});

test("every state produces a non-empty tooltip sentence", () => {
  const rows = [null, sub("trialing", 5), sub("active", 30), sub("cancelled", 5), sub("active", -30)];
  for (const row of rows) {
    const { title } = billingStatusPill(resolveBillingAccess(row, NOW), IST);
    assert.ok(title.length > 10 && title.endsWith("."), `weak tooltip: "${title}"`);
  }
});

test("the banner only ever appears when there is something to do", () => {
  // The whole point of req 3: a healthy account gets no banner.
  for (const days of [8, 15, 30, 90, 365]) {
    assert.equal(noticeFor(sub("active", days)), null, `banner at ${days} days out`);
    assert.equal(noticeFor(sub("trialing", days)), null, `trial banner at ${days} days out`);
  }
  // ...and always when there is.
  for (const row of [sub("trialing", 2), sub("active", 3), sub("cancelled", 3), sub("active", -1), sub("active", -30)]) {
    assert.ok(noticeFor(row), "expected a banner");
  }
});

// ── A plan that is already bought and waiting ─────────────────────────────

/** The same row with a purchased plan queued behind it. */
const withUpcoming = (row) => ({ ...row, pending_package_id: "11111111-1111-4111-8111-111111111111" });

test("a queued next plan silences the renewal banner for an active, a trial and a cancelled plan", () => {
  for (const row of [sub("active", 5), sub("trialing", 5), sub("cancelled", 5), sub("active", 1)]) {
    assert.ok(noticeFor(row), "without a queued plan there is a banner");
    assert.equal(noticeFor(withUpcoming(row)), null, "with a queued plan there is none");
  }
});

test("a queued next plan never hides an expired account's notice", () => {
  assert.ok(noticeFor(withUpcoming(sub("active", -1))), "grace");
  assert.ok(noticeFor(withUpcoming(sub("active", -30))), "read only");
});

test("the pill stops asking for a renewal when the next plan is queued", () => {
  const pill = pillFor(withUpcoming(sub("active", 4)));
  assert.equal(pill.tone, "neutral");
  assert.match(pill.detail, /^Next plan /);
  assert.match(pill.title, /next plan is already scheduled/i);
  assert.equal(pillFor(withUpcoming(sub("trialing", 1))).tone, "neutral");
  assert.equal(pillFor(sub("trialing", 1)).tone, "stop", "unchanged without a queued plan");
});

test("hasUpcomingPlan follows pending_package_id", () => {
  assert.equal(resolveBillingAccess(sub("active", 10), NOW).hasUpcomingPlan, false);
  assert.equal(resolveBillingAccess(withUpcoming(sub("active", 10)), NOW).hasUpcomingPlan, true);
  assert.equal(resolveBillingAccess(null, NOW).hasUpcomingPlan, false);
});

// ── Report ───────────────────────────────────────────────────────────────

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`\n✗ ${name}\n  ${error.message}`);
  }
  console.error(`\n${passed}/${passed + failures.length} billing-status tests passed`);
  process.exit(1);
}
console.log(`\n${passed}/${passed} billing-status tests passed`);
