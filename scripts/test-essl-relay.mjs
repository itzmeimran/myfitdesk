// eSSL ADMS relay (workers/essl-relay): what it forwards, what it answers
// itself, and how it fails. Request shapes are a real device's (2026-10-21).
// Run: npm run test:essl-relay
import assert from "node:assert/strict";
import { relay, signal, k90NetworkProof, reportDeviceOffline, resetTouchThrottle, resetRegistryCache } from "../workers/essl-relay/src/index.ts";
import { signRelayRequest } from "../src/features/smart-access/adms-security.ts";
import { DeviceDesk, HEARTBEAT_MS, OFFLINE_AFTER_MS, OFFLINE_CHECK_MS, deskClient } from "../workers/essl-relay/src/desk.ts";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const SN = "NYU7252101091";
const DEVICE = "http://push.myfitdesk.app";
const ENV = {
  UPSTREAM_ORIGIN: "https://www.myfitdesk.app/",
  ESSL_RELAY_SECRET: "test-relay-key-with-at-least-32-characters",
  // The tests below were written for the forwarding and strict address rules; the registry question
  // (which would add one app call per serial) is switched off here and tested on its own further down.
  REGISTRY_CHECK: "off",
  NETWORK_PINNING: "strict",
  DEVICE_NETWORK_ALLOWLIST: JSON.stringify(Object.fromEntries(
    [SN, "DEVICE-A", "DEVICE-B", "DEVICE-ABC", "DEVICE-5", "DEVICE-NAN", "DEVICE-0", "OTHER00000001"]
      .map((serial) => [serial, ["203.0.113.7"]]),
  )),
  DEVICE_RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const ATTLOG = "9001\t2026-10-21 18:37:21\t255\t15\t0\t0\t0\t0\t0\t0\t\n";

/** A fetch stand-in that records calls and replies with `reply` (a Response, or a function returning one, or throwing). */
function fakeFetch(reply = () => new Response("OK", { status: 200 })) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const response = await (typeof reply === "function" ? reply(url, init) : reply);
    // Simulate the app authorizing the exact outstanding face attempt. Negative cases below
    // return failures or omit authorization deliberately.
    if (response.ok && init.headers?.["x-essl-handback-pin"]) {
      response.headers.set("x-essl-handback-authorized", init.headers["x-essl-handback-pin"]);
      response.headers.set("x-essl-handback-command", "2000000000");
    }
    const checkId = new URL(url).searchParams.get("mfd_handback_check");
    if (response.ok && checkId) response.headers.set("x-essl-handback-command", checkId);
    return response;
  };
  return { calls, impl };
}

function deviceRequest(path, init = {}) {
  return new Request(`${DEVICE}${path}`, {
    ...init,
    headers: { "user-agent": "iClock Proxy/1.09", "cf-connecting-ip": "203.0.113.7", ...(init.headers ?? {}) },
  });
}

await test("handshake is forwarded over HTTPS with path and query intact, reply passed back", async () => {
  const upstream = fakeFetch(() => new Response(`GET OPTION FROM: ${SN}\nDelay=60\n`, { status: 200 }));
  const res = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&options=all&pushver=2.4.1&DeviceType=att`), ENV, upstream.impl);
  assert.equal(res.status, 200);
  assert.ok((await res.text()).startsWith(`GET OPTION FROM: ${SN}`));
  assert.equal(upstream.calls.length, 1);
  assert.equal(upstream.calls[0].url, `https://www.myfitdesk.app/iclock/cdata.aspx?SN=${SN}&options=all&pushver=2.4.1&DeviceType=att`);
  assert.equal(upstream.calls[0].init.method, "GET");
  assert.equal(upstream.calls[0].init.redirect, "manual");
});

await test("punch upload is forwarded with its body and the device's headers", async () => {
  const upstream = fakeFetch(() => new Response("OK: 1"));
  const res = await relay(
    deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`, { method: "POST", body: ATTLOG, headers: { "content-type": "text/plain" } }),
    ENV,
    upstream.impl,
  );
  assert.equal(await res.text(), "OK: 1");
  const { init } = upstream.calls[0];
  assert.equal(init.method, "POST");
  assert.equal(init.body, ATTLOG);
  assert.equal(init.headers["user-agent"], "iClock Proxy/1.09");
  assert.equal(init.headers["content-type"], "text/plain");
  assert.equal(init.headers["x-forwarded-for"], "203.0.113.7");
  assert.equal(init.headers["x-essl-relay"], "1");
  assert.equal(init.headers["x-vercel-protection-bypass"], undefined);
});

await test("the Vercel bypass header is sent only when configured", async () => {
  const upstream = fakeFetch();
  await relay(deviceRequest(`/iclock/getrequest.aspx?SN=${SN}`), { ...ENV, VERCEL_PROTECTION_BYPASS: "secret-x" }, upstream.impl);
  assert.equal(upstream.calls[0].init.headers["x-vercel-protection-bypass"], "secret-x");
});

await test("face/fingerprint/photo uploads are answered OK and never forwarded", async () => {
  for (const path of [`/iclock/cdata.aspx?SN=${SN}&table=BIODATA`, `/iclock/cdata?SN=${SN}&table=userpic`, `/iclock/fdata.aspx?SN=${SN}&table=FACE`]) {
    const upstream = fakeFetch();
    const res = await relay(deviceRequest(path, { method: "POST", body: "BIODATA Pin=9001\tTmp=/9j/SECRET" }), ENV, upstream.impl);
    assert.equal(res.status, 200, path);
    assert.equal(await res.text(), "OK", path);
    assert.equal(upstream.calls.length, 0, path);
  }
});

await test("junk is refused at the edge without touching the app", async () => {
  const cases = [
    [deviceRequest("/"), 404],
    [deviceRequest("/wp-login.php"), 404],
    [deviceRequest(`/iclock/a/b?SN=${SN}`), 404],
    [deviceRequest(`/iclock/cdata.aspx?SN=${SN}`, { method: "PUT", body: "x" }), 405],
    [deviceRequest("/iclock/cdata.aspx"), 400],
    [deviceRequest("/iclock/cdata.aspx?SN=bad%20serial"), 400],
    [deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG`, { method: "POST", body: "x", headers: { "content-length": String(2 * 1024 * 1024) } }), 413],
  ];
  for (const [request, status] of cases) {
    const upstream = fakeFetch();
    const res = await relay(request, ENV, upstream.impl);
    assert.equal(res.status, status, `${request.method} ${request.url}`);
    assert.equal(upstream.calls.length, 0, `${request.method} ${request.url}`);
  }
});

await test("app unreachable, erroring, or redirecting -> 503 so the device keeps and resends its punches", async () => {
  const failures = [
    () => { throw new TypeError("network down"); },
    () => new Response("boom", { status: 500 }),
    () => new Response("Not Found", { status: 404 }),
    () => new Response("", { status: 302, headers: { location: "https://vercel.com/sso-api" } }),
  ];
  for (const reply of failures) {
    const res = await relay(
      deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG`, { method: "POST", body: ATTLOG }),
      ENV,
      fakeFetch(reply).impl,
    );
    assert.equal(res.status, 503);
    assert.doesNotMatch(await res.text(), /^OK/);
  }
});

await test("replies are plain text and never cached", async () => {
  const res = await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`), ENV, fakeFetch().impl);
  assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

// ── The front desk ──
// The real DeviceDesk class behind a fake Durable Object namespace, with a clock the tests move.
function frontDesk(options = {}) {
  const desks = new Map();
  const storage = new Map();
  const clock = { now: 1_000_000 };
  const namespace = {
    idFromName: (name) => name,
    get(id) {
      if (!desks.has(id)) {
        const stored = new Map();
        if (options.hold) stored.set("hold", options.hold);
        storage.set(id, stored);
        const desk = new DeviceDesk({
          storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v) },
          blockConcurrencyWhile: (fn) => fn(),
        });
        desk.clock = () => clock.now;
        if (options.tuning) desk.tuning = { ...desk.tuning, ...options.tuning };
        desks.set(id, desk);
      }
      const desk = desks.get(id);
      return { fetch: (url, init) => desk.fetch(new Request(url, init)) };
    },
  };
  return { namespace, clock, desk: deskClient(namespace), storage };
}
const DESK_ENV = (namespace) => ({ ...ENV, DESK: namespace, DESK_SECRET: "s3cret" });
const poll = (serial = SN) => deviceRequest(`/iclock/getrequest.aspx?SN=${serial}`);
const signalRequest = (serial = SN, secret = "s3cret", method = "POST") =>
  new Request("http://push.myfitdesk.app/_desk/signal", { method, headers: { "x-desk-secret": secret, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify({ serial }) : undefined });

await test("front desk: the first check-in is a heartbeat and goes to the app; the ones after it are answered here, for free", async () => {
  const fd = frontDesk();
  const upstream = fakeFetch(() => new Response("OK"));
  const env = DESK_ENV(fd.namespace);
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "OK");
  assert.equal(upstream.calls.length, 1, "heartbeat");
  for (let i = 0; i < 15; i++) {
    fd.clock.now += 3000;
    assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "OK");
  }
  assert.equal(upstream.calls.length, 1, "fifteen routine check-ins (45 s) never reached the app");
});

