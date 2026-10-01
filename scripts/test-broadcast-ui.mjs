/**
 * The rules behind the WhatsApp Broadcast workspace — audience names, which
 * templates may be sent (and the reason when not), how a message previews,
 * and how a picked date + time + timezone becomes the instant the scheduler
 * stores.
 *
 * Run: `npm run test:broadcast-ui`
 *
 * Why this is worth a suite: all of it is invisible to `tsc`, `eslint` and
 * `next build`, and the scheduling maths is exactly the kind that is right in
 * the author's own timezone and wrong in everyone else's. A gym in Dubai
 * choosing "9:00 AM" must not get a message at 9:00 AM India time.
 */
import assert from "node:assert/strict";
import {
  describeSkipReasons,
  formatMoment,
  formatShortMoment,
  formatUpdated,
  humanizeTemplateName,
  languageLabel,
  normalizeAudienceName,
  renderTemplateSegments,
  resolveSchedule,
  templateAvailability,
  templateOptionLabel,
  timeZoneChoices,
  validateAudienceName,
} from "@/features/communications/broadcast-ui";
import { zonedDateTimeToUtc } from "@/core/dates/timezone";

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

// ── audience names ──────────────────────────────────────────────────────────
const existing = [
  { id: "a", name: "Morning Batch" },
  { id: "b", name: "Festival Customers" },
];

test("a blank name is refused", () => {
  assert.ok(validateAudienceName("", existing));
  assert.ok(validateAudienceName("    ", existing));
});
test("a name made only of punctuation is refused", () => {
  assert.ok(validateAudienceName("---", existing));
  assert.ok(validateAudienceName("!!", existing));
});
test("a single character is refused, two are fine", () => {
  assert.ok(validateAudienceName("a", existing));
  assert.equal(validateAudienceName("PT", existing), null);
});
test("a name over 80 characters is refused", () => {
  assert.ok(validateAudienceName("x".repeat(81), existing));
  assert.equal(validateAudienceName("x".repeat(80), existing), null);
});
test("spaces are trimmed and collapsed before comparing", () => {
  assert.equal(normalizeAudienceName("  Morning    Batch  "), "Morning Batch");
  assert.ok(validateAudienceName("  morning   batch ", existing), "a duplicate hiding behind spacing/case is caught");
});
test("editing an audience may keep its own name", () => {
  assert.equal(validateAudienceName("Morning Batch", existing, "a"), null);
  assert.ok(validateAudienceName("Festival Customers", existing, "a"), "but not take another's");
});
test("a non-latin name is a valid name", () => {
  assert.equal(validateAudienceName("सुबह बैच", existing), null);
});

// ── template naming + availability ──────────────────────────────────────────
test("template identifiers read as plain words", () => {
  assert.equal(humanizeTemplateName("membership_expiry_reminder"), "Membership expiry reminder");
  assert.equal(humanizeTemplateName("gym-closed__notice"), "Gym closed notice");
});
test("language codes become names, unknown ones fall back", () => {
  assert.equal(languageLabel("en_US"), "English (US)");
  assert.equal(languageLabel("hi"), "Hindi");
});
test("the language is only spelled out when a template exists in several", () => {
  const en = { name: "festival_greeting", language: "en_US" };
  const hi = { name: "festival_greeting", language: "hi" };
  const other = { name: "gym_closed", language: "en_US" };
  const all = [en, hi, other];
  assert.equal(templateOptionLabel(en, all), "Festival greeting · English (US)");
  assert.equal(templateOptionLabel(other, all), "Gym closed");
});
test("only an approved, supported template can be sent", () => {
  assert.equal(templateAvailability({ status: "APPROVED", sendableByMyFitDesk: true }).canSend, true);
  assert.equal(templateAvailability({ status: "APPROVED", sendableByMyFitDesk: true }).reason, null);
});
test("an approved template with unsupported parts says why it can't be sent", () => {
  const a = templateAvailability({ status: "APPROVED", sendableByMyFitDesk: false });
  assert.equal(a.canSend, false);
  assert.ok(a.reason && a.reason.length > 20);
});
test("pending, paused, rejected, disabled and unknown statuses are all blocked with a reason", () => {
  for (const status of ["PENDING", "IN_APPEAL", "PAUSED", "REJECTED", "DISABLED", "SOMETHING_NEW"]) {
    const a = templateAvailability({ status, sendableByMyFitDesk: true });
    assert.equal(a.canSend, false, `${status} must not be sendable`);
    assert.ok(a.reason, `${status} must explain itself`);
  }
});
test("statuses use clear labels and tones", () => {
  assert.equal(templateAvailability({ status: "PAUSED", sendableByMyFitDesk: true }).label, "Paused");
  assert.equal(templateAvailability({ status: "PAUSED", sendableByMyFitDesk: true }).tone, "danger");
  assert.equal(templateAvailability({ status: "PENDING", sendableByMyFitDesk: true }).tone, "warning");
  assert.equal(templateAvailability({ status: "APPROVED", sendableByMyFitDesk: true }).tone, "success");
});

