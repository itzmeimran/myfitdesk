// eSSL ADMS relay (workers/essl-relay): what it forwards, what it answers
// itself, and how it fails. Request shapes are a real device's (2026-10-21).
// Run: npm run test:essl-relay
import assert from "node:assert/strict";
import { relay, signal } from "../workers/essl-relay/src/index.ts";
import { DeviceDesk, HEARTBEAT_MS, deskClient } from "../workers/essl-relay/src/desk.ts";

let checks = 0;
async function test(name, run) {
  await run();
  checks++;
  console.log(`PASS ${name}`);
}

const SN = "NYU7252101091";
const DEVICE = "http://push.myfitdesk.app";
const ENV = { UPSTREAM_ORIGIN: "https://www.myfitdesk.app/" };
const ATTLOG = "9001\t2026-10-21 18:37:21\t255\t15\t0\t0\t0\t0\t0\t0\t\n";

/** A fetch stand-in that records calls and replies with `reply` (a Response, or a function returning one, or throwing). */
function fakeFetch(reply = () => new Response("OK", { status: 200 })) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return typeof reply === "function" ? reply(url, init) : reply;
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
function frontDesk() {
  const desks = new Map();
  const storage = new Map();
  const clock = { now: 1_000_000 };
  const namespace = {
    idFromName: (name) => name,
    get(id) {
      if (!desks.has(id)) {
        const stored = new Map();
        storage.set(id, stored);
        const desk = new DeviceDesk({
          storage: { get: async (k) => stored.get(k), put: async (k, v) => void stored.set(k, v) },
          blockConcurrencyWhile: (fn) => fn(),
        });
        desk.clock = () => clock.now;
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
  assert.ok(upstream.calls.every((c) => c.init.headers["x-essl-front-desk"] === "1"));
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

console.log(`\n${checks} eSSL relay checks passed`);
