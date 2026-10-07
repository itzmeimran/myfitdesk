/** Focused signup error/retry checks; no external requests. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/core/db/server-client") return { url: "signup-test:client", shortCircuit: true };
    if (specifier === "next/navigation") return { url: "signup-test:navigation", shortCircuit: true };
    if (specifier === "@/core/storage/process-logo-image") return { url: "signup-test:image", shortCircuit: true };
    if (specifier === "@/core/storage/gym-logo-storage") return { url: "signup-test:storage", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "signup-test:client") {
      return { format: "module", source: "export async function createClient() { return globalThis.__signupClient; }", shortCircuit: true };
    }
    if (url === "signup-test:navigation") {
      return { format: "module", source: "export function redirect(url) { throw Object.assign(new Error('Redirect'), { url }); }", shortCircuit: true };
    }
    if (url === "signup-test:image") {
      return { format: "module", source: "export function processLogoImage() { throw new Error('Unexpected logo processing'); }", shortCircuit: true };
    }
    if (url === "signup-test:storage") {
      return { format: "module", source: "export const gymLogoKey = id => id; export function uploadGymLogoObject() { throw new Error('Unexpected logo upload'); } export function deleteGymLogoObject() { throw new Error('Unexpected logo deletion'); }", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://signup-test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const { completeGymSignup } = await import("@/features/onboarding/actions");
const previous = { error: null };

function form(overrides = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    firstName: "Audit", lastName: "", gymName: "Audit gym", phone: "",
    contactPhone: "9876543210", address: "100 Test Street", country: "India",
    state: "Karnataka", city: "Bengaluru", postalCode: "560038", ...overrides,
  })) data.set(key, value);
  return data;
}

function client(responses, profileError = null) {
  const calls = [];
  let profileUpdates = 0;
  globalThis.__signupClient = {
    async rpc(name, args) {
      calls.push({ name, args });
      assert.equal(name, "complete_gym_signup");
      assert.ok(responses.length, "unexpected extra signup attempt");
      return responses.shift();
    },
    from(table) {
      assert.equal(table, "organizations");
      return { update: () => ({ eq: async () => { profileUpdates++; return { error: profileError }; } }) };
    },
  };
  return { calls, get profileUpdates() { return profileUpdates; } };
}

const phoneConflict = { code: "23505", message: "This mobile number is already linked to another login." };
let db = client([{ data: null, error: phoneConflict }]);
let result = await completeGymSignup(previous, form());
assert.match(result.error, /already linked to another account/);
assert.match(result.error, /Sign in to that account/);
assert.equal(db.calls.length, 1, "a phone conflict cannot be fixed by a new slug");
assert.equal(db.calls[0].args.p_owner_phone, "+919876543210", "blank owner phone falls back to contact phone");
assert.equal(db.profileUpdates, 0, "a failed transaction must not save profile details");

const reserved = { code: "23505", message: "This mobile number is reserved for a pending gym owner invitation." };
db = client([{ data: null, error: reserved }]);
assert.deepEqual(await completeGymSignup(previous, form()), { error: reserved.message });
assert.equal(db.calls.length, 1, "invitation reservations must not be retried as slug collisions");

const slugConflict = { code: "23505", message: 'duplicate key value violates unique constraint "organizations_slug_key"' };
db = client([{ data: null, error: slugConflict }, { data: "org-1", error: null }]);
await assert.rejects(completeGymSignup(previous, form({ phone: "9123456789" })), (error) => error.url === "/onboarding/subscription");
assert.equal(db.calls.length, 2);
assert.notEqual(db.calls[0].args.p_org_slug, db.calls[1].args.p_org_slug);
assert.equal(db.calls[0].args.p_owner_phone, "+919123456789", "an explicit owner phone overrides contact phone");
assert.equal(db.profileUpdates, 1);

db = client([{ data: null, error: slugConflict }, { data: null, error: slugConflict }]);
assert.match((await completeGymSignup(previous, form())).error, /Couldn't create your gym/);
assert.equal(db.calls.length, 2, "slug retries must be bounded");

const denied = { code: "42501", message: "Permission denied" };
db = client([{ data: null, error: denied }]);
assert.deepEqual(await completeGymSignup(previous, form()), { error: denied.message });
assert.equal(db.calls.length, 1);

db = client([{ data: "org-1", error: null }], { message: "Profile update failed" });
result = await completeGymSignup(previous, form());
assert.match(result.error, /Your gym was created/);
assert.match(result.error, /Finish this from Settings/);

db = client([]);
assert.match((await completeGymSignup(previous, form({ contactPhone: "" }))).error, /contact phone/);
assert.equal(db.calls.length, 0, "validation must run before creating any gym");
console.log("Signup phone conflicts, invitation reservations, slug retries, profile failures and validation passed.");