await test("front desk: a heartbeat goes through once a minute whatever happens, so the app still sees the device as online", async () => {
  const fd = frontDesk();
  const upstream = fakeFetch(() => new Response("OK"));
  const env = DESK_ENV(fd.namespace);
  await relay(poll(), env, upstream.impl);
  fd.clock.now += HEARTBEAT_MS - 1;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 1);
  fd.clock.now += 2;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 2);
});

await test("front desk: a signal makes the very next check-in go to the app; commands keep it open until the app says OK", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  let reply = "OK";
  const upstream = fakeFetch(() => new Response(reply));
  await relay(poll(), env, upstream.impl); // heartbeat
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 1);

  assert.equal((await signal(signalRequest(), env)).status, 200);
  reply = "C:7:DATA QUERY USERINFO\n";
  fd.clock.now += 3000;
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "C:7:DATA QUERY USERINFO\n");
  assert.equal(upstream.calls.length, 2, "the next check-in after the signal reached the app");

  reply = "C:8:INFO\n";
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 3, "a command was handed over, so the next one is checked too");

  reply = "OK";
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 4, "this one found the queue empty");
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 4, "and now it is quiet again");
});

await test("front desk: a signal that arrives while a check-in is being answered 'nothing' is not lost", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  await relay(poll(), env, fakeFetch().impl); // heartbeat
  assert.equal((await signal(signalRequest(), env)).status, 200);
  // The next check-in is forwarded; while the app answers it, the app queues something else and signals again.
  const racing = fakeFetch(async () => {
    await signal(signalRequest(), env);
    return new Response("OK");
  });
  fd.clock.now += 3000;
  await relay(poll(), env, racing.impl);
  const after = fakeFetch(() => new Response("C:9:INFO\n"));
  fd.clock.now += 3000;
  assert.equal(await (await relay(poll(), env, after.impl)).text(), "C:9:INFO\n");
  assert.equal(after.calls.length, 1, "the second signal survived the 'nothing' answer");
});

await test("front desk: a device's result means the next command may be waiting, so the next check-in goes through", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 1);
  await relay(deviceRequest(`/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=7&Return=0&CMD=DATA\n" }), env, upstream.impl);
  assert.equal(upstream.calls.length, 2, "the result itself is always forwarded");
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 3);
});

await test("front desk: devices do not affect each other", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll("DEVICE-A"), env, upstream.impl);
  await relay(poll("DEVICE-B"), env, upstream.impl);
  assert.equal(upstream.calls.length, 2);
  await signal(signalRequest("DEVICE-A"), env);
  fd.clock.now += 3000;
  await relay(poll("DEVICE-B"), env, upstream.impl);
  assert.equal(upstream.calls.length, 2, "B is still answered here");
  await relay(poll("DEVICE-A"), env, upstream.impl);
  assert.equal(upstream.calls.length, 3, "A goes through");
});

await test("front desk: punches, handshakes and other traffic are never held back, and the app is told the front desk is in front", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK: 1"));
  await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`, { method: "POST", body: ATTLOG }), env, upstream.impl);
  await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&options=all&pushver=2.4.1&DeviceType=att`), env, upstream.impl);
  await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=OPERLOG`, { method: "POST", body: "OPLOG 4\t0\tt\t0\t0\t0\t0\n" }), env, upstream.impl);
  assert.equal(upstream.calls.length, 3);
  assert.ok(upstream.calls.every((c) => c.init.headers["x-essl-front-desk"] === "3"), "no holding: ask every 3 s");
  const without = fakeFetch();
  await relay(poll(), ENV, without.impl);
  assert.equal(without.calls[0].init.headers["x-essl-front-desk"], undefined, "without a desk the app keeps its gentle default");
});

await test("front desk: if the desk cannot be reached, check-ins are forwarded as before, never dropped", async () => {
  const broken = {
    poll: async () => { throw new Error("desk down"); },
    settle: async () => { throw new Error("desk down"); },
    signal: async () => { throw new Error("desk down"); },
    result: async () => { throw new Error("desk down"); },
  };
  const upstream = fakeFetch(() => new Response("C:1:INFO\n"));
  const res = await relay(poll(), ENV, upstream.impl, broken);
  assert.equal(await res.text(), "C:1:INFO\n");
  assert.equal(upstream.calls.length, 1);
  const result = await relay(deviceRequest(`/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=1&Return=0&CMD=INFO" }), ENV, fakeFetch().impl, broken);
  assert.equal(result.status, 200);
});

await test("front desk: an app that fails never changes the desk, and the failure still reaches the device as 503", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  await signal(signalRequest(), env);
  const res = await relay(poll(), env, fakeFetch(() => new Response("boom", { status: 500 })).impl);
  assert.equal(res.status, 503);
  const retry = fakeFetch(() => new Response("C:2:INFO\n"));
  fd.clock.now += 3000;
  await relay(poll(), env, retry.impl);
  assert.equal(retry.calls.length, 1, "the work is still flagged, so the next check-in goes through");
});

await test("front desk: the signal endpoint needs the secret, a good serial and POST, and does not exist without a desk", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  assert.equal((await signal(signalRequest(SN, "wrong"), env)).status, 404);
  assert.equal((await signal(signalRequest(SN, ""), env)).status, 404);
  assert.equal((await signal(signalRequest("bad serial!"), env)).status, 400);
  assert.equal((await signal(signalRequest(SN, "s3cret", "GET"), env)).status, 405);
  assert.equal((await signal(signalRequest(), { ...ENV, DESK: fd.namespace })).status, 404, "no secret configured");
  assert.equal((await signal(signalRequest(), ENV)).status, 404, "no desk configured");
  assert.equal((await signal(signalRequest(), env, { signal: async () => { throw new Error("down"); } })).status, 503);
  // A wrong secret changed nothing: the device is still answered at the desk.
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  fd.clock.now += 3000;
  await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 1);
});

await test("front desk: a signed app signal wakes the idle device without the Vault secret", async () => {
  const fd = frontDesk();
  const env = { ...ENV, DESK: fd.namespace };
  const url = "https://push.myfitdesk.app/_desk/signal";
  const body = JSON.stringify({ serial: SN });
  const headers = await signRelayRequest(url, "POST", body, env.ESSL_RELAY_SECRET);
  assert.equal((await signal(new Request(url, { method: "POST", headers, body }), env)).status, 200);
  const upstream = fakeFetch(() => new Response("C:7:ENROLL_BIO\n"));
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "C:7:ENROLL_BIO\n");
  assert.equal((await signal(new Request(url, { method: "POST", headers, body: JSON.stringify({ serial: "OTHER00000001" }) }), env)).status, 404);
});

await test("front desk: the state survives the object being recreated (it is stored), and starts empty for a new one", async () => {
  const fd = frontDesk();
  await signal(signalRequest(), DESK_ENV(fd.namespace));
  const stored = fd.storage.get(SN);
  assert.equal(stored.get("hasWork"), true);
  assert.equal(stored.get("version"), 1);
  const reborn = new DeviceDesk({ storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v) }, blockConcurrencyWhile: (fn) => fn() });
  await new Promise((r) => setTimeout(r, 0));
  reborn.clock = () => 5_000_000;
  const decision = await (await reborn.fetch(new Request("https://desk/poll", { method: "POST", body: "{}" }))).json();
  assert.deepEqual(decision, { forward: true, version: 1 });
});

// ── Holding an idle check-in open ──
// The desk's hold rules are shrunk so a hold lasts tens of milliseconds; the heartbeat still follows the fake clock.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HOLD_ENV = (namespace, extra = {}) => ({ ...DESK_ENV(namespace), HOLD_SECONDS: "1", ...extra });
const TINY = { min: 10, step: 20, growAfter: 2, abandonSlack: 10 };
function settled(promise) {
  const state = { done: false, value: undefined };
  promise.then((value) => { state.done = true; state.value = value; });
  return state;
}

await test("hold: an idle check-in is held, and a signal answers it at once with the command", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  let reply = "OK";
  const upstream = fakeFetch(() => new Response(reply));
  await relay(poll(), env, upstream.impl); // heartbeat, forwarded
  const held = settled(relay(poll(), env, upstream.impl));
  await sleep(40);
  assert.equal(held.done, false, "nothing to say, so the check-in is still open");
  assert.equal(upstream.calls.length, 1, "and the app has not been called");
  reply = "C:7:DATA QUERY USERINFO\n";
  const start = Date.now();
  assert.equal((await signal(signalRequest(), env)).status, 200);
  while (!held.done) await sleep(1);
  assert.ok(Date.now() - start < 100, "answered the moment the signal landed");
  assert.equal(await held.value.text(), "C:7:DATA QUERY USERINFO\n");
  assert.equal(upstream.calls.length, 2);
});

await test("RFID enrollment uploads are acknowledged privately without forwarding card numbers", async () => {
  const upstream = fakeFetch(() => new Response("OK"));
  const payload = "Pin=149\tCardNo=0012345678\tTMP=PRIVATE\n";
  const result = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&type=EnrollInfoData`, {
    method: "POST", body: payload,
  }), DESK_ENV(frontDesk().namespace), upstream.impl);
  assert.equal(await result.text(), "OK");
  assert.equal(upstream.calls.length, 0);
});

