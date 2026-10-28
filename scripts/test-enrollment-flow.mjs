// The rules behind the Enroll screen: step statuses, the summary and the wording.
// Run: node --experimental-strip-types --import ./scripts/test-server-hooks.mjs scripts/test-enrollment-flow.mjs
import assert from "node:assert/strict";
import {
  defaultSelection,
  initialTracked,
  outcomeText,
  stepChipLabel,
  stepStatus,
  summarize,
} from "@/features/smart-access/enrollment-flow";

let checks = 0;
function test(name, run) {
  run();
  checks++;
  console.log(`PASS ${name}`);
}

const view = (tone, over = {}) => ({ headline: "x", detail: null, tone, busy: tone === "busy", action: null, cancelCommandId: null, ...over });
const input = (over = {}) => ({ view: view("idle"), credentialStatus: "none", reading: false, starting: false, skipped: false, ...over });

test("skipped wins over everything else", () => {
  assert.equal(stepStatus(input({ skipped: true, starting: true, view: view("ok") })), "skipped");
});

test("a request still being sent is 'starting', even if the old state was enrolled", () => {
  assert.equal(stepStatus(input({ starting: true, credentialStatus: "enrolled", view: view("ok") })), "starting");
});

test("waiting on the device read is 'reading'", () => {
  assert.equal(stepStatus(input({ reading: true, view: view("busy") })), "reading");
});

test("tones map to completed, failed and stopped", () => {
  assert.equal(stepStatus(input({ view: view("ok"), credentialStatus: "enrolled" })), "completed");
  assert.equal(stepStatus(input({ view: view("bad"), credentialStatus: "failed" })), "failed");
  assert.equal(stepStatus(input({ view: view("idle") })), "stopped");
});

test("busy is active only once the device is asking for or saving the scan", () => {
  assert.equal(stepStatus(input({ view: view("busy"), credentialStatus: "pending" })), "queued");
  assert.equal(stepStatus(input({ view: view("busy"), credentialStatus: "awaiting_device" })), "active");
  assert.equal(stepStatus(input({ view: view("busy"), credentialStatus: "installing" })), "active");
  assert.equal(stepStatus(input({ view: view("busy"), credentialStatus: "none" })), "queued");
});

test("chip labels", () => {
  assert.equal(stepChipLabel("completed", view("ok")), "Completed");
  assert.equal(stepChipLabel("active", view("busy", { headline: "Go to the device" })), "Go to the device");
  assert.equal(stepChipLabel("queued", view("busy")), "Queued");
});

test("summary: running, needs attention and finished are exclusive", () => {
  assert.deepEqual(summarize(["completed", "active", "queued"]), { total: 3, completed: 1, running: true, needsAttention: false, finished: false, allCompleted: false });
  assert.equal(summarize(["completed", "failed"]).needsAttention, true);
  assert.equal(summarize(["completed", "failed"]).finished, false);
  assert.equal(summarize(["completed", "skipped"]).finished, true);
  assert.equal(summarize(["completed", "skipped"]).allCompleted, false);
  assert.equal(summarize(["completed", "completed"]).allCompleted, true);
});

test("summary: nothing tracked is never 'finished'", () => {
  assert.equal(summarize([]).finished, false);
});

test("a skipped failure no longer blocks finishing", () => {
  assert.equal(summarize(["completed", "skipped"]).needsAttention, false);
});

test("outcome wording", () => {
  assert.equal(outcomeText("Uffat", [{ key: "face", status: "completed" }, { key: "fingerprint", status: "completed" }]).detail, "Uffat can now check in with face and fingerprint.");
  const partly = outcomeText("Uffat", [{ key: "face", status: "completed" }, { key: "card", status: "skipped" }]);
  assert.equal(partly.title, "Device access partly set up");
  assert.match(partly.detail, /RFID card can be added any time/);
  assert.equal(outcomeText("Uffat", [{ key: "face", status: "skipped" }]).title, "Nothing enrolled yet");
});

test("default selection offers what the device does not hold", () => {
  const creds = { face: { status: "enrolled" }, fingerprint: { status: "none" }, card: { status: "failed" } };
  assert.deepEqual(defaultSelection(creds), ["fingerprint", "card"]);
});

test("reloading picks up work already under way", () => {
  const creds = { face: { status: "installing" }, fingerprint: { status: "enrolled" }, card: { status: "pending" } };
  assert.deepEqual(initialTracked(creds), ["face", "card"]);
});

console.log(`\n${checks} checks passed`);
