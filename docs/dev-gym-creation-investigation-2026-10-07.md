# Dev self-service gym creation audit — 7 October 2026

Target: `pgedlnxuuelmtpmbkdwm` / `https://dev.myfitdesk.app`. All display times are IST.

## Confirmed cause

The latest recorded signup failures occurred at **20:43:46.784 and 20:43:47.627**. Both Postgres events say:

> This mobile number is already linked to another login.

The live `app.enforce_staff_phone_identity()` trigger rejects a phone attached to a different Auth user with SQLSTATE `23505`. `complete_gym_signup` creates the organization, gym, branch and owner membership in one transaction, so this rejection rolls everything back.

The committed signup action retries every `23505`, treating a phone conflict as a generated slug collision. After two attempts it returns a generic failure instead of the actual reason. The pre-existing uncommitted correction restricted retries to `organizations_slug_key`; this audit preserves and extends it.

At the audit snapshot, no organizations had been created since 6 October. Three recent verified accounts had zero staff memberships. Those observations corroborate incomplete onboarding; the account rows alone do not identify which account made each failed request.

The owner phone is optional, but leaving it blank makes the required gym contact phone the owner's login phone. A gym contact number already used by another account can therefore cause this conflict too.

## Local corrections

- Retain the existing restriction: retry only organization slug collisions, at most twice.
- Explain phone conflicts with actionable instructions to use the existing account or a different owner number, including the contact-phone fallback.
- Explain the fallback beside the owner phone input.
- Focus and scroll to returned errors, including repeated attempts with the same error.
- Return a visible recovery message for unexpected action/network failures; preserve Next redirects.
- Preserve text, shared control values, checkbox state and optional file selection after failed submissions. React resets forms during its commit even when an action resolves with an error. A native reset listener prevents this; a React `onReset` handler alone failed the browser check because React event handling is suppressed during that commit.
- Mark the required contact phone as required in the shared phone input.

## Verification

- On the live dev database, simulated authenticated signup with a conflicting phone produces the expected rejection.
- In the same transaction, a fresh account can create a gym, its owner membership and save its organization profile through the authenticated role. The transaction ends in `ROLLBACK`; no test gym, membership or profile is retained. This database check uses no owner phone for the successful case, exercising the RPC's supported optional-phone path.
- `node --import ./scripts/test-server-hooks.mjs scripts/test-gym-signup.mjs` passes. It exercises the actual action with mocked persistence: duplicate phone and pending-invitation rejection, fresh slug retries, bounded retries, explicit/fallback owner phone selection, profile failure and input validation.
- An isolated browser fixture exercises the actual `FinishSignupForm`, shared Select/SearchableSelect and phone controls with a mocked action. Both a phone conflict and a thrown network failure produce a focused error; changed gym name, address and checkbox remain intact, and submission becomes available again.
- TypeScript and focused ESLint checks pass. No full application build or comprehensive regression suite was run.

## Delivery and retry

At audit completion, these corrections were local and had not been pushed or deployed. Subsequent source delivery is recorded in Git history. No persistent database/schema changes were made. Existing unrelated work and the 6 October investigation were preserved.

To retry on the current dev deployment, enter an owner phone belonging to the new account, rather than a number linked to another login. If the intended owner already has a login for that number, sign in to that existing account. Clearing owner phone alone will not help if the gym contact phone has the same conflict.