await test("hold: with nothing to say the check-in is answered OK when the hold runs out, without calling the app", async () => {
  const fd = frontDesk({ hold: 60, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  const begun = Date.now();
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "OK");
  assert.ok(Date.now() - begun >= 50, "it really waited");
  assert.equal(upstream.calls.length, 1);
});

await test("hold: work announced before the check-in arrives is not held at all", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("C:3:INFO\n"));
  await relay(poll(), env, fakeFetch().impl);
  await signal(signalRequest(), env);
  const begun = Date.now();
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "C:3:INFO\n");
  assert.ok(Date.now() - begun < 100);
});

await test("hold: a held check-in never outlasts the heartbeat", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  fd.clock.now += HEARTBEAT_MS - 30; // the heartbeat falls due 30 ms into the hold
  const begun = Date.now();
  await relay(poll(), env, upstream.impl);
  assert.ok(Date.now() - begun < 150, "released at the heartbeat, not after the whole hold");
  assert.equal(upstream.calls.length, 2, "and that one went to the app");
});

await test("hold: a device that comes back while its last check-in is still held is shortening the hold, and the old one is let go", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  const first = settled(relay(poll(), env, upstream.impl));
  await sleep(50); // the device gave up after ~50 ms
  const second = settled(relay(poll(), env, upstream.impl));
  await sleep(10);
  assert.equal(first.done, true, "the abandoned check-in is released");
  assert.equal(await first.value.text(), "OK");
  assert.equal(upstream.calls.length, 1, "without calling the app");
  const hold = fd.storage.get(SN).get("hold");
  assert.ok(hold >= 10 && hold < 60, "hold dropped to about 60% of what the device sat through, saw " + hold);
  await signal(signalRequest(), env);
  while (!second.done) await sleep(1);
});

await test("hold: a device that sits through enough holds is given longer ones, up to the limit", async () => {
  const fd = frontDesk({ hold: 40, tuning: TINY });
  const env = HOLD_ENV(fd.namespace, { HOLD_SECONDS: "0.1" }); // 100 ms ceiling
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  const holds = [];
  for (let i = 0; i < 8; i++) {
    await relay(poll(), env, upstream.impl);
    holds.push(fd.storage.get(SN).get("hold"));
  }
  assert.equal(holds[0], 40);
  assert.ok(holds.includes(60) && holds.includes(80) && holds.includes(100), "stepped up: " + holds.join(","));
  assert.ok(holds.every((h) => h <= 100), "never past the ceiling");
  assert.equal(upstream.calls.length, 1);
});

await test("hold: it is off unless asked for, and a device only ever waits for itself", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const upstream = fakeFetch(() => new Response("OK"));
  const off = DESK_ENV(fd.namespace);
  await relay(poll(), off, upstream.impl);
  const begun = Date.now();
  await relay(poll(), off, upstream.impl);
  assert.ok(Date.now() - begun < 30, "no HOLD_SECONDS, no waiting");
  for (const bad of ["abc", "-5", "NaN", "0"]) {
    const serial = "DEVICE-" + bad.replace(/\W/g, "");
    const t = Date.now();
    await relay(poll(serial), HOLD_ENV(fd.namespace, { HOLD_SECONDS: bad }), upstream.impl);
    await relay(poll(serial), HOLD_ENV(fd.namespace, { HOLD_SECONDS: bad }), upstream.impl);
    assert.ok(Date.now() - t < 40, "HOLD_SECONDS " + bad + " means no hold");
  }
  const env = HOLD_ENV(fd.namespace);
  await relay(poll("DEVICE-A"), env, upstream.impl);
  await relay(poll("DEVICE-B"), env, upstream.impl);
  const heldA = settled(relay(poll("DEVICE-A"), env, upstream.impl));
  await sleep(10);
  await signal(signalRequest("DEVICE-B"), env);
  await sleep(20);
  assert.equal(heldA.done, false, "a signal for B leaves A waiting");
  await signal(signalRequest("DEVICE-A"), env);
  while (!heldA.done) await sleep(1);
});

