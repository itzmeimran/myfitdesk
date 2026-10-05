# The Oxygen Gym — system audit, 5 October 2026

Production project: `clbphruocsqsmklmrloq`. Organization: The Oxygen Gym. Main Branch. Database reads were made around 15:03–15:15 IST. This audit covers the reported expiry, WhatsApp credits, payment records and loading concerns. It is not a complete security audit. No production records or credit balances were changed.

## Expiry mismatch

Hemanth (`TO88044B`) has an active Monthly term from 13 September through 12 October 2026. He has no subsequent renewal recorded. On 5 October his expiry is seven days away, so the Overview count of one is correct.

Expiry Watch used a three-day display window. It therefore excluded him while Overview used seven days. `UPCOMING_EXPIRY_WATCH_DAYS` now references `EXPIRING_SOON_DAYS`, making both windows seven days. Expiry Watch also now excludes inactive members, matching Overview.

Read-only verification of the modified query functions against production returned 83 active members, 83 total members, one upcoming expiry, and Hemanth in the seven-day Expiry Watch list. Automatic WhatsApp reminder timing was not changed.

## WhatsApp credit reconciliation

| Item | All time | October to audit time |
| --- | ---: | ---: |
| Outbound message records accepted by WhatsApp, including subsequent failure | 90 | 67 |
| Currently sent, delivered or read | 89 | 66 |
| Delivered, including read | 87 | 65 |
| Read | 73 | 57 |
| Failed | 1 | 1 |
| Payment receipt messages | 85 | 62 |
| Free owner notifications | 5 | 5 |
| Net credits used | 420 | 305 |

The initial grant was 500 credits. The ledger contains 85 charges of five credits each (425 gross), one five-credit failure refund, and the 500-credit grant. **500 − 425 + 5 = 80 remaining.** The failed message has zero net credits used. All 90 message records match their linked ledger charges/refunds; there are no mismatches. The balance table's `used_total` is 420. October's message total and ledger both show 305 net credits used.

Current category rates are utility 5, marketing 12 and authentication 1 credit per message. The owner notification messages in this gym's ledger were free. The grant is an adjustment, so `purchased_total = 0` does not mean the initial 500 credits were missing.

## Payments and dues

All 87 payment rows were checked. No zero, negative, missing-amount, missing-method or missing-member payment was found. No succeeded payment lacked a payment date. All payments have a membership link.

Correction after tracing the membership dates: K. Gowtham's (`TO94965A`) **current term, 3 October–3 November, is fully paid** by a succeeded ₹1,000 payment. The ₹1,000 outstanding balance in the present snapshot belongs to his **future term, 4 November–3 December**. That future term's payment was recorded on 2 October at 19:13:47 IST and voided on 5 October at **08:43:47 IST**, with the reason **“Done by mistake”**. The future membership remains booked. This explains the present future-term balance, but **does not establish the reason for the current-month due/“No payment” incident the user saw earlier**. The earlier attribution to the voided payment was too broad.

The user confirmed the affected member was **C. Sunny (`TO70997A`)**. His membership, 4 October–4 November, was created on 5 October at **06:18:30 IST**. Its linked ₹1,000 payment was inserted at **07:30:50 IST**, approximately **72 minutes 20 seconds later**, with the payment date backdated to 4 October. The membership existed without a recorded payment during that gap, explaining the due balance and “No payment” display. Both the current snapshot and immutable insertion history support this sequence. The associated 06:18 notification says “Membership sold”, not “Payment recorded”. The code saved the membership and payment in separate database calls, allowing a partial save. The history does not establish which failure, interruption or omitted step caused Sunny's initial payment not to be saved. Eleven payments entered today were succeeded and had positive amounts when audited. Sunny's current payment is correctly linked; no repair or invented payment is needed.

The Overview's “No outstanding dues” text was misleading: it examined only payment rows awaiting confirmation, rather than unpaid membership balances. Overview now reads the same membership-dues calculation as Payments. The modified production query returns K. Gowtham and ₹1,000 owed.

Additional safeguards implemented:

- The combined membership/payment form validates its payment amount before selling the membership. Missing or blank amounts no longer fall back silently to the plan price.
- Zero, negative and malformed amounts are rejected before any membership/payment write.
- Payment recording refuses an absent, deleted, cancelled or different member's selected membership.
- A failed or unavailable outstanding-balance lookup blocks recording instead of assuming nothing has been paid.
- The combined action requires an actual payment ID before reporting that a payment was recorded, and now applies the existing billing write restriction.

The existing payment database definition already requires `amount_minor NOT NULL CHECK (amount_minor > 0)`. This was inspected in the repository, not through live database metadata: the CLI's production Management API query failed with a transport error. No successful production constraint test is claimed.

