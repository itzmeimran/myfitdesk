/** Focused resolver contract tests. Real PostgREST builder, fixture responses;
 * no live database/storage writes and no claim to exercise deployed RLS. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { PostgrestClient } from "@supabase/postgrest-js";

const require = createRequire(import.meta.url);
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let row = { id_card_path: "org/members/member/id-card.pdf", id_card_url: null };
let signed = "https://signed.example/id-card.pdf?private=signature";
let authenticated = true;
let lastQuery;
const signedCalls = [];
const client = new PostgrestClient("https://fixture.supabase.co/rest/v1", {
  fetch: async url => {
    lastQuery = new URL(url);
    return new Response(JSON.stringify(row ? [row] : []), { headers: { "Content-Type": "application/json" } });
  },
});
const module = { exports: {} };
const source = readFileSync(new URL("../src/features/members/id-card-actions.ts", import.meta.url), "utf8");
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
runInNewContext(output, {
  module, exports: module.exports,
  require: name => {
    if (name === "@/core/auth/get-session-context") return { getSessionContext: async () => {
      if (!authenticated) throw new Error("Unauthenticated");
      return { organization: { id: "organization-1" }, role: "trainer" };
    } };
    if (name === "@/core/db/server-client") return { createClient: async () => client };
    if (name === "@/core/storage/id-card-storage") return { getMemberIdCardUrl: async (...args) => { signedCalls.push(args); return signed; } };
    if (name === "@/core/storage/avatar-limits") return { isPdfPath: path => /\.pdf(\?|$)/i.test(path) };
    return require(name);
  },
});
const { resolveMemberIdCard } = module.exports;
const normalize = value => JSON.parse(JSON.stringify(value));
let count = 0;
async function check(name, work) { await work(); count++; console.log(`PASS ${name}`); }

await check("invalid IDs cannot reach the member query or storage signer", async () => {
  assert.ok((await resolveMemberIdCard("other-org/object.pdf")).error);
  assert.equal(lastQuery, undefined); assert.equal(signedCalls.length, 0);
});
await check("session is required before querying/signing", async () => {
  authenticated = false;
  await assert.rejects(resolveMemberIdCard(id), /Unauthenticated/);
  assert.equal(lastQuery, undefined); authenticated = true;
});
await check("trainer reads retain the session client, org/member/deleted filters, and return no key", async () => {
  const result = await resolveMemberIdCard(id);
  assert.deepEqual(normalize(result), { url: signed, isPdf: true, error: null });
  assert.equal(lastQuery.searchParams.get("id"), `eq.${id}`);
  assert.equal(lastQuery.searchParams.get("organization_id"), "eq.organization-1");
  assert.equal(lastQuery.searchParams.get("deleted_at"), "is.null");
  assert.equal(signedCalls[0][0], client);
  assert.deepEqual(signedCalls[0].slice(1), ["organization-1", row.id_card_path]);
  assert.equal(Object.hasOwn(result, "id_card_path"), false);
});
await check("an RLS-hidden/missing member never gets signed", async () => {
  const before = signedCalls.length; row = null;
  const result = await resolveMemberIdCard(id);
  assert.ok(result.error); assert.equal(result.url, null); assert.equal(signedCalls.length, before);
});
await check("optional empty document stays empty", async () => {
  row = { id_card_path: null, id_card_url: null };
  assert.deepEqual(normalize(await resolveMemberIdCard(id)), { url: null, isPdf: false, error: null });
});
await check("legacy image paths use the existing signer and type detection", async () => {
  row = { id_card_path: null, id_card_url: "org/members/member/id-card.webp" };
  assert.equal((await resolveMemberIdCard(id)).isPdf, false);
  assert.equal(signedCalls.at(-1)[2], row.id_card_url);
});
await check("signing failure is an error rather than a missing document", async () => {
  signed = null;
  const result = await resolveMemberIdCard(id);
  assert.ok(result.error); assert.equal(result.url, null);
});
console.log(`${count} focused member ID-document checks passed.`);
