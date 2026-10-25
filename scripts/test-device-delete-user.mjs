// Self-test for scripts/device-delete-user-test.mjs against a simulated device: a good one whose
// delete removes one user, and a bad one whose delete wipes the list. Proves the real tool would
// pass the first and fail the second, and that it can only ever queue what it says it can.
// Run: node scripts/test-device-delete-user.mjs
import assert from "node:assert/strict";
import { assertAllowed, createCommand, deleteCommand, judge, createServer, MIN_TEST_PIN } from "./device-delete-user-test.mjs";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const SERIAL = "TEST-SN-1";

await test("only the five planned commands are allowed, and a delete only for the test PINs", () => {
  const pins = [9950, 9951];
  assert.ok(assertAllowed("DATA QUERY USERINFO", pins));
  assert.ok(assertAllowed("DATA QUERY USERINFO PIN=9950", pins));
  assert.ok(assertAllowed(createCommand(9951), pins));
  assert.ok(assertAllowed(deleteCommand(9950), pins));
  for (const bad of [
    "DATA DELETE USERINFO PIN=137",
    "DATA DELETE USERINFO",
    "DATA DELETE USERINFO PIN=9950\tPIN=137",
    "DATA DELETE USERINFO PIN=9952",
    "DATA DELETE BIODATA PIN=9950",
    "DATA QUERY USERINFO PIN=137",
    "CLEAR DATA",
    "REBOOT",
    `${createCommand(9950)}\tTMP=abc`,
    "DATA DELETE USERINFO PIN=9950\nREBOOT",
  ]) assert.throws(() => assertAllowed(bad, pins), undefined, bad);
  assert.throws(() => assertAllowed("DATA DELETE USERINFO PIN=5", [5, 6]), /outside the plan/, "a PIN below the test range is never deleted");
  assert.ok(MIN_TEST_PIN >= 9900);
});

const set = (...n) => new Set(n);
await test("judge: passes only when exactly the first test user went", () => {
  const original = set(1, 2, 3);
  const ok = judge({ original, mid: set(1, 2, 3, 9950, 9951), afterDeleteA: set(1, 2, 3, 9951), afterDeleteB: set(1, 2, 3), a: 9950, b: 9951, deleteACode: "0", deleteBCode: "0" });
  assert.deepEqual(ok, { scoped: true, cleaned: true, problems: [] });
  const wipes = judge({ original, mid: set(1, 2, 3, 9950, 9951), afterDeleteA: set(), afterDeleteB: null, a: 9950, b: 9951, deleteACode: "0", deleteBCode: undefined });
  assert.equal(wipes.scoped, false);
  assert.match(wipes.problems.join(" "), /also removed: 1, 2, 3, 9951/);
  const stays = judge({ original, mid: set(1, 2, 3, 9950, 9951), afterDeleteA: set(1, 2, 3, 9950, 9951), afterDeleteB: null, a: 9950, b: 9951, deleteACode: "0", deleteBCode: undefined });
  assert.equal(stays.scoped, false);
  assert.match(stays.problems.join(" "), /A is still on the device/);
  const refused = judge({ original, mid: set(1, 2, 3, 9950, 9951), afterDeleteA: set(1, 2, 3, 9950, 9951), afterDeleteB: null, a: 9950, b: 9951, deleteACode: "-1004", deleteBCode: undefined });
  assert.match(refused.problems.join(" "), /Return=-1004/);
  const noCreate = judge({ original, mid: set(1, 2, 3), afterDeleteA: set(1, 2, 3), afterDeleteB: null, a: 9950, b: 9951, deleteACode: "0", deleteBCode: undefined });
  assert.equal(noCreate.scoped, false);
});

/** A device on the other end of HTTP, speaking just enough of the push protocol. */
async function runAgainst({ deleteMode, existing = [1, 2, 3, 137], extraUsers = [] }) {
  const users = new Set([...existing, ...extraUsers]);
  const seen = [];
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));
  const { server } = createServer({ serial: SERIAL, a: 9950, b: 9951, graceMs: 20, quiet: true, onDone: resolveDone });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/iclock`;
  const q = `SN=${SERIAL}`;
  let stop = false;
  const device = (async () => {
    while (!stop) {
      const text = await (await fetch(`${base}/getrequest?${q}&INFO=x`)).text();
      const m = /^C:(\d+):(.*)$/s.exec(text.trim());
      if (!m) { await new Promise((r) => setTimeout(r, 10)); continue; }
      const [, id, command] = m;
      seen.push(command);
      let code = 0;
      if (command === "DATA QUERY USERINFO") {
        const body = [...users].map((p) => `USER PIN=${p}\tName=User ${p}\tPri=0`).join("\n");
        await fetch(`${base}/cdata?${q}&table=OPERLOG`, { method: "POST", body });
      } else if (command.startsWith("DATA UPDATE USERINFO")) {
        users.add(Number(/PIN=(\d+)/.exec(command)[1]));
      } else if (command.startsWith("DATA DELETE USERINFO")) {
        const pin = Number(/PIN=(\d+)/.exec(command)[1]);
        if (deleteMode === "scoped") users.delete(pin);
        else if (deleteMode === "wipe") users.clear();
        else if (deleteMode === "ignore") code = 0;
        else if (deleteMode === "refuse") code = -1004;
      }
      await fetch(`${base}/devicecmd?${q}`, { method: "POST", body: `ID=${id}&Return=${code}&CMD=DATA` });
    }
  })();
  const result = await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), 8000))]);
  stop = true;
  await device;
  await new Promise((r) => server.close(r));
  return { result, seen, users };
}

await test("a device whose delete removes one user passes, is cleaned up, and only the planned commands were sent", async () => {
  const { result, seen, users } = await runAgainst({ deleteMode: "scoped" });
  assert.equal(result.aborted, null);
  assert.equal(result.verdict.scoped, true, result.verdict.problems.join("; "));
  assert.equal(result.verdict.cleaned, true);
  assert.deepEqual([...users].sort((x, y) => x - y), [1, 2, 3, 137]);
  assert.deepEqual(seen.filter((c) => c.startsWith("DATA DELETE")), ["DATA DELETE USERINFO PIN=9950", "DATA DELETE USERINFO PIN=9951"]);
  assert.ok(seen.every((c) => /^DATA (QUERY USERINFO|UPDATE USERINFO PIN=995[01]\t|DELETE USERINFO PIN=995[01]$)/.test(c)), seen.join(" | "));
});

await test("a device whose delete wipes every user fails, and the cleanup delete is never sent", async () => {
  const { result, seen } = await runAgainst({ deleteMode: "wipe" });
  assert.equal(result.verdict.scoped, false);
  assert.match(result.verdict.problems.join(" "), /also removed/);
  assert.deepEqual(seen.filter((c) => c.startsWith("DATA DELETE")), ["DATA DELETE USERINFO PIN=9950"]);
});

await test("a device that ignores or refuses the delete fails without touching anything else", async () => {
  for (const deleteMode of ["ignore", "refuse"]) {
    const { result, seen } = await runAgainst({ deleteMode });
    assert.equal(result.verdict.scoped, false, deleteMode);
    assert.equal(seen.filter((c) => c.startsWith("DATA DELETE")).length, 1, deleteMode);
  }
});

await test("it aborts before writing anything when a test PIN already exists on the device", async () => {
  const { result, seen } = await runAgainst({ deleteMode: "scoped", existing: [1, 2, 9951] });
  assert.match(result.aborted, /already exists/);
  assert.ok(!seen.some((c) => c.startsWith("DATA UPDATE") || c.startsWith("DATA DELETE")));
});

console.log(`\n${checks} checks passed`);
