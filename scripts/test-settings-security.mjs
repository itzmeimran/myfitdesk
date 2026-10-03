import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const state = globalThis.__settingsSecurityTest = {
  callerId: "owner", verifiedId: "owner", verificationError: null, allowed: true,
  updates: [], temporarySignOuts: [], callerSignOuts: [], emails: [], attempts: 0,
};
const stubs = {
  "@/core/auth/get-session-context": `export async function getSessionContext() { return {userId:globalThis.__settingsSecurityTest.callerId,email:'owner@example.com',role:'owner',organization:{id:'gym',name:'Test gym'}}; }`,
  "@/core/db/server-client": `export async function createClient() { const s=globalThis.__settingsSecurityTest; return {auth:{updateUser:async value=>{s.updates.push(value);return {error:null};},signOut:async value=>{s.callerSignOuts.push(value);return {error:null};}}}; }`,
  "@/core/db/mobile-auth-client": `export function createMobileAuthClient() {const s=globalThis.__settingsSecurityTest;return {auth:{signInWithPassword:async ()=>{s.attempts++;if(s.throwVerification)throw Error('network');return {data:{user:{id:s.verifiedId}},error:s.verificationError};},signOut:async value=>{s.temporarySignOuts.push(value);return {error:null};}}};}`,
  "@/core/rate-limit": `export async function checkRateLimit() {return globalThis.__settingsSecurityTest.allowed;}`,
  "@/features/email/email.service": `export async function sendEmail(value) {globalThis.__settingsSecurityTest.emails.push(value);}`,
  "@/features/email/templates": `export function passwordChangedEmail() {return {subject:'Changed',html:'Changed',text:'Changed'};}`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in stubs) return {url:`settings-test:${specifier}`,shortCircuit:true};
    return next(specifier,context);
  },
  load(url,context,next) {
    if(url.startsWith("settings-test:")) return {format:"module",source:stubs[url.slice(14)],shortCircuit:true};
    return next(url,context);
  },
});
const { changePassword, signOutOtherDevices } = await import("../src/features/settings/account-actions.ts");
const { verifySettingsPassword } = await import("../src/features/settings/verify-password.ts");
function form(currentPassword="current-password") {
  const value=new FormData();
  value.set("currentPassword",currentPassword);value.set("newPassword","new-password");value.set("confirmPassword","new-password");
  return value;
}
assert.ok((await changePassword({error:null},form(""))).error);
assert.equal(state.attempts,0,"Missing credentials must never attempt a password update");
state.verificationError={message:"incorrect"};
assert.ok((await changePassword({error:null},form())).error);
assert.equal(state.updates.length,0);
state.verificationError=null;state.verifiedId="another-user";
assert.ok((await changePassword({error:null},form())).error);
assert.equal(state.updates.length,0,"Verification must belong to the authenticated caller");
state.verifiedId="owner";state.allowed=false;
const before=state.attempts;
assert.ok(await verifySettingsPassword("owner","owner@example.com","password"));
assert.equal(state.attempts,before,"Rate-limited requests must not authenticate");
state.allowed=true;state.throwVerification=true;
assert.ok(await verifySettingsPassword("owner","owner@example.com","password"));
state.throwVerification=false;
assert.deepEqual(await changePassword({error:null},form()),{error:null,ok:true});
assert.deepEqual(state.updates,[{password:"new-password"}]);
assert.equal(state.emails.length,1);
assert.ok(state.temporarySignOuts.every(value=>value.scope==="local"));
assert.equal(state.callerSignOuts.length,0,"Verification must not sign out the caller's session");
assert.deepEqual(await signOutOtherDevices(),{error:null});
assert.deepEqual(state.callerSignOuts,[{scope:"others"}]);
console.log("Settings security checks passed: credential gating, identity match, rate limit, session isolation and other-device sign-out.");