// ── preview ─────────────────────────────────────────────────────────────────
const ctx = { memberName: "Mohammad Imran", gymName: "Iron Fitness", branchName: "Main" };
const text = (segments) => segments.map((s) => (s.kind === "missing" ? `[${s.text}]` : s.text)).join("");

test("named variables fill from the member and the gym, and from what the owner typed", () => {
  const segments = renderTemplateSegments(
    { parameterFormat: "named", body: "Hi {{name}}, {{gym_name}} closes on {{closed_date}}." },
    { closed_date: "5 Oct 2026" },
    ctx,
  );
  assert.equal(text(segments), "Hi Mohammad Imran, Iron Fitness closes on 5 Oct 2026.");
  assert.ok(segments.every((s) => s.kind !== "missing"));
});
test("a variable the owner hasn't filled shows as missing, not as blank", () => {
  const segments = renderTemplateSegments({ parameterFormat: "named", body: "Closed on {{closed_date}}." }, {}, ctx);
  assert.equal(text(segments), "Closed on [closed date].");
  assert.equal(segments.filter((s) => s.kind === "missing").length, 1);
});
test("positional variables fill from the typed values", () => {
  const segments = renderTemplateSegments({ parameterFormat: "positional", body: "Code {{1}} for {{2}}" }, { 1: "ABC", 2: "" }, ctx);
  assert.equal(text(segments), "Code ABC for [variable 2]");
});
test("a body with no variables is a single plain segment", () => {
  const segments = renderTemplateSegments({ parameterFormat: "named", body: "See you at the gym." }, {}, ctx);
  assert.deepEqual(segments, [{ kind: "text", text: "See you at the gym." }]);
});
test("the same variable twice is filled twice", () => {
  const segments = renderTemplateSegments({ parameterFormat: "named", body: "{{name}}! Yes, {{name}}." }, {}, ctx);
  assert.equal(text(segments), "Mohammad Imran! Yes, Mohammad Imran.");
});
test("an empty body previews as no segments", () => {
  assert.deepEqual(renderTemplateSegments({ parameterFormat: "named", body: "" }, {}, ctx), []);
});

// ── timezone maths ──────────────────────────────────────────────────────────
test("9:00 AM in India is 03:30 UTC", () => {
  assert.equal(zonedDateTimeToUtc("2026-10-02", "09:00", "Asia/Kolkata").toISOString(), "2026-10-02T03:30:00.000Z");
});
test("the same wall-clock time in Dubai is a different instant", () => {
  assert.equal(zonedDateTimeToUtc("2026-10-02", "09:00", "Asia/Dubai").toISOString(), "2026-10-02T05:00:00.000Z");
});
test("UTC is the identity", () => {
  assert.equal(zonedDateTimeToUtc("2026-10-02", "09:00", "UTC").toISOString(), "2026-10-02T09:00:00.000Z");
});
test("a late-evening time keeps its own calendar day (7:30 PM in India is the same UTC day)", () => {
  assert.equal(zonedDateTimeToUtc("2026-10-02", "19:30", "Asia/Kolkata").toISOString(), "2026-10-02T14:00:00.000Z");
});
test("an early-morning time lands on the previous UTC day", () => {
  assert.equal(zonedDateTimeToUtc("2026-10-02", "00:15", "Asia/Kolkata").toISOString(), "2026-10-01T18:45:00.000Z");
});
test("daylight saving is respected on both sides of the change (London)", () => {
  assert.equal(zonedDateTimeToUtc("2026-07-01", "09:00", "Europe/London").toISOString(), "2026-07-01T08:00:00.000Z", "BST");
  assert.equal(zonedDateTimeToUtc("2026-12-01", "09:00", "Europe/London").toISOString(), "2026-12-01T09:00:00.000Z", "GMT");
});

// ── scheduling rules ────────────────────────────────────────────────────────
const now = new Date("2026-10-01T10:00:00.000Z"); // 3:30 PM in India

