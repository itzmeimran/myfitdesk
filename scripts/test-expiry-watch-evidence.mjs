import assert from "node:assert/strict";
import {
  strongerExpiryReminderEvidence,
  summarizeExpiryReminderEvidence,
  trackedReminderStatusToEvidence,
  whatsappStatusToExpiryEvidence,
} from "../src/features/expiry-watch/evidence.ts";

const today = "2026-11-20";
const summary = summarizeExpiryReminderEvidence(
  [
    { subscriptionId: "opened", evidence: "opened", localDate: today },
    { subscriptionId: "failed", evidence: "failed", localDate: today },
    { subscriptionId: "queued", evidence: "failed", localDate: today },
    { subscriptionId: "queued", evidence: "queued", localDate: today },
    { subscriptionId: "sent", evidence: "opened", localDate: today },
    { subscriptionId: "sent", evidence: "sent", localDate: today },
    { subscriptionId: "delivered", evidence: "sent", localDate: today },
    { subscriptionId: "delivered", evidence: "delivered", localDate: today },
    { subscriptionId: "prior", evidence: "delivered", localDate: "2026-11-19" },
    { subscriptionId: "latest-failed", evidence: "delivered", localDate: "2026-11-18" },
    { subscriptionId: "latest-failed", evidence: "failed", localDate: "2026-11-19" },
  ],
  today,
);

assert.deepEqual(summary.get("opened"), { today: "opened", ever: "opened" });
assert.deepEqual(summary.get("failed"), { today: "failed", ever: "failed" });
assert.deepEqual(summary.get("queued"), { today: "queued", ever: "queued" });
assert.deepEqual(summary.get("sent"), { today: "sent", ever: "sent" });
assert.deepEqual(summary.get("delivered"), { today: "delivered", ever: "delivered" });
assert.deepEqual(summary.get("prior"), { today: "none", ever: "delivered" });
assert.deepEqual(summary.get("latest-failed"), { today: "none", ever: "failed" });

assert.equal(whatsappStatusToExpiryEvidence("processing"), "queued");
assert.equal(whatsappStatusToExpiryEvidence("read"), "delivered");
assert.equal(whatsappStatusToExpiryEvidence("failed"), "failed");
assert.equal(whatsappStatusToExpiryEvidence("skipped"), null);
assert.equal(trackedReminderStatusToEvidence("manual_sent"), "sent");
assert.equal(trackedReminderStatusToEvidence("accepted"), "queued");
assert.equal(trackedReminderStatusToEvidence("pending"), null);
assert.equal(strongerExpiryReminderEvidence("failed", "opened"), "opened");
assert.equal(strongerExpiryReminderEvidence("sent", "failed"), "sent");

console.log("expiry-watch evidence: 16/16 checks passed");