await test("hold: the device is told to ask every 2 s when holding and every 3 s when not, or what the relay is set to", async () => {
  const fd = frontDesk();
  const delay = async (env) => {
    const upstream = fakeFetch(() => new Response("OK"));
    await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&options=all`), env, upstream.impl);
    return upstream.calls[0].init.headers["x-essl-front-desk"];
  };
  assert.equal(await delay(DESK_ENV(fd.namespace)), "3");
  assert.equal(await delay(HOLD_ENV(fd.namespace)), "2");
  assert.equal(await delay(HOLD_ENV(fd.namespace, { POLL_DELAY_SECONDS: "1" })), "1");
  assert.equal(await delay(HOLD_ENV(fd.namespace, { POLL_DELAY_SECONDS: "0" })), "2");
  assert.equal(await delay(HOLD_ENV(fd.namespace, { POLL_DELAY_SECONDS: "99" })), "2");
  assert.equal(await delay(HOLD_ENV(fd.namespace, { POLL_DELAY_SECONDS: "1.5" })), "2");
  assert.equal(await delay(ENV), undefined, "no desk, no header");
});

await test("hold: a stored hold survives the object being recreated", async () => {
  const stored = new Map([["hold", 18_000]]);
  const reborn = new DeviceDesk({ storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v) }, blockConcurrencyWhile: (fn) => fn() });
  await sleep(0);
  reborn.clock = () => 5_000_000;
  reborn.tuning = { ...reborn.tuning, abandonSlack: 10 };
  const first = settled(reborn.fetch(new Request("https://desk/poll", { method: "POST", body: JSON.stringify({ maxHoldMs: 55_000 }) })));
  await sleep(5);
  const second = settled(reborn.fetch(new Request("https://desk/poll", { method: "POST", body: JSON.stringify({ maxHoldMs: 55_000 }) })));
  await sleep(20);
  assert.equal(first.done, true, "the abandoned check-in was released");
  assert.ok(stored.get("hold") >= 2000 && stored.get("hold") <= 18_000, "started from the stored value, then shortened, saw " + stored.get("hold"));
  await reborn.fetch(new Request("https://desk/signal", { method: "POST", body: "{}" }));
  while (!second.done) await sleep(1);
});

// ── The kill switch ──
await test("kill switch: FRONT_DESK=off makes the relay behave as before the desk existed, whatever else is configured", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace, { FRONT_DESK: "off" });
  const upstream = fakeFetch(() => new Response("OK"));
  for (let i = 0; i < 3; i++) await relay(poll(), env, upstream.impl);
  assert.equal(upstream.calls.length, 3, "every check-in goes to the app");
  assert.ok(upstream.calls.every((c) => c.init.headers["x-essl-front-desk"] === undefined), "so the app asks for 60 s again");
  assert.equal((await signal(signalRequest(), env)).status, 404, "the signal endpoint is closed too");
  assert.equal(fd.storage.size, 0, "and no desk was ever touched");
  const on = HOLD_ENV(fd.namespace, { FRONT_DESK: "on" });
  await relay(poll(), on, fakeFetch().impl);
  assert.equal(fd.storage.size, 1, "any other value leaves the desk working");
});

// ── The access-control (AC Push) dialect ──
const registryRequest = () =>
  deviceRequest(`/iclock/registry.aspx?SN=${SN}`, { method: "POST", body: "DeviceType=acc,~MaxUserCount=30", headers: { "content-type": "application/push" } });
const optionsRequest = () => deviceRequest(`/iclock/push?SN=${SN}&PushOptionsFlag=1`);

await test("AC dialect: registration and session options are answered by the front desk and never reach the app", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch();
  const registry = await relay(registryRequest(), env, upstream.impl);
  assert.equal(registry.status, 200);
  const code = /^RegistryCode=([0-9a-f]{16})$/.exec(await registry.text());
  assert.ok(code, "a RegistryCode");
  const options = await (await relay(optionsRequest(), env, upstream.impl)).text();
  assert.match(options, /\nRequestDelay=3\n/, "the desk's own check-in delay");
  assert.match(options, /\nTransTables=Transaction\n/, "door transactions only, no user table");
  assert.ok(options.includes(`SessionID=${code[1]}`), "the session id is the registry code");
  const posted = await relay(deviceRequest(`/iclock/push.aspx?SN=${SN}`, { method: "POST", body: "", headers: { "content-type": "application/push;charset=UTF-8" } }), env, upstream.impl);
  assert.match(await posted.text(), /\nTransTables=Transaction\n/, "the device POSTs it, as seen live");
  assert.equal(upstream.calls.length, 0, "no app invocation");
  const again = await (await relay(registryRequest(), env, upstream.impl)).text();
  assert.equal(again, `RegistryCode=${code[1]}`, "the same device always gets the same code");
});

await test("AC dialect: pings are answered OK by the front desk and never reach the app; with the desk off they are forwarded", async () => {
  const env = DESK_ENV(frontDesk().namespace);
  const upstream = fakeFetch();
  for (let i = 0; i < 20; i++) {
    const res = await relay(deviceRequest(`/iclock/ping.aspx?SN=${SN}`), env, upstream.impl);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "OK");
  }
  assert.equal(upstream.calls.length, 0, "a minute of pings costs no app invocation");
  await relay(deviceRequest(`/iclock/ping.aspx?SN=${SN}`), { ...env, FRONT_DESK: "off" }, upstream.impl);
  assert.equal(upstream.calls.length, 1, "the kill switch forwards them");
  const blocked = await relay(deviceRequest(`/iclock/ping.aspx?SN=${SN}`, { headers: { "cf-connecting-ip": "198.51.100.9" } }), env, upstream.impl);
  assert.equal(blocked.status, 403, "the network allow-list still applies first");
});

await test("AC dialect: TRANS_TABLES asks for the user table too; anything unsafe falls back to door events only", async () => {
  const env = DESK_ENV(frontDesk().namespace);
  const options = async (value) => (await (await relay(optionsRequest(), { ...env, TRANS_TABLES: value }, fakeFetch().impl)).text());
  assert.match(await options("User Transaction"), /\nTransTables=User Transaction\n/);
  assert.match(await options(undefined), /\nTransTables=Transaction\n/, "unset is today's behaviour");
  assert.match(await options("User\nTransaction"), /\nTransTables=User Transaction\n/, "a newline can never reach the reply");
  for (const bad of ["User", "Transaction BioPhoto", "User Transaction templatev10", "*"]) {
    assert.match(await options(bad), /\nTransTables=Transaction\n/, JSON.stringify(bad));
  }
});

await test("AC dialect: a pushed user row is forwarded with its card number and password emptied; a pushed template is not", async () => {
  const upstream = fakeFetch(() => new Response("OK"));
  const row = "user uid=7 cardno=12345678 pin=GS1A password=4321 group=1 starttime=20260101 endtime=20261231 name=Test privilege=0\n";
  await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=tabledata&tablename=user&count=1`, { method: "POST", body: row }), ENV, upstream.impl);
  assert.equal(upstream.calls.length, 1);
  const sent = upstream.calls[0].init.body;
  assert.ok(sent.includes("pin=GS1A") && sent.includes("name=Test") && sent.includes("endtime=20261231"), sent);
  assert.ok(!sent.includes("12345678") && !sent.includes("4321"), sent);
  assert.ok(sent.includes("cardno= ") && sent.includes("password= "), sent);
  const templates = fakeFetch();
  const res = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=tabledata&tablename=templatev10&count=1`, { method: "POST", body: "templatev10 pin=GS1A template=SECRET\n" }), ENV, templates.impl);
  assert.equal(await res.text(), "OK");
  assert.equal(templates.calls.length, 0, "a template the device pushed never leaves the relay");
});

await test("AC dialect: with the desk off, registration and options are forwarded like anything else", async () => {
  const upstream = fakeFetch(() => new Response("RegistryCode=from-app"));
  const res = await relay(registryRequest(), ENV, upstream.impl);
  assert.equal(await res.text(), "RegistryCode=from-app");
  assert.equal(upstream.calls.length, 1);
  const off = DESK_ENV(frontDesk().namespace);
  await relay(registryRequest(), { ...off, FRONT_DESK: "off" }, upstream.impl);
  assert.equal(upstream.calls.length, 2, "the kill switch forwards them too");
});

await test("AC dialect: a query answer for a biometric table is dropped at the edge, a user table answer is forwarded", async () => {
  for (const name of ["templatev10", "biodata", "biophoto"]) {
    const upstream = fakeFetch();
    const res = await relay(deviceRequest(`/iclock/querydata?SN=${SN}&type=tabledata&cmdid=9&tablename=${name}&count=1`, { method: "POST", body: "pin=9988\ttemplate=SECRET" }), ENV, upstream.impl);
    assert.equal(await res.text(), "OK", name);
    assert.equal(upstream.calls.length, 0, name);
  }
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(deviceRequest(`/iclock/querydata?SN=${SN}&type=tabledata&cmdid=9&tablename=user&count=1`, { method: "POST", body: "pin=9988" }), ENV, upstream.impl);
  assert.equal(upstream.calls.length, 1);
});

// ── Remote face enrolment: the device captures and uploads; the relay hands the face back ──
const TMP = Buffer.alloc(567, 7).toString("base64");
const PHOTO = Buffer.alloc(3000, 9).toString("base64");
const bioUpload = (pin = "9993") =>
  deviceRequest(`/iclock/cdata.aspx?SN=${SN}&type=BioData`, {
    method: "POST",
    body: ["type=9", `pin=${pin}`, "no=0", "major_ver=40", "minor_ver=1", `tmp=${TMP}`, `biophoto=${PHOTO}`].join("\t"),
    headers: { "content-type": "application/push;charset=UTF-8" },
  });
const HANDBACK = (pin = "9993") => new RegExp(`^C:(2\\d{9}):DATA UPDATE biodata Pin=${pin}\\tNo=0\\tIndex=0\\tValid=1\\tDuress=0\\tType=9\\tMajorVer=40\\tMinorVer=1\\tFormat=0\\tTmp=${TMP}\\n$`);

await test("hand-back: the device is told OK, and its next check-in gets the face back as DATA UPDATE biodata, once", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl); // heartbeat, so the following check-ins are the desk's own
  upstream.calls.length = 0;
  const upload = await relay(bioUpload(), env, upstream.impl);
  assert.equal(upload.status, 200);
  assert.equal(await upload.text(), "OK");
  fd.clock.now += 3000;
  const reply = await (await relay(poll(), env, upstream.impl)).text();
  assert.match(reply, HANDBACK());
  fd.clock.now += 3000;
  assert.equal(await (await relay(poll(), env, upstream.impl)).text(), "OK", "given back once, then forgotten");
});

await test("hand-back: fingerprint capture is returned as templatev10 without forwarding its template", async () => {
  const fd = frontDesk();
  const upstream = fakeFetch(() => new Response("OK"));
  const body = ["type=1", "pin=149", "no=6", "major_ver=10", "minor_ver=0", `tmp=${TMP}`].join("\t");
  const upload = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&type=BioData`, { method: "POST", body }), DESK_ENV(fd.namespace), upstream.impl);
  assert.equal(upload.status, 200);
  assert.ok(!upstream.calls[0].init.body.includes(TMP));
  const reply = await (await relay(poll(), DESK_ENV(fd.namespace), upstream.impl)).text();
  assert.match(reply, new RegExp(`^C:2\\d{9}:DATA UPDATE templatev10 Pin=149\\tFingerID=6\\tValid=1\\tTemplate=${TMP}\\n$`));
});

