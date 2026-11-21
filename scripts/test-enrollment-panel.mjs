// What the "Device enrollment" panel says and allows (Smart Access Phase 2B).
// Pure rules only; the database side is scripts/test-biometric-enrollment-db.mjs.
// Run: node --experimental-strip-types --import ./scripts/test-server-hooks.mjs scripts/test-enrollment-panel.mjs
import assert from "node:assert/strict";
import {
  credentialInfo,
  credentialOfKind,
  credentialView,
  EMPTY_ENROLLMENT_PANEL,
  candidateNote,
  formatSeenAt,
  enrollmentErrorMessage,
  formatEnrolledDate,
  needsPolling,
  parseCredentialStatus,
  pickDevice,
  withDeviceStatus,
  DEVICE_OFFLINE_MESSAGE,
} from "@/features/smart-access/enrollment-panel";

let checks = 0;
function test(name, run) {
  run();
  checks++;
  console.log(`PASS ${name}`);
}

const TZ = "Asia/Kolkata";
const view = (key, status, extra = {}) =>
  credentialView(key, { status, enrolledAt: extra.enrolledAt ?? null }, { canAct: extra.canAct ?? true, timeZone: TZ, commands: extra.commands });

test("not enrolled: offers to enroll, names the credential in the button", () => {
  const v = view("face", "none");
  assert.equal(v.headline, "Not enrolled");
  assert.deepEqual(v.action, { kind: "enroll", label: "Enroll face" });
  assert.equal(v.busy, false);
  assert.equal(view("fingerprint", "none").action.label, "Enroll fingerprint");
  assert.equal(view("card", "none").action.label, "Enroll RFID card");
});

test("pending: waiting for the device, cancellable only while it is still queued", () => {
  const withQueued = view("face", "pending", { commands: [{ id: "c1", kind: "enroll_face", status: "queued", credential: "face" }] });
  assert.equal(withQueued.headline, "Waiting for the device");
  assert.equal(withQueued.busy, true);
  assert.equal(withQueued.action, null, "no second request while one is waiting");
  assert.equal(withQueued.cancelCommandId, "c1");
  const wrongCredential = view("face", "pending", { commands: [{ id: "c2", kind: "enroll_fingerprint", status: "queued", credential: "fingerprint" }] });
  assert.equal(wrongCredential.cancelCommandId, null, "another credential's command is not offered");
});

test("awaiting the device: tells the person to go to it, with advice for that credential, and cannot be cancelled", () => {
  const face = view("face", "awaiting_device", { commands: [{ id: "c1", kind: "enroll_face", status: "sent", credential: "face" }] });
  assert.equal(face.headline, "Go to the device");
  assert.match(face.detail, /Look at the device screen/);
  assert.equal(face.cancelCommandId, null, "once the device has it, it cannot be withdrawn");
  assert.equal(face.busy, true);
  assert.match(view("fingerprint", "awaiting_device", { commands: [{ id: "c2", kind: "enroll_fingerprint", status: "sent", credential: "fingerprint" }] }).detail, /sensor/);
});

test("enrolled: shows since when, in the gym's timezone, and offers re-enroll", () => {
  const v = view("face", "enrolled", { enrolledAt: "2026-10-21T20:00:00Z" });
  assert.equal(v.headline, "Enrolled");
  assert.equal(v.detail, "Since 22 Oct 2026", "20:00 UTC is already the 22nd in India");
  assert.deepEqual(v.action, { kind: "reenroll", label: "Re-enroll face" });
  assert.equal(v.tone, "ok");
  assert.equal(view("face", "enrolled").detail, null, "no invented date");
});

test("failed: says so plainly and offers to try again", () => {
  const v = view("fingerprint", "failed");
  assert.equal(v.headline, "Didn't work");
  assert.deepEqual(v.action, { kind: "retry", label: "Retry fingerprint enrollment" });
  assert.equal(v.tone, "bad");
});

test("a read-only viewer (trainer, or no usable device) sees the state but no buttons", () => {
  for (const status of ["none", "pending", "awaiting_device", "enrolled", "failed"]) {
    const v = view("face", status, { canAct: false, commands: [{ id: "c", kind: "enroll_face", status: "queued", credential: "face" }] });
    assert.equal(v.action, null, status);
    assert.equal(v.cancelCommandId, null, status);
  }
  assert.equal(view("face", "enrolled", { canAct: false }).headline, "Enrolled");
});

test("month names are three letters, so September never reads 'Sept'", () => {
  assert.equal(formatEnrolledDate("2026-09-03T06:00:00Z", TZ), "3 Sep 2026");
  assert.equal(formatEnrolledDate("not a date", TZ), null);
  assert.equal(formatEnrolledDate("2026-09-03T06:00:00Z", "Not/AZone"), null);
});

