// What happens after "Add member" when face / fingerprint enrollment was switched on.
// Run: node --experimental-strip-types --import ./scripts/test-server-hooks.mjs scripts/test-start-enrollment.mjs
import assert from "node:assert/strict";
import { startEnrollment } from "@/features/smart-access/start-enrollment";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const dev = (id, over = {}) => ({ id, label: `Device ${id}`, branchName: "Main", sameBranch: true, online: true, ...over });
const panel = (over = {}) => ({
  enrollmentId: null,
  credentials: { face: { status: "none", enrolledAt: null }, fingerprint: { status: "none", enrolledAt: null } },
  devices: [dev("d1")],
  commands: [],
  ...over,
});
function fakeApi({ initial = panel(), failOn = null, throwOn = null, syncing = false } = {}) {
  const calls = [];
  return {
    calls,
    api: {
      async panel(memberId) {
        calls.push(["panel", memberId]);
        if (throwOn === "panel") throw new Error("offline");
        return { error: null, panel: initial };
      },
      async request(memberId, credential, deviceId) {
        calls.push(["request", memberId, credential, deviceId]);
        if (throwOn === credential) throw new Error("offline");
        if (syncing) return { error: null, notice: "Reading the users on the device first.", panel: initial };
        if (failOn === credential) return { error: "The device is busy." };
        return { error: null, panel: panel({ enrollmentId: "1", commands: [{ id: "c", kind: `enroll_${credential}`, status: "queued", credential }] }) };
      },
    },
  };
}

await test("nothing switched on: only the panel is fetched, nothing is requested", async () => {
  const { api, calls } = fakeApi();
  const result = await startEnrollment(api, "m1", []);
  assert.deepEqual(calls, [["panel", "m1"]]);
  assert.equal(result.note, null);
  assert.equal(result.panel.devices.length, 1);
});

await test("face only: one request to the default device, and the latest panel is returned", async () => {
  const { api, calls } = fakeApi();
  const result = await startEnrollment(api, "m1", ["face"]);
  assert.deepEqual(calls, [["panel", "m1"], ["request", "m1", "face", "d1"]]);
  assert.equal(result.panel.enrollmentId, "1");
  assert.equal(result.note, null);
});

await test("both: face first, then fingerprint, on the same device", async () => {
  const { api, calls } = fakeApi();
  await startEnrollment(api, "m1", ["face", "fingerprint"]);
  assert.deepEqual(calls.slice(1), [["request", "m1", "face", "d1"], ["request", "m1", "fingerprint", "d1"]]);
});

await test("the device in the member's own branch, and an online one, is preferred", async () => {
  const initial = panel({ devices: [dev("far", { sameBranch: false }), dev("off", { online: false }), dev("near")] });
  const { api, calls } = fakeApi({ initial });
  await startEnrollment(api, "m1", ["face"]);
  assert.equal(calls[1][3], "near");
});

await test("no device linked: nothing is requested and the note says what to do", async () => {
  const { api, calls } = fakeApi({ initial: panel({ devices: [] }) });
  const result = await startEnrollment(api, "m1", ["face"]);
  assert.deepEqual(calls, [["panel", "m1"]]);
  assert.match(result.note, /No device is linked to this branch/);
  assert.equal(result.panel.devices.length, 0);
});

await test("one refusal is reported by name and the other credential still goes ahead", async () => {
  const { api, calls } = fakeApi({ failOn: "face" });
  const result = await startEnrollment(api, "m1", ["face", "fingerprint"]);
  assert.equal(calls.filter((c) => c[0] === "request").length, 2);
  assert.equal(result.note, "Face: The device is busy.");
  assert.equal(result.panel.commands[0].credential, "fingerprint");
});

await test("a network failure never throws and says where to retry", async () => {
  for (const throwOn of ["panel", "face"]) {
    const { api } = fakeApi({ throwOn });
    const result = await startEnrollment(api, "m1", ["face"]);
    assert.equal(result.panel, null);
    assert.match(result.note, /start it from the member's profile/);
  }
});

await test("a device whose users are still being read: nothing is reported as a problem and both credentials are left waiting", async () => {
  const { api, calls } = fakeApi({ syncing: true });
  const result = await startEnrollment(api, "m1", ["face", "fingerprint"]);
  assert.equal(result.note, null);
  assert.deepEqual(result.waiting, ["face", "fingerprint"]);
  assert.equal(calls.filter((c) => c[0] === "request").length, 2);
  assert.ok(result.panel);
});

await test("only the credential that is waiting is retried; an ordinary refusal on the other is still reported", async () => {
  const api = {
    async panel() { return { error: null, panel: panel() }; },
    async request(_m, credential) {
      return credential === "face" ? { error: null, notice: "Reading.", panel: panel() } : { error: "The device is busy." };
    },
  };
  const result = await startEnrollment(api, "m1", ["face", "fingerprint"]);
  assert.deepEqual(result.waiting, ["face"]);
  assert.equal(result.note, "Fingerprint: The device is busy.");
});

console.log(`\n${checks} checks passed`);