The paid Add-Member action now uses `sell_membership_with_payment_write` (migration **0104**) to commit the membership and payment together. A payment failure rolls back the membership insert. Required amount and payment method prevent an incomplete paid request from silently creating a membership alone. A membership-only sale remains available through its separate action. The initial collected total can include the wizard's joining fee; it no longer goes through the existing-term balance cap after the membership has already been created. Concurrent/repeated submissions of the same request return the same receipt, and a changed request or voided receipt cannot reuse that key. Invoice/notification/receipt effects run after the successful transaction and are skipped on retries. The function uses caller permissions and existing payment RLS, with explicit organization, branch and payment permission checks; anonymous execution is revoked. A missing migration fails closed, without falling back to separate writes.

This fix covers the combined initial sale/payment workflow. Other renewal and gateway flows are outside the atomic transaction added here. Historical audit rows do not capture failed requests, so the exact error from Sunny's initial attempt remains unknown.

## Loading investigation

The seven scoped production Data API reads in the initial audit took 275–384 ms from this computer. This includes network travel and is not a database execution-time measurement. The gym has 85 member records (83 active), 86 subscription records and 87 payments; volume alone is not evidence of a sudden slowdown.

11,890 production API events since 3 October IST were inspected. These are application-wide route-handler events; they do not capture browser dashboard page renders.

| Day, IST | Interactive API median | Interactive API p95 | Cron median | Cron p95 |
| --- | ---: | ---: | ---: | ---: |
| 3 October | 309 ms | 1,084 ms | 402 ms | 939 ms |
| 4 October | 258 ms | 1,300 ms | 391 ms | 935 ms |
| 5 October, partial day | 368 ms | 948 ms | 412 ms | 1,001 ms |

This does not show a broad median slowdown yesterday. Some queue worker requests took up to 7.5 seconds, but a slow background worker is not proof that dashboard pages were blocked. No persisted query spans were available in `query_perf_events`, and the connected in-app browser did not have the user's signed-in Chrome dashboard tab. The specific browser slowdown since yesterday is therefore **not conclusively diagnosed**.

Two confirmed code inefficiencies were fixed: the shared layout's unread-notification count and report-badge query now run concurrently, and the session-cache entry normalizes no argument versus `undefined`, avoiding duplicate session reads by the layout and default-branch page within one render. Actual browser improvement still needs measurement after deployment.

## Verification and delivery

- TypeScript check passed.
- Focused system-audit checks passed: invalid/empty amounts, failure before session resolution, unavailable balance, wrong member's term, positive payment, seven-day expiry and unpaid membership dues.
- Existing expired-status checks passed.
- Atomic transaction checks passed in PGlite using the actual membership writer and migration 0104: payment RLS failure leaves neither record, required amount/method, scope/permission checks, joining-fee total, matching retries, changed request and voided receipt rejection.
- Focused paid Add-Member action checks passed: validation before session lookup, no separate-write fallback on a missing RPC, payment receipt required for success, retry without another notification/email/WhatsApp receipt.
- On the user's subsequent request, migration 0104 was applied directly to **dev `pgedlnxuuelmtpmbkdwm` and production `clbphruocsqsmklmrloq`**. Both verification queries confirm caller permissions, pinned empty search path, authenticated execution enabled and anonymous execution revoked.
- A production verification using the recorded user's authenticated RLS context confirmed that null, zero and negative amounts are rejected. The verification transaction was rolled back and created no membership or payment.
- Read-only production checks verified the matching Overview/Expiry Watch result and the outstanding ₹1,000 membership.
- The older payment-flow script reports 11/15 passing. The same four date-expectation failures reproduce using the unchanged HEAD payment core; these pre-existing tests assume fixed-day monthly terms and disagree with current calendar-month pricing/renewal behavior.

Application code changes are in the local `dev` checkout and have not been pushed or deployed. **Migration 0104 is now applied and verified on both dev and production**, so its database prerequisite is ready for the application deployment. The delivered copy is `supabase/apply/0104_combined.sql`, with read-only verification in `0104_verify.sql`. No member/payment/credit records were changed and remote migration history was left intact.

The CLI's `LegacyDbConfigLoginRoleNetworkError: TransportError` was resolved by enabling the Windows trust store for the command with `NODE_USE_SYSTEM_CA=1`, without disabling certificate verification. Security advisors subsequently ran successfully on both environments. They reported no finding for the new atomic function. Existing warning counts were 192 on dev and 193 on production: nine mutable function search paths, three extensions in public, two anonymously executable security-definer functions, 177/178 authenticated-executable security-definer functions, and disabled leaked-password protection. These are separate review findings, not changes introduced by 0104; executable functions need their authorization checks reviewed before treating every warning as a vulnerability. The pre-existing local WhatsApp OTP and concurrently edited WhatsApp/preferences/date-picker changes were preserved.

Re-run the read-only data reconciliation using Node with trusted system certificates:

```powershell
node --use-system-ca --env-file=.env.production.audit.local scripts/audit-current-system.mjs clbphruocsqsmklmrloq "The Oxygen Gym"
```

The detailed snapshot is written to ignored `.audit-current-system.local.json`. Keep the environment file and raw snapshot private. The focused test uses the bundled Node 24 runtime because the system Node 22.17 encounters a Supabase CommonJS loader assertion with the existing test hooks.
