# Production database performance check

Checked 6 October 2026, approximately 21:52–21:57 IST. Read-only production audit; no application data, policies, indexes or configuration were changed.

**Conclusion:** production is in Mumbai and had ample available capacity during this check. Region placement is already correct. Optimize page loading and query round trips before paying for more database capacity. Occasional database delays still need tracing alongside a slow page request.

| Check | Observed result |
| --- | --- |
| Supabase production | `clbphruocsqsmklmrloq`, `ap-south-1` (Mumbai), `ACTIVE_HEALTHY` |
| Vercel | Previous production HTTP audit observed `bom1::bom1` (Mumbai); deployment settings were not independently inspected in this database check. |
| CPU | About 1.85% non-idle across a 213-second observation; approximately 1.03% CPU work, 0.58% I/O wait and 0.24% steal. This is a short window, not a peak-hours history. |
| Connections | 7 against a configured maximum of 60, including system/audit connections. No blocked sessions or idle-in-transaction sessions in the final snapshot. |
| Memory / data disk | Approximately 173 MiB available out of 432 MiB reported memory; about 82% of the `/data` filesystem available. |
| Database | Approximately 64 MiB; cumulative database cache-hit ratio rounded to 100%. No invalid/unready indexes found in `public` or `app`. |

## What still deserves attention

- Selected recurring authenticated reads are usually quick: one Members list statement averaged 5.57 ms (251 calls), one Payments list statement 5.32 ms (42 calls), report category badges 25.30 ms (961 calls), and unread notification count 18.19 ms (1,616 calls). These are individual statement fingerprints, not timings for an entire page or every query variant.
- The unread notification function has a historical maximum of **1,163 ms**. A specific subscription end-date/group lookup averaged 27.13 ms but reached **1,160 ms**. Trace these when a slow request occurs; the subscription lookup is not established as the Overview query. The recorded maxima are not linked to the previously observed four-second loading screen.
- Supabase Performance Advisor returned **21 warnings**: five repeated auth-function evaluations in policies, and 16 overlapping permissive-policy findings. The five repeated-evaluation policies concern bulk communication inserts, staff invitation acceptance/selection, staff membership inserts and lead activity inserts. These findings do not establish a dashboard bottleneck. Review overlapping policies without changing owner/staff access semantics.
- Catalog inspection found foreign-key index candidates, including composite relationships. Confirm existing usable prefixes, actual query plans and workload before choosing indexes. Current core tables are small (estimated 145 members, 152 memberships and 153 payments across production); a sequential scan alone is not evidence of a problem.
- Realtime polling accounts for about 61% of cumulative statement execution time, across roughly 620,000 calls averaging 5.97 ms. Background polling volume does not establish CPU saturation or a page-loading cause. Review subscription scope if traces justify it; retain required live updates.
- Cumulative temporary-file writes are about 88 GiB since the database-statistics reset on 26 August. This is historical write volume, not occupied disk space. Some metadata/introspection statements spill to temporary files; none of the selected application statement fingerprints shown here recorded temporary writes. Investigate changes over an observation window before altering memory settings.

## What to fix first

Continue the enhancement plan for **Overview, Transactions and Members**: reduce serial requests, batch payment balances, render independent dashboard sections sooner and paginate before resolving photos. Add correlation for shared notification-count timing and the subscription lookup if a captured slow request uses it. Region migration and a capacity upgrade are not supported as first fixes by this snapshot.

The database statistics are cumulative: statement statistics reset on 11 September 2026; database counters reset on 26 August 2026. Averages and maxima cover that history and are not p95 measurements. The short capacity observation cannot rule out pressure at another time. See [Supabase's statistics interpretation guidance](https://supabase.com/docs/guides/observability/inspect) and [RLS performance guidance](https://supabase.com/docs/guides/database/postgres/row-level-security-performance).

Evidence: [sanitized database measurements](./prod-database-measurements-2026-10-06.json). Work plan: [application performance enhancement](./application-performance-enhancement.md).
