// The "Device IDs not linked to anyone" list: row parsing and wording.
// Run: node --experimental-strip-types --import ./scripts/test-server-hooks.mjs scripts/test-unassigned-ids.mjs
import assert from "node:assert/strict";
import { deviceShortName, linkedMessage, parseUnassignedRows, unassignedNote } from "@/features/smart-access/unassigned-ids";

let checks = 0;
function test(name, run) {
  run();
  checks++;
  console.log(`PASS ${name}`);
}
const TZ = "Asia/Kolkata";
const row = (over = {}) => ({
  enrollment_id: "9001",
  source: "discovered",
  origin_device_serial: "NYU7252101091",
  created_at: "2026-10-22T02:00:00Z",
  face_status: "none",
  ...over,
});

test("rows are parsed, with an unknown source treated as discovered", () => {
  const [a, b] = parseUnassignedRows([row(), row({ enrollment_id: "9002", source: "weird", face_status: "enrolled" })]);
  assert.deepEqual(a, { enrollmentId: "9001", source: "discovered", deviceSerial: "NYU7252101091", firstSeenAt: "2026-10-22T02:00:00Z", faceEnrolled: false });
  assert.equal(b.source, "discovered");
  assert.equal(b.faceEnrolled, true);
});

test("no rows, null or undefined all give an empty list", () => {
  assert.deepEqual(parseUnassignedRows([]), []);
  assert.deepEqual(parseUnassignedRows(null), []);
  assert.deepEqual(parseUnassignedRows(undefined), []);
});

test("the device is named by its last four characters, never the whole serial", () => {
  assert.equal(deviceShortName("NYU7252101091"), "Device 1091");
  assert.equal(deviceShortName(null), null);
  const note = unassignedNote(parseUnassignedRows([row()])[0], TZ);
  assert.ok(note.includes("Device 1091"));
  assert.ok(!note.includes("NYU7252101091"));
});

test("a discovered ID says a device reported it, with the date in the gym timezone", () => {
  const note = unassignedNote(parseUnassignedRows([row()])[0], TZ);
  assert.equal(note, "Device 1091 reported this ID on 22 Oct 2026. It isn't linked to a member.");
  const late = unassignedNote(parseUnassignedRows([row({ created_at: "2026-10-21T20:00:00Z" })])[0], TZ);
  assert.ok(late.includes("22 Oct 2026"), "20:00 UTC is 01:30 the next day in IST");
});

test("without a device the wording still reads", () => {
  const note = unassignedNote(parseUnassignedRows([row({ origin_device_serial: null })])[0], TZ);
  assert.ok(note.startsWith("A device reported this ID"));
});

test("allocated and manual IDs explain that their member was unlinked", () => {
  assert.equal(
    unassignedNote(parseUnassignedRows([row({ source: "allocated" })])[0], TZ),
    "MyFitDesk created this ID on 22 Oct 2026. Its member has been unlinked.",
  );
  assert.ok(unassignedNote(parseUnassignedRows([row({ source: "manual" })])[0], TZ).includes("has since been unlinked"));
});

test("a bad date does not break the sentence", () => {
  const note = unassignedNote(parseUnassignedRows([row({ created_at: "not a date" })])[0], TZ);
  assert.equal(note, "Device 1091 reported this ID. It isn't linked to a member.");
});

test("the confirmation names the ID and the member", () => {
  assert.equal(linkedMessage("9001", "Imran Khan"), "Linked ID 9001 to Imran Khan. Their check-ins from now on will appear on their profile.");
});

console.log(`\n${checks} checks passed`);