test("polling runs only while the device owes an answer", () => {
  const panel = (face, fingerprint) => ({
    ...EMPTY_ENROLLMENT_PANEL,
    credentials: { face: { status: face, enrolledAt: null }, fingerprint: { status: fingerprint, enrolledAt: null } },
  });
  assert.equal(needsPolling(panel("none", "none")), false);
  assert.equal(needsPolling(panel("enrolled", "failed")), false);
  assert.equal(needsPolling(panel("pending", "none")), true);
  assert.equal(needsPolling(panel("enrolled", "awaiting_device")), true);
  assert.equal(needsPolling({ ...panel("none", "none"), removalPending: true }), true);
  assert.equal(needsPolling(EMPTY_ENROLLMENT_PANEL), false);
});

test("device choice: the person's pick, else the member's branch (online first), else the first", () => {
  const devices = [
    { id: "a", label: "Other", branchName: "Second", sameBranch: false, online: true },
    { id: "b", label: "Front door", branchName: "Main", sameBranch: true, online: false },
    { id: "c", label: "Back door", branchName: "Main", sameBranch: true, online: true },
  ];
  assert.equal(pickDevice(devices, null).id, "c", "same branch and online wins");
  assert.equal(pickDevice(devices, "a").id, "a", "an explicit pick is respected");
  assert.equal(pickDevice(devices, "gone").id, "c", "a pick that is no longer offered is ignored");
  assert.equal(pickDevice(devices.slice(0, 2), null).id, "b", "same branch beats online elsewhere");
  assert.equal(pickDevice(devices.slice(0, 1), null).id, "a", "another branch's device when it is all there is");
  assert.equal(pickDevice([], null), null);
});

test("errors: the database's own wording for known cases, a generic line for everything else", () => {
  assert.equal(enrollmentErrorMessage({ code: "23505", message: "That is already waiting for the device." }), "That is already waiting for the device.");
  assert.equal(enrollmentErrorMessage({ code: "42501", message: "You cannot enroll this member." }), "You cannot enroll this member.");
  const generic = "Couldn't send that to the device. Please try again.";
  assert.equal(enrollmentErrorMessage({ code: "PGRST301", message: "JWT expired" }), generic, "an API error is never shown raw");
  assert.equal(enrollmentErrorMessage({ code: "42501" }), generic);
  assert.equal(enrollmentErrorMessage({ code: "22023", message: "x".repeat(300) }), generic);
  assert.equal(enrollmentErrorMessage(null), generic);
});

test("statuses and command kinds are parsed defensively", () => {
  assert.equal(parseCredentialStatus("enrolled"), "enrolled");
  assert.equal(parseCredentialStatus("something new"), "none");
  assert.equal(parseCredentialStatus(null), "none");
  assert.equal(credentialOfKind("enroll_face"), "face");
  assert.equal(credentialOfKind("enroll_fingerprint"), "fingerprint");
  assert.equal(credentialOfKind("enroll_card"), "card");
  assert.equal(credentialOfKind("upsert_user"), null);
});

test("a candidate number is dated by the gym clock: the time today, the date and time before", () => {
  const now = new Date("2026-10-22T06:00:00Z");
  assert.equal(formatSeenAt("2026-10-22T04:54:45Z", TZ, now), "10:24 am");
  assert.equal(formatSeenAt("2026-10-21T12:35:00Z", TZ, now), "21 Oct, 6:05 pm");
  assert.equal(formatSeenAt("2026-10-22T20:00:00Z", TZ, new Date("2026-10-22T18:31:00Z")), "1:30 am", "20:00 UTC is already the next day in IST, as is now");
  assert.equal(formatSeenAt("nonsense", TZ, now), null);
});

test("a candidate says when the device reported it and whether a face is already on file", () => {
  const now = new Date("2026-10-22T06:00:00Z");
  assert.equal(candidateNote({ enrollmentId: "137", firstSeenAt: "2026-10-22T04:54:45Z", faceEnrolled: false }, TZ, now), "Reported by the device at 10:24 am");
  assert.equal(candidateNote({ enrollmentId: "137", firstSeenAt: "2026-10-22T04:54:45Z", faceEnrolled: true }, TZ, now), "Reported by the device at 10:24 am · face on file");
  assert.equal(candidateNote({ enrollmentId: "137", firstSeenAt: "bad", faceEnrolled: false }, TZ, now), "Reported by the device");
});