await test("hand-back: the template never reaches the app, the photo and the rest do", async () => {
  const fd = frontDesk();
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(bioUpload(), DESK_ENV(fd.namespace), upstream.impl);
  assert.equal(upstream.calls.length, 1);
  const sent = upstream.calls[0].init.body;
  assert.ok(!sent.includes(TMP) && !/(^|\t)tmp=/i.test(sent), "no template upstream");
  assert.ok(sent.includes(`biophoto=${PHOTO}`) && sent.includes("pin=9993"));
  assert.equal(upstream.calls[0].url, `https://www.myfitdesk.app/iclock/cdata.aspx?SN=${SN}&type=BioData`);
});

await test("hand-back: a check-in being held open is released at once with the face", async () => {
  const fd = frontDesk({ hold: 400, tuning: TINY });
  const env = HOLD_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl); // heartbeat
  const held = settled(relay(poll(), env, upstream.impl));
  await sleep(20);
  assert.equal(held.done, false, "held open");
  await relay(bioUpload(), env, upstream.impl);
  await sleep(20);
  assert.equal(held.done, true, "released by the hand-back");
  assert.match(await held.value.text(), HANDBACK());
});

await test("hand-back: installation results reach the app and are never swallowed by the relay", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(bioUpload(), env, upstream.impl);
  const id = /^C:(\d+):/.exec(await (await relay(poll(), env, upstream.impl)).text())[1];
  upstream.calls.length = 0;
  const report = await relay(deviceRequest(`/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: `ID=${id}&Return=0&CMD=DATA UPDATE\n` }), env, upstream.impl);
  assert.equal(await report.text(), "OK");
  assert.equal(upstream.calls.length, 1);
  const real = await relay(deviceRequest(`/iclock/devicecmd.aspx?SN=${SN}`, { method: "POST", body: "ID=7&Return=0&CMD=ENROLL_BIO\n" }), env, upstream.impl);
  assert.equal(real.status, 200);
  assert.equal(upstream.calls.length, 2, "a real command's result still goes to the app");
});

await test("hand-back: it is forgotten after two minutes, and a newer capture replaces an older one", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(poll(), env, upstream.impl);
  await relay(bioUpload("9993"), env, upstream.impl);
  fd.clock.now += 121_000;
  const expired = await (await relay(poll(), env, upstream.impl)).text();
  assert.doesNotMatch(expired, /DATA UPDATE biodata/, "too late to use");
  await relay(bioUpload("9993"), env, upstream.impl);
  await relay(bioUpload("9994"), env, upstream.impl);
  fd.clock.now += 3000;
  assert.match(await (await relay(poll(), env, upstream.impl)).text(), HANDBACK("9994"));
});

await test("hand-back: held for the right device only, in memory only, and nothing implausible is held", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const upstream = fakeFetch(() => new Response("OK"));
  await relay(bioUpload(), env, upstream.impl);
  assert.equal(await (await relay(poll("OTHER00000001"), env, upstream.impl)).text(), "OK", "another device is not given it");
  for (const stored of fd.storage.values()) for (const value of stored.values()) assert.ok(!String(value).includes(TMP), "never written to storage");
  // A fresh desk: the face above is still waiting for its own device.
  const fresh = frontDesk();
  const freshEnv = DESK_ENV(fresh.namespace);
  for (const body of [
    `type=1\tpin=9993\tno=0\tmajor_ver=40\tminor_ver=1\ttmp=${TMP}`,
    `type=9\tpin=9993\tno=0\tmajor_ver=40\tminor_ver=1\ttmp=short`,
    `type=9\tpin=0\tno=0\tmajor_ver=40\tminor_ver=1\ttmp=${TMP}`,
  ]) {
    await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&type=BioData`, { method: "POST", body }), freshEnv, upstream.impl);
    fresh.clock.now += 3000;
    assert.doesNotMatch(await (await relay(poll(), freshEnv, upstream.impl)).text(), /DATA UPDATE biodata/, body.slice(0, 30));
  }
});

await test("hand-back: with no desk nothing can be held or authorized", async () => {
  const upstream = fakeFetch(() => new Response("OK"));
  const res = await relay(bioUpload(), ENV, upstream.impl);
  assert.equal(await res.text(), "OK");
  assert.equal(upstream.calls.length, 0);
});

await test("hand-back: an app that is down never makes the device resend the face", async () => {
  const fd = frontDesk();
  const env = DESK_ENV(fd.namespace);
  const down = fakeFetch(() => { throw new Error("offline"); });
  const res = await relay(bioUpload(), env, down.impl);
  assert.equal(res.status, 200);
  fd.clock.now += 3000;
  assert.doesNotMatch(await (await relay(poll(), env, down.impl)).text(), /DATA UPDATE biodata/, "no authorization, no template installation");
});

