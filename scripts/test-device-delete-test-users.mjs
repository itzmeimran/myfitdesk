// Self-test for scripts/device-delete-test-users.mjs against a simulated device.
// Run: node scripts/test-device-delete-test-users.mjs
import assert from "node:assert/strict";
import { assertAllowed, parsePins, createServer, unexpectedLosses, DEFAULT_PINS } from "./device-delete-test-users.mjs";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}
const SERIAL = "TEST-SN-2";

await test("PIN lists parse, and a PIN that could be a real member is refused", () => {
  assert.deepEqual(parsePins("9960, 9970-9972"), [9960, 9970, 9971, 9972]);
  assert.ok(DEFAULT_PINS.includes(9990) && DEFAULT_PINS.includes(9961) && DEFAULT_PINS.length === 2 + 9 + 1 + 8);
  for (const bad of ["137", "9960,5", "abc", "9972-9970", "", "9900-10500"]) assert.throws(() => parsePins(bad), undefined, bad);
});

await test("only a list read and a delete of a named test PIN can be queued", () => {
  const pins = [9960, 9961];
  assert.ok(assertAllowed("DATA QUERY USERINFO", pins));
  assert.ok(assertAllowed("DATA DELETE USERINFO PIN=9960", pins));
  for (const bad of ["DATA DELETE USERINFO PIN=137", "DATA DELETE USERINFO PIN=9962", "DATA DELETE USERINFO", "DATA DELETE USERINFO PIN=9960\tPIN=137",
    "DATA UPDATE USERINFO PIN=9960", "CLEAR DATA", "DATA DELETE USERINFO PIN=9960\nREBOOT"]) assert.throws(() => assertAllowed(bad, pins), undefined, bad);
});

await test("unexpectedLosses names anyone gone who was not meant to go", () => {
  assert.deepEqual(unexpectedLosses(new Set([1, 2, 9960]), new Set([1, 2]), [9960]), []);
  assert.deepEqual(unexpectedLosses(new Set([1, 2, 9960]), new Set([2]), [9960]), [1]);
});

async function run({ mode, existing, wanted }) {
  const users = new Set(existing);
  const seen = [];
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));
  const { server } = createServer({ serial: SERIAL, wanted, graceMs: 20, quiet: true, onDone: resolveDone });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/iclock`;
  const q = `SN=${SERIAL}`;
  let stop = false;
  const device = (async () => {
    while (!stop) {
      const text = await (await fetch(`${base}/getrequest?${q}`)).text();
      const m = /^C:(\d+):(.*)$/s.exec(text.trim());
      if (!m) { await new Promise((r) => setTimeout(r, 10)); continue; }
      const [, id, command] = m;
      seen.push(command);
      let code = 0;
      if (command === "DATA QUERY USERINFO") {
        const body = [...users].map((p) => `USER PIN=${p}\tName=U${p}`).join("\n");
        await fetch(`${base}/cdata?${q}&table=OPERLOG`, { method: "POST", body });
      } else {
        const pin = Number(/PIN=(\d+)/.exec(command)[1]);
        if (mode === "scoped") users.delete(pin);
        else if (mode === "wipe") users.clear();
        else if (mode === "refuse") code = -1004;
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

await test("a scoped delete removes the named test users that exist, skips ones that don't, and leaves everyone else", async () => {
  const { result, seen, users } = await run({ mode: "scoped", existing: [1, 2, 137, 9960, 9961, 9990], wanted: [9960, 9961, 9962, 9990] });
  assert.equal(result.aborted, null);
  assert.deepEqual(result.deleted, [9960, 9961, 9990]);
  assert.deepEqual(result.skipped, [9962]);
  assert.deepEqual([...users].sort((a, b) => a - b), [1, 2, 137]);
  assert.ok(!seen.includes("DATA DELETE USERINFO PIN=9962"));
  assert.deepEqual(unexpectedLosses(result.before, result.afterAll, result.deleted), []);
});

await test("a delete that wipes the device stops after the first one, and names who was lost", async () => {
  const { result, seen } = await run({ mode: "wipe", existing: [1, 2, 137, 9960, 9961], wanted: [9960, 9961] });
  assert.match(result.aborted, /also removed 4 other user.*1, 2, 137, 9961/);
  assert.equal(seen.filter((c) => c.startsWith("DATA DELETE")).length, 1, "nothing more is sent");
});

await test("a refused delete stops after the first one; a device with no users is not trusted", async () => {
  const refused = await run({ mode: "refuse", existing: [1, 9960, 9961], wanted: [9960, 9961] });
  assert.match(refused.result.aborted, /Return=-1004/);
  assert.equal(refused.seen.filter((c) => c.startsWith("DATA DELETE")).length, 1);
  const empty = await run({ mode: "scoped", existing: [], wanted: [9960] });
  assert.match(empty.result.aborted, /no users/);
  assert.equal(empty.seen.filter((c) => c.startsWith("DATA DELETE")).length, 0);
});

await test("none of the wanted users on the device means nothing is sent", async () => {
  const { result, seen } = await run({ mode: "scoped", existing: [1, 2, 137], wanted: [9960] });
  assert.deepEqual(result.deleted, []);
  assert.equal(seen.filter((c) => c.startsWith("DATA DELETE")).length, 0);
});

console.log(`\n${checks} checks passed`);