test("installation: capture remains busy, historical capture is unverified", () => {
 const saving=view("face","installing",{ commands: [{ id:"c",kind:"enroll_face",status:"sent",credential:"face" }] });assert.equal(saving.busy,true);assert.match(saving.headline,/Saving/);
 const previous=view("face","unverified");assert.equal(previous.busy,false);assert.match(previous.headline,/not confirmed/);
 assert.equal(previous.action.kind,"reenroll");
 assert.equal(needsPolling({credentials:{face:{status:"installing"},fingerprint:{status:"none"}}}),true);
});

test("an unanswered scan stops spinning after two minutes and offers a retry", () => {
 const now = new Date("2026-10-27T05:00:00Z");
 const sent = { id:"c", kind:"enroll_fingerprint", status:"sent", credential:"fingerprint", sentAt:"2026-10-27T04:57:59Z" };
 const v = credentialView("fingerprint", { status:"awaiting_device", enrolledAt:null }, { canAct:true, timeZone:TZ, commands:[sent], now });
 assert.equal(v.busy, false);
 assert.equal(v.headline, "Scan timed out");
 assert.equal(v.action?.kind, "retry");
 const recent = { ...sent, sentAt:"2026-10-27T04:59:00Z" };
 assert.equal(credentialView("fingerprint", { status:"awaiting_device", enrolledAt:null }, { canAct:true, timeZone:TZ, commands:[recent], now }).busy, true);
});

test("a captured scan has its own save-confirmation deadline", () => {
 const now = new Date("2026-10-27T05:00:00Z");
 const command = { id:"c", kind:"enroll_face", status:"sent", credential:"face", sentAt:"2026-10-27T04:55:00Z", captureCompletedAt:"2026-10-27T04:59:00Z" };
 const captured = { status:"awaiting_device", enrolledAt:null };
 const saving = credentialView("face", captured, { canAct:true, timeZone:TZ, commands:[command], now });
 assert.equal(saving.headline, "Saving on the device", "a successful capture must stop asking for another scan");
 assert.equal(saving.busy, true);
 const saveTimedOut = credentialView("face", captured, { canAct:true, timeZone:TZ, commands:[{ ...command, captureCompletedAt:"2026-10-27T04:57:00Z" }], now });
 assert.equal(saveTimedOut.headline, "Save timed out");
 assert.equal(saveTimedOut.busy, false);
 assert.equal(saveTimedOut.action?.kind, "retry");
 const info = { status:"installing", enrolledAt:null };
 assert.equal(credentialView("face", info, { canAct:true, timeZone:TZ, commands:[command], now }).busy, true);
 assert.equal(credentialView("face", info, { canAct:true, timeZone:TZ, commands:[{ ...command, captureCompletedAt:"2026-10-27T04:57:00Z" }], now }).action?.kind, "retry");
});

test("RFID card registration prompts for a tap and reports physical acceptance as pending", () => {
 const waiting = view("card", "awaiting_device", { commands: [{ id:"c",kind:"enroll_card",status:"sent",credential:"card" }] });
 assert.match(waiting.detail, /Tap the RFID card/);
 const enrolled = view("card", "enrolled", { enrolledAt:"2026-10-27T05:00:00Z" });
 assert.equal(enrolled.headline, "Registered on device");
 assert.match(enrolled.detail, /Test the card at the door/);
});

test("a live device status flips only the devices that changed, and returns the same panel when nothing did", () => {
 const dev = (id, online) => ({ id, label: id, branchName: "Main", sameBranch: true, online });
 const panel = { ...EMPTY_ENROLLMENT_PANEL, devices: [dev("a", false), dev("b", true)] };
 const back = withDeviceStatus(panel, [{ id: "a", online: true }, { id: "b", online: true }]);
 assert.equal(back.devices[0].online, true);
 assert.equal(back.devices[1], panel.devices[1], "an unchanged device keeps its object");
 assert.equal(withDeviceStatus(panel, [{ id: "a", online: false }, { id: "b", online: true }]), panel, "nothing changed: same panel, no re-render");
 assert.equal(withDeviceStatus(panel, [{ id: "zzz", online: true }]), panel, "an unknown device is ignored");
 assert.equal(withDeviceStatus(panel, []), panel);
 const dropped = withDeviceStatus(panel, [{ id: "b", online: false }]);
 assert.equal(dropped.devices[1].online, false);
 assert.equal(dropped.devices[0].online, false, "a device missing from the answer keeps its last known state");
});

test("the offline message tells the person what to check", () => {
 assert.match(DEVICE_OFFLINE_MESSAGE, /powered on/);
 assert.match(DEVICE_OFFLINE_MESSAGE, /network/);
});

console.log(`\n${checks} enrollment panel checks passed`);
