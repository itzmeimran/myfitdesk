# Complete MyFitDesk AutoPay in DEV

DEV Supabase: `pgedlnxuuelmtpmbkdwm`. Owner app: https://dev.myfitdesk.app/dashboard/billing.
Use the admin app's DEV environment when inspecting or changing these gyms.

## 1. Finish schema setup

The user has already applied 0095/0096 and configured the catalogue. If 0097 is not yet applied, apply `0097_platform_autopay_half_yearly.sql` first. Then apply `0098_platform_autopay_service_schema_permissions.sql` to DEV. It fixes the displayed `permission denied for schema app` by granting private-schema USAGE to the service role.

Skip migrations already applied. Do not re-run 0095/0096, reset migration history, change paid dates, or use production for these steps.

## 2. Run the verification SQL

Open the [DEV SQL Editor](https://supabase.com/dashboard/project/pgedlnxuuelmtpmbkdwm/sql/new). Use `AUTOPAY-DEV-VERIFY.sql` (repository copy: `supabase/apply/0095_0098_verify_autopay.sql`). Replace the single all-zero UUID at the top with the disposable gym's **organization ID**, not one of the Premium package UUIDs. Run the whole script. It is read-only and ends with a summary result.

Before authorization, the expected results are:

- `service_role_app_usage = true` and `half_yearly_constraint_ready = true`.
- At least one configured cycle for each of monthly, quarterly, half-yearly and annual; `unconfigured_supported_cycles = 0` for the offered catalogue.
- All duplicate group counts are zero.
- `price_worker_scheduled = true` and `dev_worker_base_url_matches = true`.
- Detail RPC results: present/service EXECUTE are true; anon/authenticated EXECUTE are false. Check private helpers too.
- The selected gym is found. Its mandate fields can be null and payment rows absent before setup. Null TEST plan IDs are normal until first Enable AutoPay.

Expected current configuration:

| Term | Razorpay period | Interval | Maximum charges |
| --- | --- | ---: | ---: |
| Monthly | monthly | 1 | 120 |
| Quarterly | monthly | 3 | 40 |
| Half-Yearly | monthly | 6 | 20 |
| Annual | yearly | 1 | 10 |

These are the configured ten-year maximums, not a ten-year upfront charge. Actual prices come from the server's effective catalogue/offer price. Manual-only custom durations can remain unconfigured.

## 3. Confirm DEV environment and webhook

Wait for the latest web `dev` deployment to finish. Confirm its environment uses `RAZORPAY_BILLING_ENVIRONMENT=test`, the platform account's `rzp_test_` key/secret, DEV Supabase URL, and a webhook secret matching Razorpay TEST mode. Use the MyFitDesk platform account, not a gym's connected member-payment account. Keep credential values out of screenshots and messages.

In Razorpay TEST mode, configure the existing webhook URL:

`https://dev.myfitdesk.app/api/webhooks/billing/razorpay`

Preserve existing manual-payment/credit event selections. Enable the subscription events handled by the app: `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed`, `subscription.updated`. Also retain `payment.captured`, `payment.failed` and `order.paid`. Confirm deliveries can reach DEV through the deployment's protection settings. See [Razorpay subscription webhooks](https://razorpay.com/docs/webhooks/subscriptions/).

Check that Subscriptions and the intended recurring methods are available for the TEST account. Account approval and which methods Checkout offers must be confirmed in Razorpay; code cannot supply account approval. The app automatically creates/reuses plans, so you do not need to copy plan IDs manually.

## 4. Test mandate authorization

Use separate disposable DEV owners for all four cycles. Refresh Subscription, choose a cycle using the shared Select, and click Enable AutoPay. Leave optional WhatsApp receipts unchecked until its template is approved.

Use Razorpay's [documented TEST authentication method](https://razorpay.com/docs/payments/subscriptions/test/). Confirm:

- One operation and one provider subscription per gym, even with a double click or two tabs.
- Actual current full cycle price and monthly/1, monthly/3, monthly/6 or yearly/1 cadence in Razorpay.
- First charge starts at existing trial/paid access end. Authorization does not extend access, create a paid SaaS invoice or trigger a renewal receipt.
- Dismissed Checkout can resume the same saved setup; Refresh status refetches provider state.

Gold's Gym already has annual paid access through 29 September 2027 in the supplied screenshot. Its deferred first charge is expected. Use a separate disposable gym for a fast charge test; do not shorten Gold's Gym's paid access.

## 5. Prove a genuine renewal and recovery

For a fast test, set a disposable gym's trial end around 20 minutes ahead through your DEV admin/database test controls **before** mandate setup. Preserve a separate ordinary fixture to test the real 14-day trial. Once the mandate is open, date/plan edits are intentionally blocked until cancellation/reconciliation.

After the saved billing start, simulate Success through Razorpay TEST Dashboard's **Charge this now** control. Test card tokens last three days, so complete that test promptly. Follow [Razorpay's test procedure](https://razorpay.com/docs/payments/subscriptions/test/).

Run verification again. Expect one succeeded platform payment, one invoice, matching provider subscription/payment/invoice references, no pricing-review flag, and access matching the invoice's actual period. Half-yearly means six calendar months. Replay the same signed delivery: payment/invoice/date/receipt counts must stay unchanged.

Test a failed charge: dates do not extend, pending/halted warnings appear, and provider-managed retries remain in use. Then test cancellation: Razorpay confirms it, paid access remains, and manual recovery is available only after pending invoices are reconciled. Staff and another gym must not manage the mandate. Check the same status in admin Billing.

## 6. Prove price-change handling

On a disposable authorized DEV mandate, increase its package/cycle price in DEV admin. Verify unchanged paid access plus the new renewal amount/date and pending-cancellation status. Watch the per-minute price worker finish actual provider cancellation; the owner then authorizes the updated price. Repeat for half-yearly to verify interval 6 remains unchanged.

Confirm the worker's Vault DEV URL/cron secret and automation bypass are configured. Verification checks presence without showing values; separately confirm `/api/cron/billing-autopay` returns 200 in application/API/Vercel logs. Cron SQL success only proves an HTTP request was queued. A 401/403/503 or persistent pending/error state needs resolution before this test is complete.

If an old-price debit races with cancellation, it must remain recorded for reconciliation without granting the next period or permitting another collection. Verify a full Razorpay TEST refund and refresh/worker reconciliation before authorizing or paying again. Do not clear local flags to bypass that barrier.

## 7. Optional WhatsApp receipts

Approve `saas_subscription_receipt` in English on the existing managed WABA. Use six body parameters: owner name, gym name, plan name, formatted total, invoice number, period end. Named equivalents are `owner_name`, `gym_name`, `plan_name`, `amount`, `invoice_number`, `period_end`.

Confirm the managed sender, canonical DEV app URL, primary-owner phone and existing queue worker. Enable the checkbox and run a genuine TEST renewal. Verification should show exactly one receipt queue job and the actual Meta delivery status. This receipt must not use gym-member credits. Full configuration details are in `AUTOPAY-DEV-SETUP.md`.

## Completion gate

DEV is complete only after the four account-level authorization/renewal tests, webhook dedupe, cancellation/manual recovery, price-change replacement and tenant-security checks pass. Optional WhatsApp is complete only after a real TEST receipt delivery. The local automated tests and read-only SQL do not prove Razorpay account readiness or browser Checkout success. Production rollout is a separate user-authorized task.