await test("security: unknown serials and wrong/missing network addresses are rejected before creating a desk or forwarding", async () => {
  for (const [serial, ip] of [["UNKNOWN", "203.0.113.7"], [SN, "203.0.113.8"], [SN, ""]]) {
    const upstream = fakeFetch(); let addressed = false;
    const env = { ...ENV, DESK: { idFromName() { addressed = true; throw Error("must not run"); } } };
    const res = await relay(deviceRequest(`/iclock/getrequest?SN=${serial}`, { headers: { "cf-connecting-ip": ip } }), env, upstream.impl);
    assert.equal(res.status,403); assert.equal(addressed,false); assert.equal(upstream.calls.length,0);
  }
  assert.equal((await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`, { headers: { "cf-worker":"same-zone.example" } }),ENV,fakeFetch().impl)).status,403);
});
await test("security: missing configuration, rate limiting and limiter outages fail closed", async () => {
  for (const missing of ["ESSL_RELAY_SECRET","DEVICE_NETWORK_ALLOWLIST","DEVICE_RATE_LIMITER"]) {
    const env = { ...ENV, [missing]:undefined };
    assert.equal((await relay(poll(),env,fakeFetch().impl)).status,503);
  }
  const upstream = fakeFetch();
  assert.equal((await relay(poll(),{...ENV,DEVICE_RATE_LIMITER:{limit:async()=>({success:false})}},upstream.impl)).status,429);
  assert.equal((await relay(poll(),{...ENV,DEVICE_RATE_LIMITER:{limit:async()=>{throw Error("offline");}}},upstream.impl)).status,503);
  assert.equal(upstream.calls.length,0);
});
// ── The registry decides, not the device's address ──
const REGISTRY_ENV = { ...ENV, REGISTRY_CHECK: undefined, NETWORK_PINNING: undefined, DEVICE_NETWORK_ALLOWLIST: undefined };
/** An app that knows the serial or not, answering the relay's `mfd_discover` ping like the real receiver. */
const registryApp = (known) => fakeFetch((url) =>
  new URL(url).searchParams.has("mfd_discover") ? new Response("OK", { status: 200, headers: { "x-essl-known": known ? "1" : "0" } }) : new Response("OK"));
const ipv6 = "2405:201:c038:e064:ba41:d9ff:fe11:b6d9";

await test("registry: an unlinked serial is offered to the admin from ANY address, gets a bare OK, and costs no desk or forwarding", async () => {
  for (const ip of ["203.0.113.7", "223.185.46.97", ipv6, ""]) {
    resetRegistryCache();
    const upstream = registryApp(false); let addressed = false;
    const env = { ...REGISTRY_ENV, DESK: { idFromName() { addressed = true; throw Error("must not run"); } } };
    const res = await relay(deviceRequest(`/iclock/cdata.aspx?SN=NEWDEVICE001&options=all&DeviceType=acc`, { headers: { "cf-connecting-ip": ip } }), env, upstream.impl);
    assert.equal(res.status, 200); assert.equal(await res.text(), "OK");
    assert.equal(addressed, false, "no front desk is created for an unknown serial");
    assert.equal(upstream.calls.length, 1, "exactly one question to the app");
    const asked = new URL(upstream.calls[0].url);
    assert.equal(asked.pathname, "/iclock/getrequest"); assert.equal(asked.searchParams.get("mfd_discover"), "1");
    assert.equal(asked.searchParams.get("SN"), "NEWDEVICE001");
    assert.equal(upstream.calls[0].init.method ?? "GET", "GET"); assert.equal(upstream.calls[0].init.body, undefined);
    assert.ok(upstream.calls[0].init.headers["x-essl-relay-signature"], "signed");
  }
});
await test("registry: the answer is remembered, so a device calling every 15 s costs one question a minute at most", async () => {
  resetRegistryCache();
  const upstream = registryApp(false);
  for (let i = 0; i < 5; i++) await relay(deviceRequest(`/iclock/cdata.aspx?SN=NEWDEVICE002&options=all`), REGISTRY_ENV, upstream.impl);
  assert.equal(upstream.calls.length, 1);
});
await test("registry: a linked serial is served from an address nobody listed, ipv4 or ipv6", async () => {
  for (const ip of ["198.51.100.99", ipv6]) {
    resetRegistryCache();
    const upstream = registryApp(true);
    const res = await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`, { headers: { "cf-connecting-ip": ip } }), REGISTRY_ENV, upstream.impl);
    assert.equal(res.status, 200);
    assert.equal(upstream.calls.length, 2, "the question, then the device's own request");
    assert.equal(new URL(upstream.calls[1].url).searchParams.has("mfd_discover"), false);
  }
});
await test("registry: an app that predates the question (no answer header) is treated as linked, as before", async () => {
  resetRegistryCache();
  const upstream = fakeFetch();
  await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`), REGISTRY_ENV, upstream.impl);
  assert.equal(upstream.calls.length, 2);
});
await test("registry: a linked serial whose gym is switched off (403) still takes the normal path", async () => {
  resetRegistryCache();
  const upstream = fakeFetch(() => new Response("Forbidden", { status: 403 }));
  const res = await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`), REGISTRY_ENV, upstream.impl);
  assert.equal(res.status, 503, "answered as before: the device keeps its records");
  assert.equal(upstream.calls.length, 2);
});
await test("registry: an app that cannot answer makes the device retry; a flood of new serials is limited", async () => {
  resetRegistryCache();
  const down = fakeFetch(() => { throw new Error("offline"); });
  assert.equal((await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`), REGISTRY_ENV, down.impl)).status, 503);
  resetRegistryCache();
  const busy = { ...REGISTRY_ENV, DEVICE_RATE_LIMITER: { limit: async ({ key }) => ({ success: key !== "registry-lookup" }) } };
  const upstream = registryApp(false);
  assert.equal((await relay(deviceRequest(`/iclock/getrequest?SN=FLOOD0001`), busy, upstream.impl)).status, 429);
  assert.equal(upstream.calls.length, 0, "the app is not asked once the limit is hit");
});
await test("registry: strict address pinning is still available as an opt-in, and the registry switch turns the question off", async () => {
  resetRegistryCache();
  const upstream = registryApp(true);
  const strict = { ...REGISTRY_ENV, NETWORK_PINNING: "strict", DEVICE_NETWORK_ALLOWLIST: JSON.stringify({ [SN]: ["203.0.113.7"] }) };
  assert.equal((await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`, { headers: { "cf-connecting-ip": "198.51.100.9" } }), strict, upstream.impl)).status, 403);
  assert.equal(upstream.calls.length, 0);
  const off = fakeFetch();
  await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`), { ...REGISTRY_ENV, REGISTRY_CHECK: "off" }, off.impl);
  assert.equal(off.calls.length, 1, "no question when switched off");
});
await test("registry: a same-zone Worker subrequest is still refused", async () => {
  resetRegistryCache();
  const upstream = registryApp(true);
  assert.equal((await relay(deviceRequest(`/iclock/getrequest?SN=${SN}`, { headers: { "cf-worker": "x.example" } }), REGISTRY_ENV, upstream.impl)).status, 403);
  assert.equal(upstream.calls.length, 0);
});

await test("security: a successful upstream without explicit authorization, or a mismatched PIN, cannot install a template", async () => {
  for (const pin of [null,"other-pin"]) {
    const fd = frontDesk(); const env = DESK_ENV(fd.namespace);
    const upstream = async () => new Response("OK",{headers:pin?{"x-essl-handback-authorized":pin}:{}});
    await relay(bioUpload(),env,upstream);
    assert.doesNotMatch(await (await relay(poll(),env,upstream)).text(),/DATA UPDATE biodata/);
  }
});

await test("hand-back: a revoked held attempt is discarded without installing", async () => {
 const fd=frontDesk();const env=DESK_ENV(fd.namespace);
 const upstream=fakeFetch();await relay(bioUpload(),env,upstream.impl);
 const refused=async()=>new Response("Forbidden",{status:403});
 assert.doesNotMatch(await (await relay(poll(),env,refused)).text(),/DATA UPDATE biodata/);
});

// ── Offline detection: the desk tells the app once when a device goes quiet (0153) ──
/** A real desk whose "tell the app" step is recorded, with a clock and alarm the test drives. */
function watchedDesk(options = {}) {
  const stored = new Map();
  const clock = { now: 1_000_000 };
  const reports = [];
  const alarms = [];
  class Watched extends DeviceDesk {
    async reportOffline(serial) {
      if (options.onReport) await options.onReport(serial, this);
      if (options.failures > 0) { options.failures--; throw new Error("app unavailable"); }
      reports.push(serial);
    }
  }
  const desk = new Watched({
    storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v), setAlarm: async (t) => void alarms.push(t) },
    blockConcurrencyWhile: (fn) => fn(),
  });
  desk.clock = () => clock.now;
  if (options.hold) stored.set("hold", options.hold);
  if (options.tuning) desk.tuning = { ...desk.tuning, ...options.tuning };
  const call = (op, body = {}) => desk.fetch(new Request(`https://desk/${op}`, { method: "POST", body: JSON.stringify(body) }));
  const touch = () => call("touch", { serial: SN });
  const checkin = async (maxHoldMs = 0) => (await call("poll", { serial: SN, maxHoldMs })).json();
  /** Move time on and let the alarm look, as Cloudflare would. */
  const tick = async (ms) => { clock.now += ms; await desk.alarm(); };
  return { desk, clock, reports, alarms, touch, checkin, tick, call };
}

