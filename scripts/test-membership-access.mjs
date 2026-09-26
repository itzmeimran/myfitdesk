import assert from "node:assert/strict";
import { hasActiveMembershipAccess } from "../src/core/auth/membership-access.ts";

assert.equal(hasActiveMembershipAccess({}), true, "pre-0089 rows remain usable during rollout");
assert.equal(hasActiveMembershipAccess({ access_status: null }), true, "legacy null rows remain usable");
assert.equal(hasActiveMembershipAccess({ access_status: "active" }), true);
assert.equal(hasActiveMembershipAccess({ access_status: "invite_pending" }), false);
assert.equal(hasActiveMembershipAccess({ access_status: "disabled" }), false);

console.log("membership access compatibility: PASS");
