# Inventory implementation — 8 October 2026

Implemented the critical integrity, reporting and daily workflow fixes identified in [the baseline audit](inventory-audit-2026-10-08.md). Changes are in the local FitDeskApp checkout on `dev`. No production data or deployed schema was changed.

## Implemented items

| Area | Result |
| --- | --- |
| Branch context | Add Product submits its selected branch. Existing-product writes resolve the authenticated product’s actual branch; inaccessible or inactive branches are rejected. Member search uses that same branch. |
| Safe submissions | Web creation, purchases, sales, adjustments and returns use a fresh UUID per form submission intent. Retries preserve the key. Database replay checks compare the payload, author and scope, and reject reuse for a different operation. |
| Opening stock | Product creation and its opening purchase commit in one transaction. A failed opening purchase rolls back the product. Optional image failures report success with recovery instructions. |
| Batch visibility | Product details list remaining batches, quantities, received dates, costs, expiry, suppliers and references. Unknown expiry and unbatched stock are explicit. Historical batch totals above physical stock are flagged for reconciliation. |
| Expired stock | Already-expired units remain visible separately from units expiring within 30 days. They are excluded from sale availability. Sales consume the earliest usable expiry first. A date equal to today is usable; dates before today are expired. |
| Stock write-offs | Damage and expiry require a specific batch or explicit unbatched-stock selection. Expiry requires an expired date. Reasons are required. Actual-count corrections remain available; customer returns have their own financial workflow. |
| Returns and sale correction | Owners can return part or all of an original sale, with optional restocking. Refunds preserve original prices, discounts, GST and currency; cumulative rounding makes partial refunds sum exactly to the original bill. Over-returning and duplicate submission are rejected. Full reversal followed by a new sale supports correcting a mistaken sale. |
| Returned inventory | Restocking reverses original snapshotted cost, recomputes moving-average stock cost and restores original batch allocations. Unusable returns do not credit cost of goods sold. Original sales remain unchanged. |
| Reporting | Inventory trading, product breakdowns, financial reports, member purchase totals and owner daily briefs account for returns. Sales use sale dates; refunds use their own IST return dates. Damage, expiry and negative count corrections reduce net profit. Report/PDF explanations and P&L loss lines expose this deduction. |
| Archive consistency | Archived products cannot be sold. Their physical stock remains in cost valuation and expiry attention views until dealt with. |
| Finding products | All active, needs attention, low stock, no sellable stock, expired, expiring and archived views. Search/category filters update tab counts. Cost and retail value sorts are distinct. URL state preserves filters and the return path from product details. |
| Pagination | Complete paged reads replace inventory aggregate caps. Only the selected product page is sent to the browser. Stock movements and return history have separate pagers and type filtering, with stale pages clamped. |
| Faster daily operations | Quick Sell and Receive stock actions on each product row. Prices, cost, margin and sellable quantities remain readable on phones. Negative margin is visibly marked. |
| Accessible member search | Uses the repository’s reusable SearchableSelect, with debounced branch-scoped search, keyboard/portal behavior, loading/error/no-result states and walk-in clearing. |
| Receipt recovery | Stock receiving succeeds even if the attachment fails. Owners can add a missing bill from purchase history without recording stock or expenses again. Receipt paths are validated and linked to the purchase and its expense. An uncertain link response no longer deletes a potentially linked object. |
| Dates and history details | New receipt/sale dates default to IST and reject future dates. History exposes event date, references, expense linkage and full notes. Sale date is explicitly described as a reporting date; stock changes use current available batches. |
| Database write boundary | Authenticated clients can edit catalogue fields but cannot directly alter stock, average cost, identity or branch, or insert/delete products outside the controlled functions. New return/allocation ledgers have scoped read-only client policies. Case-insensitive SKUs are checked within a branch. |
| Shared components | Reused Select, SearchableSelect, DatePicker, Toggle, Sheet, Button, Toast, KPI controls, tabs and MembersPager. Extended shared components for optional remote search and independent pager parameters. New server actions are also available through the existing mobile action registry; Android screens were not changed. |

## Database delivery and rollout

Migration `0109_inventory_integrity_returns_and_batches.sql` is new and unapplied. `supabase/apply/0109_combined.sql` is its identical delivered copy; `0109_verify.sql` provides read-only function, permission, RLS, SKU-trigger and historical-data checks. Existing applied migrations were left intact, and 0109 is reserved in AGENTS.md.

Apply 0109 to the intended environment before deploying this application version. Select the project explicitly: dev is `pgedlnxuuelmtpmbkdwm`; production is `clbphruocsqsmklmrloq`. Deploy web changes through `dev` according to repository conventions. Do not use this rollout to reconcile historical migration records.

The updated stock, return and creation functions are required for safe writes. Read-only inventory aggregation has a compatibility path, but that does not make an old database safe for the new transaction behavior. Existing Android clients need to submit a batch for write-offs and move quantity-only returns to the new linked-return action.

Historical sales predate batch allocations, so their returns restore stock as unbatched; original batch attribution cannot be reconstructed reliably. Unbatched units use the product’s recorded legacy expiry when present. Existing duplicate SKUs and stock/batch inconsistencies are reported for review rather than automatically changing history. Catalogue filtering/counts still scan the catalogue on the server; SQL aggregation handles trading totals, and large catalogues may later warrant a dedicated filtered catalogue RPC.

## Verification

- TypeScript compilation and focused ESLint checks.
- 14 checks against real inventory SQL in isolated PGlite: atomic creation, failed-opening rollback, FEFO, expired exclusions, batch write-offs, duplicate-key/payload/author checks, partial refund rounding, restocking and cost behavior, archive valuation, dates, branch/role rules, raw-stock permissions, currency, receipt recovery and delivered SQL verification.
- 9 real-query checks against fixtures: 1,007 products with a 37-row API cap, expiry classification, filter counts, refund event dates/scope, member totals, losses, loss-only reports, history paging and visible later-page failures.
- Existing revenue-report checks, overview-alert checks and daily-brief SQL/calculation checks, including new refund/expired-stock cases.
- Desktop and 390px phone-size visual checks of rendered inventory components, including catalogue, product detail and sale form. These were fixture renders with server actions stubbed; they do not substitute for authenticated deployed interaction testing.

The dev application redirected to sign-in during the audit. Authenticated end-to-end writes and deployed database verification remain unperformed. No full production build or comprehensive regression suite was run.

## Remaining product expansions

Multi-item checkout, product sale invoices, purchase orders, supplier balances, barcode scanning, variants/units, branch transfers, automated reorder suggestions and forecasting remain future product work. They require additional workflows beyond the corrective inventory implementation. Refund records do not transfer money; repayment is arranged separately and then recorded.