test("a future time resolves to its instant", () => {
  const r = resolveSchedule("2026-10-02", "09:00", "Asia/Kolkata", now);
  assert.equal(r.ok, true);
  assert.equal(r.instant.toISOString(), "2026-10-02T03:30:00.000Z");
});
test("a time earlier today is refused", () => {
  const r = resolveSchedule("2026-10-01", "09:00", "Asia/Kolkata", now);
  assert.equal(r.ok, false);
  assert.match(r.error, /future/);
});
test("a time later today is accepted", () => {
  assert.equal(resolveSchedule("2026-10-01", "19:00", "Asia/Kolkata", now).ok, true);
});
test("the very next minute is refused — that is what Send now is for", () => {
  assert.equal(resolveSchedule("2026-10-01", "15:30", "Asia/Kolkata", now).ok, false);
});
test("the timezone changes whether a time is in the past", () => {
  assert.equal(resolveSchedule("2026-10-01", "16:00", "Asia/Kolkata", now).ok, true);
  assert.equal(resolveSchedule("2026-10-01", "09:00", "Europe/London", now).ok, false, "9 AM London is 08:00 UTC, before 10:00 UTC");
});
test("a missing date or time is asked for, not guessed", () => {
  assert.match(resolveSchedule("", "09:00", "UTC", now).error, /date/i);
  assert.match(resolveSchedule("2026-10-02", "", "UTC", now).error, /time/i);
});
test("more than a year out is refused, matching the server", () => {
  assert.equal(resolveSchedule("2028-01-01", "09:00", "UTC", now).ok, false);
});

// ── formatting ──────────────────────────────────────────────────────────────
test("moments read as today / tomorrow / a date, in the campaign's zone", () => {
  assert.equal(formatMoment("2026-10-02T03:30:00.000Z", "Asia/Kolkata", now), "Tomorrow · 09:00 AM");
  assert.equal(formatMoment("2026-10-01T13:30:00.000Z", "Asia/Kolkata", now), "Today · 07:00 PM");
  assert.equal(formatMoment("2026-09-30T13:00:00.000Z", "Asia/Kolkata", now), "Yesterday · 06:30 PM");
  assert.equal(formatMoment("2026-09-12T13:00:00.000Z", "Asia/Kolkata", now), "12 Sep 2026 · 06:30 PM");
});
test("'tomorrow' follows the zone, not UTC (00:15 IST is still the previous UTC day)", () => {
  assert.equal(formatMoment("2026-10-01T18:45:00.000Z", "Asia/Kolkata", now), "Tomorrow · 12:15 AM");
});
test("September is three letters, never 'Sept'", () => {
  assert.ok(!formatMoment("2026-09-03T13:00:00.000Z", "Asia/Kolkata", now).includes("Sept"));
  assert.equal(formatShortMoment(new Date("2026-10-02T03:30:00.000Z"), "Asia/Kolkata"), "2 Oct · 09:00 AM");
});
test("'updated' reads today / yesterday / a short date", () => {
  assert.equal(formatUpdated("2026-10-01T02:00:00.000Z", "Asia/Kolkata", now), "Updated today");
  assert.equal(formatUpdated("2026-09-30T08:00:00.000Z", "Asia/Kolkata", now), "Updated yesterday");
  assert.equal(formatUpdated("2026-09-29T08:00:00.000Z", "Asia/Kolkata", now), "Updated 29 Sep");
  assert.equal(formatUpdated("2025-12-29T08:00:00.000Z", "Asia/Kolkata", now), "Updated 29 Dec 2025");
});
test("skip reasons list only what applies", () => {
  assert.deepEqual(describeSkipReasons({ optedOut: 0, noNumber: 0, inactive: 0 }), []);
  assert.deepEqual(describeSkipReasons({ optedOut: 2, noNumber: 1, inactive: 0 }), [
    "2 opted out of WhatsApp",
    "1 without a mobile number",
  ]);
});
test("the gym's own timezone is offered first, once", () => {
  const zones = timeZoneChoices("Asia/Dubai");
  assert.equal(zones[0], "Asia/Dubai");
  assert.equal(zones.filter((z) => z === "Asia/Dubai").length, 1);
  assert.equal(timeZoneChoices("Asia/Kolkata")[0], "Asia/Kolkata");
  assert.equal(timeZoneChoices("Asia/Kolkata").filter((z) => z === "Asia/Kolkata").length, 1);
});

if (failures.length > 0) {
  for (const { name, error } of failures) {
    console.error(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${passed}/${passed} passed`);