await test("offline: a device that goes quiet is reported once, after OFFLINE_AFTER_MS, and the alarm then stops", async () => {
  const w = watchedDesk();
  await w.touch();
  assert.equal(w.alarms.length, 1, "hearing it arms the alarm");
  for (let elapsed = OFFLINE_CHECK_MS; elapsed < OFFLINE_AFTER_MS; elapsed += OFFLINE_CHECK_MS) await w.tick(OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, [], "quiet for less than the limit: not yet");
  await w.tick(OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, [SN], "past the limit: told once");
  const armed = w.alarms.length;
  await w.tick(60_000);
  await w.tick(60_000);
  assert.deepEqual(w.reports, [SN], "never told twice for one outage");
  assert.equal(w.alarms.length, armed, "and the alarm stops, costing nothing while the device is away");
});

await test("offline: a device that keeps pinging is never reported", async () => {
  const w = watchedDesk();
  await w.touch();
  for (let i = 0; i < 40; i++) {
    w.clock.now += 3000;
    await w.touch();
    if (i % 2 === 0) await w.desk.alarm();
  }
  assert.deepEqual(w.reports, []);
});

await test("offline: after a report, the very next check-in goes to the app even though one was forwarded seconds ago", async () => {
  const w = watchedDesk();
  assert.equal((await w.checkin()).forward, true, "first check-in is a heartbeat");
  w.clock.now += 3000;
  assert.equal((await w.checkin()).forward, false, "a routine one is answered at the desk");
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, [SN]);
  w.clock.now += 2000;
  assert.equal((await w.checkin()).forward, true, "the device is back: the app learns it now, not at the next minute");
  w.clock.now += 3000;
  assert.equal((await w.checkin()).forward, false, "then routine again");
});

await test("offline: a device that returns and goes quiet again is reported again", async () => {
  const w = watchedDesk();
  await w.touch();
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  await w.touch();
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, [SN, SN]);
});

await test("offline: a check-in being held open counts as the device talking", async () => {
  const w = watchedDesk({ hold: 400, tuning: { min: 10 } });
  await w.checkin(); // heartbeat
  w.clock.now += 3000;
  const held = w.checkin(30_000); // parks for the hold; the device sends nothing else meanwhile
  await new Promise((resolve) => setTimeout(resolve, 20));
  await w.tick(OFFLINE_AFTER_MS * 3);
  assert.deepEqual(w.reports, [], "a long hold is not silence");
  await w.call("signal", {});
  await held;
});

await test("offline: a report the app did not take is retried a few times, then left to the app's own 3-minute rule", async () => {
  const options = { failures: 100 };
  const w = watchedDesk(options);
  await w.touch();
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  const armedAfterFirst = w.alarms.length;
  // Cloudflare only wakes the desk when an alarm is set, so tick only while one is.
  let armed = w.alarms.length;
  for (let i = 0; i < 10; i++) {
    await w.tick(OFFLINE_CHECK_MS);
    if (w.alarms.length === armed) break;
    armed = w.alarms.length;
  }
  assert.deepEqual(w.reports, []);
  assert.equal(options.failures, 96, "exactly four attempts were made, not one every five seconds forever");
  assert.equal(w.alarms.length - armedAfterFirst, 2, "the first retry was armed by the first attempt; two more follow, then it gives up");
});

await test("offline: one failed report followed by a good one still tells the app", async () => {
  const w = watchedDesk({ failures: 1 });
  await w.touch();
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, []);
  await w.tick(OFFLINE_CHECK_MS);
  assert.deepEqual(w.reports, [SN]);
});

await test("offline: a device that speaks while its report is in flight is not left marked offline in the desk", async () => {
  const w = watchedDesk({ onReport: async (_serial, desk) => { desk.clock = () => w.clock.now; await w.touch(); } });
  await w.touch();
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  assert.equal(w.reports.length, 1);
  await w.tick(OFFLINE_AFTER_MS + OFFLINE_CHECK_MS);
  assert.equal(w.reports.length, 2, "heard during the report, so quiet again later is a new outage");
});

await test("offline: a desk that has never been told which device it is cannot report anything", async () => {
  const w = watchedDesk();
  await w.tick(60_000);
  assert.deepEqual(w.reports, []);
});

await test("offline: after the desk restarts, a device that is still there is not reported, one that is gone is", async () => {
  const w = watchedDesk();
  await w.touch();
  const stored = new Map([["serial", SN]]);
  const reborn = new DeviceDesk({ storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v), setAlarm: async () => {} }, blockConcurrencyWhile: (fn) => fn() });
  const reports = [];
  reborn.reportOffline = async (serial) => void reports.push(serial);
  await new Promise((resolve) => setTimeout(resolve, 0)); // Cloudflare finishes loading before delivering any event
  let now = 5_000_000;
  reborn.clock = () => now;
  await reborn.alarm();
  assert.deepEqual(reports, [], "a fresh desk gives the device a full window before judging");
  now += OFFLINE_AFTER_MS + OFFLINE_CHECK_MS;
  await reborn.alarm();
  assert.deepEqual(reports, [SN]);
});

await test("relay: pings tell the desk the device is there, at most every few seconds, and a check-in does not (it tells the desk itself)", async () => {
  resetTouchThrottle();
  const touched = [];
  const waited = [];
  const stub = {
    touch: async (serial) => void touched.push(serial),
    poll: async () => ({ forward: false, version: 0 }),
    settle: async () => {}, signal: async () => {}, result: async () => {}, putHandback: async () => {},
  };
  const ctx = { waitUntil: (p) => void waited.push(p) };
  for (let i = 0; i < 5; i++) assert.equal(await (await relay(deviceRequest(`/iclock/ping.aspx?SN=${SN}`), ENV, fakeFetch().impl, stub, ctx)).text(), "OK");
  assert.deepEqual(touched, [SN], "five pings in a moment: one touch");
  assert.equal(waited.length, 1, "the touch is allowed to finish after the reply");
  touched.length = 0; resetTouchThrottle();
  await relay(poll(), ENV, fakeFetch().impl, stub, ctx);
  assert.deepEqual(touched, [], "a check-in reaches the desk through poll, not touch");
  const failing = { ...stub, touch: async () => { throw new Error("desk down"); } };
  resetTouchThrottle();
  assert.equal((await relay(deviceRequest(`/iclock/ping.aspx?SN=${SN}`), ENV, fakeFetch().impl, failing, ctx)).status, 200, "a desk that cannot be reached never fails the device's ping");
  await Promise.all(waited);
});

await test("relay: the offline report is a signed GET to the app saying exactly which device, and fails loudly when the app refuses", async () => {
  const upstream = fakeFetch(() => new Response("OK"));
  await reportDeviceOffline({ ...ENV, VERCEL_PROTECTION_BYPASS: "bypass" }, SN, upstream.impl);
  assert.equal(upstream.calls.length, 1);
  const { url, init } = upstream.calls[0];
  assert.equal(url, `https://www.myfitdesk.app/iclock/getrequest?SN=${SN}&mfd_presence=offline`);
  assert.equal(init.method ?? "GET", "GET");
  assert.ok(init.headers["x-essl-relay-signature"], "signed");
  assert.equal(init.headers["x-vercel-protection-bypass"], "bypass");
  assert.equal(init.redirect, "manual");
  const refused = fakeFetch(() => new Response("Forbidden", { status: 403 }));
  await assert.rejects(reportDeviceOffline(ENV, SN, refused.impl), /refused/);
  await assert.rejects(reportDeviceOffline({ ...ENV, ESSL_RELAY_SECRET: undefined }, SN, upstream.impl), /secret/);
});
const MIRROR = {
  MIRROR_ORIGIN: "https://dev.myfitdesk.app/",
  MIRROR_RELAY_SECRET: "a-different-mirror-key-with-32-or-more-chars",
  MIRROR_VERCEL_PROTECTION_BYPASS: "dev-bypass",
};
function waitUntilBag() {
  const pending = [];
  return { ctx: { waitUntil: (p) => pending.push(p) }, settle: () => Promise.all(pending) };
}

