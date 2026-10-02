# Owner daily WhatsApp brief audit

Audited on 2 October 2026 (IST). Scope: daily brief calculations, query completeness, template parameters and send prevention.

## Findings and fixes

| Finding | Correction |
| --- | --- |
| Unpaginated payments, sales, expenses, stock and membership queries could silently stop at the API row cap. | Fetch ordered pages with exact counts. Handle a server cap smaller than the requested page size. Reject missing counts, interrupted pages and changing totals. |
| Whole-rupee formatting discarded paise. | Use the shared formatter that preserves fractional amounts. Reject unsafe amounts and unsupported currencies. |
| A later refund removed a payment from its original day's collections, unlike financial reports. Refunds themselves were absent. | Gross collections include succeeded and refunded payments by `paid_at`. Show refunds separately by `refunded_at`, with the reports' historical `paid_at` fallback for missing refund timestamps. Product sales remain a separate metric. |
| Renewals bought after an initial membership on the same day were missed. Cancelled bookings could be counted. | Inspect full same-group history. Count non-cancelled renewals booked yesterday, including future-starting renewals. A first plan in a different group is not a renewal. |
| Deleted/inactive members and frozen memberships could appear in expiry actions. Multiple plans could repeat one member. | Filter eligible members; exclude paused plans; count unique members and combine their plan names. Paid continuous coverage in the same group suppresses today's expiry. A booking separated by a gap does not suppress today's expiry. |
| The expired-member figure omitted its 30-day window and could include members with current coverage. | Label the window; exclude members with frozen, current or already-booked memberships. |
| Failed queries or missing counts could look like zero activity. | Throw before the Meta send; ordinary queue retries handle transient failures. Credit-query errors are also retriable rather than a permanent no-credit skip. |
| A delayed queue item could send an old date with sections called “yesterday” and “today.” | Skip briefs whose queued local date differs from the current date. |

The expiry-today section describes the calendar event `end_date = localDate`; the already-expired section covers earlier end dates. Monetary and timestamp boundaries use IST midnight, inclusive at yesterday's start and exclusive at today's start. Dates stored as SQL `date` remain calendar dates.

## Production verification

Ran both the previous and corrected builders read-only against all four non-deactivated gyms in production (`clbphruocsqsmklmrloq`) for the 2 October brief, covering activity on 1 October.

- Financial totals matched for all four gyms. The two gyms with recorded activity showed collections of ₹1,899 / 1 payment and ₹20,800 / 20 payments; the first also had ₹53,399 in expenses.
- One gym's previous brief incorrectly reported one expired member. That member had been soft-deleted and had status `left`. The corrected brief excludes the alert.
- The remaining expiry count was unchanged and now explicitly displays its 30-day window.
- No Meta sends, production writes or migration changes were performed. These code changes are local and require deployment before scheduled messages use them.

## Validation

- `npm run test:whatsapp-owner`: template/send checks plus SQL-backed calculation tests. Covers IST boundaries, refunds, paise, tenant isolation, same-day renewals, groups, frozen/deleted/inactive members, lead follow-ups, stock thresholds, and invalid dates/amounts.
- Large-data fixture: 1,007 payments, members, sales, expenses, leads and products; 3,021 membership rows; simulated API cap of 73 rows. Totals, renewals, expiry counts and the five-member preview remain complete.
- `npm run typecheck`, targeted ESLint and `git diff --check`.
- Renewal-placement suite: 27/27 checks passed.
- The broader payment-flow suite could not run under the installed Node 22.17.1: it encounters `ERR_INTERNAL_ASSERTION: Unexpected module status 3` in Supabase Auth's CommonJS module loading. The brief SQL tests use Supabase's actual PostgREST query builder and local PostgreSQL fixtures, avoiding that loader issue.

Full membership history is fetched per gym so history outside yesterday's window cannot distort renewal or expiry classification. The queries are paginated; they do not form a single database transaction.
