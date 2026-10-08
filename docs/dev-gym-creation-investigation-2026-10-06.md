# Dev gym creation investigation — 6 October 2026

Target: `pgedlnxuuelmtpmbkdwm` (`https://dev.myfitdesk.app`). Times below are IST.

## Findings

| Time | Recorded event | Finding |
| --- | --- | --- |
| 09:31:50 | Admin `admin_create_gym_owner_invitation` returned HTTP 404 | The deployed admin code omits `p_owner_last_name` when the optional surname is blank, although the SQL parameter is required. This reproduces `PGRST202` on dev. The request payload is not retained in the gateway logs, so omission on this particular attempt is inferred from the matching failure and deployed code. |
| 09:33:04–09:33:18 | A new signup account was created and verified | The account has no staff membership; onboarding was not completed. |
| 09:35:48–09:35:49 | Two `complete_gym_signup` requests returned HTTP 409 | Both database errors were `23505`: “This mobile number is already linked to another login.” The trigger context identifies `app.enforce_staff_phone_identity()` during owner membership insertion. |

No organizations were created on dev on 6 October before this investigation. The failed signup transaction rolled back its organization, gym, branch and subscription writes.

## Corrections and current delivery state

- FitDeskApp `src/features/onboarding/actions.ts` now retries only the `organizations_slug_key` uniqueness violation. Previously every `23505`, including the phone conflict, was retried and ultimately replaced with “Couldn't create your gym — try again.” Phone identity protection remains intact.
- AdminMyFitdesk's current in-progress working copy already sends `p_owner_last_name: data.ownerLastName`, including an empty string. Its committed `HEAD` sends `data.ownerLastName || undefined`, which omits the required parameter. Existing admin changes were left intact.
- No deployment, push, production change or persistent database change was performed.
- The in-progress admin WhatsApp invitation RPC is absent from dev, but this morning's recorded admin failure called the email invitation RPC. These are separate observations.

## Verification

- Authenticated fresh-account signup and the subsequent organization profile update succeed on dev inside a transaction ending in `ROLLBACK`.
- Authenticated admin email invitation creation succeeds on dev inside a transaction ending in `ROLLBACK`.
- A REST request omitting the surname reproduces HTTP 404 / `PGRST202`. Including an empty surname resolves the function and reaches the expected permission rejection for an unauthenticated caller. No invitations or messages were sent by these probes.
- `npm run typecheck` passes.
- Focused execution of the actual signup action verifies that phone conflicts retain their message after one RPC call, a slug collision retries and can succeed, and repeated slug collisions stop after two attempts.

## Immediate retry guidance

Use an owner mobile number belonging to the new login; the same phone cannot identify two different logins. The gym contact phone is also used as the owner phone when the separate owner phone is blank. For the currently deployed admin form, enter an owner surname until the existing admin correction is deployed.
