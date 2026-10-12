# Membership renewal and cancellation safeguards

Apply `supabase/apply/0114_combined.sql` before deploying these application
changes. Then run the read-only `supabase/apply/0114_verify.sql` checks. The
two new functions preserve RLS and require an owner for membership cancellation.
The existing payment-only void function and its staff permissions are unchanged.

0114 was applied to dev and production on 12 October 2026. Both environments
passed the invoker and execute-permission checks before application deployment.

Use the intended project reference explicitly:

- Dev: `pgedlnxuuelmtpmbkdwm`
- Production: `clbphruocsqsmklmrloq`

Do not run a bulk migration push to reconcile historical timestamp filenames.
0114 adds the two functions; it does not change existing membership or payment
rows, prices, renewal dates, or migration history.

## Behavior

- Record payment defaults to an existing unpaid period, including a future
  period, before suggesting another renewal. Explicit renewal remains available.
- Void payment waits until the membership impact has loaded successfully.
  Keeping a membership period explains that the unpaid amount remains due.
- An owner can void a mistaken payment and cancel its period in one database
  transaction. If cancellation fails, the payment remains succeeded.
- Cancelling an unpaid period rechecks its payments under database locks.
  Other successful or pending payments prevent cancellation.
- Owners may cancel only the selected period; other paid periods remain intact.
- A failed payment lookup blocks cancellation rather than assuming no payment.

## Focused verification

```powershell
npm run typecheck
npm run test:payment-form
npm run test:renewal
npm run test:payment-flow
npm run test:membership-cancellation
```

The cancellation tests execute 0114 and the existing void function using PGlite,
including RLS checks and injected cancellation failure to verify rollback.
They do not replace verification in the intended remote environment.

## Dev UI release checks

Use dedicated test members on `https://dev.myfitdesk.app`.

1. Add a member with the full initial payment: one period, one successful payment,
   no membership dues.
2. Add a member with a partial initial payment: only the remaining amount is due.
   Pay that balance: the same period becomes paid, with no extra period.
3. Record a paid renewal: a separate future period is created and both periods
   have zero dues.
4. Void the mistaken renewal and cancel its period: only the future period is
   cancelled; the original payment and period remain, with no dues.
5. Void while keeping the period: its unpaid amount is due. Record payment again:
   that existing unpaid period is selected, without creating another renewal.
6. Cancel an unpaid period: it disappears from dues. A period with successful or
   pending payments refuses cancellation and preserves those payments.

Run scenarios 1–6 on dev before promoting this change to production. Automated
tests additionally cover cancellation rollback, RLS and staff permission gates.

## Production member correction, 12 October 2026

K. Gowtham's unintended 4 November–3 December period was changed to cancelled.
His original 3 October–3 November period and successful ₹1,000 payment were
preserved. Production queries verified that his remaining membership dues are
₹0. The two voided receipts remain in history.
