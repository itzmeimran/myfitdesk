// eSSL ADMS relay (workers/essl-relay): what it forwards, what it answers
// itself, and how it fails. Request shapes are a real device's (2026-10-21).
// Run: npm run test:essl-relay
import assert from "node:assert/strict";
import { relay } from "../workers/essl-relay/src/index.ts";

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

console.log(`\n${checks} eSSL relay checks passed`);