await test("mirror: a forwarded upload is also sent, signed with the mirror's own key, flagged mfd_mirror, and the device only sees the owner's reply", async () => {
  const upstream = fakeFetch((url) => new Response(url.includes("dev.") ? "MIRROR-REPLY" : "OK: 1"));
  const bag = waitUntilBag();
  const res = await relay(
    deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`, { method: "POST", body: ATTLOG, headers: { "content-type": "text/plain" } }),
    { ...ENV, ...MIRROR }, upstream.impl, null, bag.ctx,
  );
  await bag.settle();
  assert.equal(await res.text(), "OK: 1");
  assert.equal(upstream.calls.length, 2);
  assert.equal(upstream.calls[0].url, `https://www.myfitdesk.app/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999`);
  const copy = upstream.calls[1];
  assert.equal(copy.url, `https://dev.myfitdesk.app/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=9999&mfd_mirror=1`);
  assert.equal(copy.init.body, ATTLOG);
  assert.equal(copy.init.headers["x-vercel-protection-bypass"], "dev-bypass");
  assert.notEqual(copy.init.headers["x-essl-relay-signature"], upstream.calls[0].init.headers["x-essl-relay-signature"]);
  assert.equal(upstream.calls[0].init.headers["x-vercel-protection-bypass"], undefined, "the owner does not get the mirror's bypass");
});

await test("mirror: a failing mirror never changes the device's answer, and nothing is mirrored when the owner refused", async () => {
  const down = fakeFetch((url) => { if (url.includes("dev.")) throw new Error("dev down"); return new Response("OK"); });
  const bag = waitUntilBag();
  const res = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=1`, { method: "POST", body: ATTLOG }), { ...ENV, ...MIRROR }, down.impl, null, bag.ctx);
  await bag.settle();
  assert.equal(res.status, 200);
  const refused = fakeFetch(() => new Response("no", { status: 503 }));
  const bag2 = waitUntilBag();
  const res2 = await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=1`, { method: "POST", body: ATTLOG }), { ...ENV, ...MIRROR }, refused.impl, null, bag2.ctx);
  await bag2.settle();
  assert.equal(res2.status, 503);
  assert.equal(refused.calls.length, 1, "no mirror copy of something the owner did not accept");
});

await test("mirror: off without an origin or with a short key, and biometric uploads are never mirrored", async () => {
  for (const env of [{ ...ENV }, { ...ENV, MIRROR_ORIGIN: MIRROR.MIRROR_ORIGIN, MIRROR_RELAY_SECRET: "short" }]) {
    const upstream = fakeFetch();
    const bag = waitUntilBag();
    await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=ATTLOG&Stamp=1`, { method: "POST", body: ATTLOG }), env, upstream.impl, null, bag.ctx);
    await bag.settle();
    assert.equal(upstream.calls.length, 1);
  }
  const upstream = fakeFetch();
  const bag = waitUntilBag();
  await relay(deviceRequest(`/iclock/cdata.aspx?SN=${SN}&table=BIODATA`, { method: "POST", body: "BIODATA Pin=7\tNo=0\tType=9\tTmp=AAAA\n" }), { ...ENV, ...MIRROR }, upstream.impl, null, bag.ctx);
  await bag.settle();
  assert.ok(upstream.calls.every((c) => !c.url.includes("dev.myfitdesk.app")), "no template ever goes to the mirror");
});

await test("mirror: the offline report reaches both environments, and a dead mirror does not fail it", async () => {
  const both = fakeFetch();
  await reportDeviceOffline({ ...ENV, ...MIRROR }, SN, both.impl);
  assert.deepEqual(both.calls.map((c) => new URL(c.url).origin), ["https://www.myfitdesk.app", "https://dev.myfitdesk.app"]);
  assert.equal(both.calls[1].init.headers["x-vercel-protection-bypass"], "dev-bypass");
  const deadMirror = fakeFetch((url) => { if (url.includes("dev.")) throw new Error("down"); return new Response("OK"); });
  await reportDeviceOffline({ ...ENV, ...MIRROR }, SN, deadMirror.impl);
});
await test("K90 owner confirmation uses the edge-observed connection and returns only its short-lived proof", async () => {
  const origin = "https://www.myfitdesk.app";
  const challenge = crypto.randomUUID();
  const proof = crypto.randomUUID();
  const env = { ...ENV, K90_BACKUP_SERIAL: SN, K90_BACKUP_RPC_URL: "https://test.supabase.co/rest/v1/rpc/k90_fingerprint_relay",
    K90_BACKUP_RELAY_TOKEN: "a".repeat(64), K90_BACKUP_ANON_KEY: "test" };
  const { impl, calls } = fakeFetch(() => Response.json({ proof, secret: "private" }));
  const send = headers => k90NetworkProof(new Request("https://push.myfitdesk.app/_k90/network-proof", {
    method: "POST", headers, body: new URLSearchParams({ serial: SN, challenge, peer: "192.0.2.99" }),
  }), env, impl);
  const edge = { origin, "cf-connecting-ip": "203.0.113.38", "x-forwarded-for": "192.0.2.99" };
  assert.equal((await send({ origin })).status,403);
  assert.equal((await send({ ...edge, origin: "https://other.example" })).status,403);
  assert.equal((await send({ ...edge, "cf-worker": "another.example" })).status,403);
  assert.equal(calls.length,0);
  const response = await send(edge);
  assert.equal(response.headers.get("access-control-allow-origin"),origin);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.deepEqual(await response.json(),{ proof });
  assert.equal(JSON.parse(calls[0].init.body).p_peer,edge["cf-connecting-ip"]);
  assert.equal(JSON.parse(calls[0].init.body).p_operation,"network_proof");
});
await test("K90 backs up the card under its enrollment key and verifies the restored value", async () => {
  const { k90RelayFor } = await import("../workers/essl-relay/src/k90-fingerprint.ts");
  const id = 1870000001;
  const pin = "TEST1";
  const enrollmentId = "00000000-0000-0000-0000-000000000011";
  let action = "capture", ciphertext, verified = 0;
  const relay = k90RelayFor({
    K90_BACKUP_SERIAL: "TEST", K90_BACKUP_RELAY_TOKEN: "0".repeat(64), K90_BACKUP_ANON_KEY: "test",
    K90_BACKUP_RPC_URL: "https://test.supabase.co/rest/v1/rpc/k90_fingerprint_relay"
  }, "TEST", "192.0.2.1", async (_url, init) => {
    const args = JSON.parse(init.body);
    assert.ok(!init.body.includes("0000123456"));
    if (args.p_operation === "commit_card") {
      if (action === "capture") ciphertext = args.p_ciphertext;
      else { assert.equal(args.p_ciphertext,ciphertext); verified++; }
      return Response.json({ handled: true });
    }
    return Response.json({ id: action === "restore" ? 1800000001 : id, cardAction: action, pin,
      userCommand: "DATA UPDATE USERINFO PIN=TEST1\tName=Test\tCard=0", enrollmentId, keyHex: "ab".repeat(32), ciphertext });
  });
  const row = "USER PIN=TEST1\tName=Test\tCard=0000123456\tPri=0";
  assert.match(await relay.command(), /DATA QUERY USERINFO PIN=TEST1/);
  assert.ok(!(await relay.capture(row)).includes("0000123456"));
  assert.ok(ciphertext);
  action = "restore";
  assert.equal(await relay.command(), "C:1800000001:DATA UPDATE USERINFO PIN=TEST1\tName=Test\tCard=0000123456\n");
  action = "verify";
  await relay.capture(row.replace("0000123456", "99999"));
  await relay.capture(row.replace("TEST1","OTHER"));
  await relay.capture(row + "\tPasswd=1");
  await relay.capture(row + "\n" + row);
  assert.equal(verified,0);
  await relay.capture(row);
  assert.equal(verified,1);
  await relay.capture("USER PIN=OTHER\tCard=9876\n" + row);
  assert.equal(verified,2);
});

console.log(`\n${checks} eSSL relay checks passed`);
