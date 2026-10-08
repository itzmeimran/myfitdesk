# Inventory audit — 8 October 2026

This report records the baseline before implementation. See [implemented fixes](inventory-implementation-2026-10-08.md) for the changes and rollout status.

The inventory module has a useful foundation for a small gym shop: a product catalogue, receiving stock, recording sales, stock corrections, purchase receipts, and financial reports. Its weakest areas are transaction identity, branch context, expiry handling, and the relationship between stock changes and financial results. Those need attention before expanding the feature set.

This is an implementation audit of the web inventory tab, shared server actions, checked-in database migrations, and connected reports. It includes focused local checks using the actual SQL functions in an isolated PGlite database and the actual query functions against fixtures. The dev page redirected to sign-in, so authenticated visual behavior and the deployed database were not verified. Android UI was outside this review. No application code, live records, or database schema was changed.

## Existing features and assessment

| Area | Already implemented | Assessment |
| --- | --- | --- |
| Product catalogue | Name, business product ID, SKU, fixed category, description, photo, supplier, reference purchase/selling prices, GST, reorder threshold | Sufficient for a small counter; lacks variants, packaging units and structured supplier records. |
| Opening stock | Quantity, received date, expiry and notes; creates a purchase and stock movement | Good ledger approach, but product creation and opening stock are separate operations with awkward partial-success recovery. |
| Inventory overview | Cost valuation, product/unit counts, attention count, daily sales, monthly revenue and profit | Useful summaries, but several labels and calculations can mislead. |
| Finding products | Text search, category filter, stock/expiry/inactive tabs, three sorts | Easy starting point; search/filter state lives only in the component and there is no server pagination. |
| Purchases | Quantity/cost, supplier, date, batch expiry, GST, invoice reference, bill upload, optional expense recording | Useful receiving workflow; one product per purchase, no purchase order or supplier payment balance. |
| Sales | Quantity, editable unit price, amount/percent discount, GST, optional member, payment method and notes | Adequate manual entry; not a complete checkout or payment-confirmation workflow. |
| Stock corrections | Actual-count correction, damaged, expired and return-to-stock movements | Quantity ledger exists, but batch selection, financial reversal and loss recognition are incomplete. |
| Product lifecycle | Edit, archive/restore, permanent deletion only for unused zero-stock products | Preservation of history is good; archive behavior is inconsistent with valuation and selling. |
| History | Stock before/after, quantities, recorder, purchase/sale details, receipt links | Helpful but capped, with saved details omitted from the screen. |
| Reporting and integration | Product Sales, Inventory Valuation, Stock Movement; member purchase history; overview and owner daily-brief stock alerts | These features already exist. The issue is consistency and discoverability, rather than simply adding reports. |
| Reliability controls | Database row locks, atomic purchase/sale/adjustment functions, oversell checks, snapshotted average-cost COGS, idempotency indexes, tenant/branch checks | Strong foundations. Client-generated idempotency keys and direct catalogue write permissions weaken the intended guarantees. |
| Shared UI controls | Existing Select, DatePicker, Toggle and Sheet components | Mostly follows project conventions; the member chooser is a separate ad hoc search control. |

## Priority findings

### 1. Branch selection is not carried into inventory writes — high

The inventory pages resolve the URL's `?branch=`. Product creation, purchase, sale and adjustment actions call `getSessionContext()` with no branch argument. That resolver falls back to the first active branch. The forms do not submit an explicit branch context, and member search has the same fallback.

For an owner viewing a second branch, Add Product can create the product in the first branch. Receiving, selling and adjusting a second-branch product can fail with “Product not found,” because the RPC compares the product against the first branch. The sale member picker searches that first branch too.

Carry a validated branch ID into every operation. For an existing product, derive and authorize its actual branch; for product creation, explicitly validate the chosen branch. Keep member search under the same context.

Evidence: `src/app/dashboard/inventory/page.tsx`, `src/features/inventory/actions.ts:212,477,601,679`, `src/core/auth/get-session-context.ts:318`, `src/features/payments/global-payment-actions.ts:56`. This was confirmed by tracing the inputs and resolver; a live multi-branch session was unavailable.

### 2. Idempotency keys can be reused for a different transaction — high

Purchase, sale and adjustment keys use a product ID, React `useId()` and a component-local submission counter starting at zero. React's installed client implementation generates IDs from a page-local counter. A fresh browser document resets that counter; repeating the same workflow can produce the same transaction key.

The RPC finds the existing organization/key and immediately returns its ID, without comparing the new transaction payload. A genuinely new transaction can therefore be treated as a retry and appear successful without changing stock. Keys do not include the operator either, so matching component IDs across users are another collision path.

Use a random UUID per new transaction intent, retain it during retries, and replace it only when starting a new transaction. On replay, validate the product, branch and immutable payload; allow the deliberate receipt-linking follow-up separately.

Evidence: `SaleForm.tsx:25,62`, `PurchaseForm.tsx:24,26`, `AdjustmentForm.tsx:23,47`; migration `0081` replay paths; installed React client implementation `mountId()` and `globalClientIdCounter`. This is a source-confirmed design risk; a browser reload collision was not reproduced in an authenticated session.

### 3. Expired stock has no visible attention state or sale exclusion — high

`isExpiringSoon()` only accepts dates from today through the next 30 days. Once a batch expires, it drops out of the Expiring tab and expiry attention count. There is no Expired tab or expired badge to replace that warning. The sale form and SQL check total stock, without excluding expired batches.

An expired earliest batch also masks a later batch that is genuinely expiring soon: the query returns only the earliest remaining expiry, and the predicate rejects that past date. Conversely, the legacy product-level expiry fallback can warn on a product with zero stock.

Add separate Expired, Expiring soon and expiry-unknown states based on remaining batch quantities. Show units and cost at risk. Exclude expired units from sellable stock for applicable products and provide a clear write-off action. Stop relying on a stale product-level expiry when tracked batches are exhausted.

Evidence: `src/features/inventory/status.ts:10`, `queries.ts:31`, `InventoryBoard.tsx:22`, migration `0081:305,347`. Local checks confirmed the warning behavior and that the sale RPC accepts transactions with expired stock present. This does not establish which physical unit the operator sold.

### 4. Expiry write-offs can reduce the wrong batch — high

Both sales and negative adjustments consume purchase receipts in purchase-date order. The Expired action accepts only a product and quantity, with no batch ID. If an earlier receipt expires in January and a later receipt expired in October, writing off October's stock reduces January's remaining batch quantity instead.

The local SQL check reproduced this: two receipts had five units each; after an expiry write-off, the non-expired receipt had four units and the expired receipt still had five.

Make damaged/expired adjustments explicitly batch-aware. Offer earliest-expiry-first allocation for sales with operator-visible guidance, or an explicit batch selector. Record allocations so batch history is reconstructable. Moving weighted-average cost can remain the financial cost method; changing physical batch allocation does not require changing COGS to FIFO.

Evidence: migration `0081:347,454,458`; `AdjustmentForm.tsx`. Positive corrections and returns are also unbatched: they increase product stock without restoring or creating a batch quantity.

### 5. “Return to stock” does not handle a customer return financially — high

The Return action increases stock but has no original sale, maximum returnable quantity, refund amount, refund method, tax reversal or batch restoration. Sales, revenue and COGS remain unchanged. The local SQL check confirmed that the original sale remained and batch remaining quantities did not increase.

If this is intended only as an operational return, label and explain it clearly. Add a separate customer-return flow linked to the original sale, with partial returns, condition checks, refund records and consistent financial reversal. Add compensating void/reversal entries for mistakes rather than editing historical stock movements.

Evidence: `AdjustmentForm.tsx:14`, `actions.ts:686`, migration `0081:426,445,454`.

### 6. Date rules and financial labels disagree — high

Today's Sales sums `final_amount_minor`, including GST. Month Revenue uses `base_amount_minor`, excluding GST. Month revenue/profit filters `created_at`, whereas the product-sales reports use `sale_date`. A sale dated in September but entered in October contributes to October's inventory dashboard and September's sales report. The actual query code reproduced this discrepancy.

The sale form supplies no sale date, so SQL defaults to database `current_date`. That is not explicitly IST. With a UTC database session, sales between midnight and 05:29 IST receive the previous calendar date; an isolated date-boundary check demonstrated the difference. The deployed database timezone was not checked.

Use one documented transaction-date policy, calculate the default date in IST, and apply date bounds consistently. Label collections including GST separately from revenue excluding GST. Rename Month Profit to Product Gross Profit unless other losses and costs are included.

Evidence: `queries.ts:496–548`, `SaleForm.tsx`, migration `0081:330`, `src/features/reports/queries.ts:188`.

### 7. Write-offs do not reduce the reported profit — high

Damaged and expired movements record a quantity and unit cost, and Stock Movement reports their value. However, the inventory Month Profit is sales revenue minus sale COGS only. The overall financial report calculates profit from payments, product sales and operating expenses without incorporating inventory write-offs or stock correction losses.

For example, five damaged units costing ₹1,000 each reduce inventory by ₹5,000 while the displayed profit remains unchanged. Product gross profit can legitimately exclude such losses if clearly labeled; the overall net-profit report needs a consistent loss treatment.

Recognize inventory losses in the profitability calculation or a linked loss ledger. Handle correction gains/losses explicitly and avoid double-counting a write-off that also creates an expense.

Evidence: `queries.ts:543–559`, `src/features/reports/queries.ts:995`, `src/features/financial-reports/service.ts:682`.

### 8. Archiving hides stock value but does not stop selling — high

Archive changes status without requiring zero stock. Dashboard and financial inventory snapshots sum only active products, so an archived product with remaining units disappears from valuation and on-hand totals. That changes the reported asset value without a physical stock movement.

The detail view still offers Sell based on user role, and the sale RPC checks `deleted_at` but not active status. A local SQL check confirmed an archived product remained sellable; the actual dashboard query confirmed its stock was excluded.

Separate catalogue availability from stock ownership. Value all held stock, show active and archived subtotals when useful, and enforce the intended sale policy in both UI and SQL. Either block archive while stock remains or make the remaining-stock consequence explicit.

Evidence: `actions.ts:370`, `ProductDetailView.tsx:175`, `queries.ts:525`, `src/features/reports/queries.ts:292`, migration `0081:305`.

### 9. Lists and totals can be silently incomplete — medium; high at volume

Product lists, expiry lookups and dashboard sales use unpaginated selects. The checked-in API configuration sets `max_rows = 1000`. Stock Movement summary and Product Sales breakdown request up to 5,000 rows, but an API maximum can still cap that response; those functions do not loop over pages.

A simulated 1,000-row response cap applied to the actual query code reduced 1,007 products to 1,000 listed and counted, with no warning. The deployed API maximum was not inspected. Even below the cap, repeatedly querying the same products and expiry rows adds work, and a large product-ID `in()` filter can become unwieldy.

Use database aggregates for totals and bounded server pagination for lists; chunk batch lookups. Product history is capped at 100 and member purchase history at 200, with no way to request older rows or indication of the total history.

Evidence: `supabase/config.toml:18`, `queries.ts:58,131,199,341,434,498`.

### 10. Controls for staff and direct writes need a clearer policy — medium

Any staff user may record inventory sales with editable price, discount and GST, including a 100% discount. The existing membership-payment permission flags are not consulted by inventory. This may be intentional, but there are no inventory-specific sell/discount/price-override permissions or approval thresholds.

Staff can read purchase cost and profitability through the inventory page and underlying select policies, despite Expenses and Financial Reports being owner-only. Define whether this financial visibility is intended.

The catalogue's owner `FOR ALL` policy also permits direct writes to stock/cost columns if the deployed table grants allow updates. The UI respects the ledger, but the checked-in schema has no column restriction or stock-mutation guard enforcing “every stock change has a movement.” Audit triggers record edits; they do not create stock movements. This is an integrity-hardening gap, not evidence of cross-tenant exposure.

Evidence: `actions.ts:605`, `SaleForm.tsx:68–73`, migration `0058:587,604`, `get-session-context.ts:338`. Verify live grants before classifying this as an exploitable deployed path.

## Criticism of the current experience

- **The screen looks more certain than its data warrants.** Month Profit sounds like a final result, while it is sales gross profit. Inventory Value excludes inactive stock. An attention count can clear when stock passes its expiry date.
- **“In stock” is mislabeled.** That tab selects all active products, including zero-stock rows. Rename it Active Products/All Active, or actually filter positive stock.
- **“Value” uses two meanings.** The headline values stock at average cost; Sort by Value ranks at selling price. Use Cost Value and Retail Value labels.
- **The attention card is an incomplete shortcut.** It opens just one of out-of-stock, low-stock or expiring tabs, retaining any search/category filter that can hide the relevant items. Add a combined Needs Attention view and make the filter behavior explicit.
- **Mobile loses the most useful comparison information.** Below `xl`, unit selling price, average cost and margin are hidden; a phone user sees quantity and total shelf value. Add a compact selling-price line and optional cost/margin expansion. This assessment is based on responsive classes, not a live screenshot.
- **Negative margins are styled as positive.** The table applies the positive color regardless of the actual percentage. Color losses correctly; sale entry should show the effect of a discount on margin.
- **Selling and receiving require repeated navigation.** A product row opens details; there is no counter-level quick Sell or Receive action, basket, scanner or multi-product bill. A simple Quick Sale entry point would help more immediately than sophisticated forecasting.
- **Batch support is mostly invisible to the operator.** The system stores batch quantities and expiry but shows only next expiry and receipt history. Add a remaining-batches table with quantity, expiry, cost, receipt reference and status.
- **History omits details already fetched.** The query loads actual purchase/sale date, invoice reference and expense linkage, but the detail screen does not show them. It displays recording time instead and truncates notes/reasons without expansion. Distinguish event date from recorded-at time.
- **Recovery from partial success is ambiguous.** Product creation may succeed while opening stock/image fails, yet returns an error and leaves Add Product available. Retrying can create another product. Purchase receipt failure also shares the ordinary failure state, although transaction replay protection exists within the same form. Use explicit Saved with Follow-up Needed states and an attachment retry action.
- **The member picker lacks mature search behavior.** It has no visible loading/no-results/error state, does not discard stale in-flight responses, and does not expose combobox navigation. Use or extend the shared SearchableSelect behavior.
- **Filters are disposable.** Search, tab and sort are local state and are not encoded in the URL. Returning from details or sharing a view cannot reliably restore the same working context. Tab counts also ignore the selected category/search; label them as branch totals or scope them consistently.
- **Reports are disconnected from action.** Product Sales, Valuation and Stock Movement already exist elsewhere, but Inventory offers no direct route to them or contextual product drill-down.

## Missing capabilities, ordered by practical value

| Priority | Capability | Why it matters |
| --- | --- | --- |
| First | Linked returns/refunds, sale voids and mistake corrections | Corrects stock and money together while preserving history. |
| First | Visible batch stock and targeted expiry/damage actions | Makes existing batch data operationally usable. |
| First | Stock count workflow across several products | A guided physical count is more efficient and auditable than opening each item separately. |
| Next | Quick sale with multiple products and a sale receipt | Supports an actual gym-counter transaction rather than several unrelated entries. |
| Next | Import/export, duplicate SKU warning, product variants | Reduces onboarding work and errors for sizes, flavors and pack sizes. |
| Next | Supplier directory, unpaid/part-paid purchase status, supplier returns | Distinguishes receiving goods from paying a supplier and supports corrections to purchase cost. |
| Next for multi-branch gyms | Shared product identity and stock transfers | Avoids re-entering each catalogue item and records both transfer legs without fake purchases/sales. |
| Later | Reorder queue with suggested quantity and preferred supplier | Turns the existing threshold into a restocking workflow; demand and lead-time estimates can follow. |
| Later | Slow-moving/dead stock, turnover, stockout history and expiry-loss trends | Gives owners actionable stock decisions once the underlying records are trustworthy. |
| Only if needed | Equipment asset/service tracking | An equipment category alone does not track assets, warranties, maintenance or depreciation. Keep this separate from retail stock. |

Category customization, barcode scanning, units of measure and purchasing approvals should follow actual gym demand. They are useful expansions, but they do not solve the current correctness issues.

## Suggested delivery order

1. **Correctness milestone:** branch context, UUID transaction keys, IST dates, consistent reporting periods, expired-stock visibility, targeted batch write-offs, archive valuation/sale rules, and complete aggregates. Define and implement return and inventory-loss accounting before presenting net profit as dependable.
2. **Daily-use milestone:** quick Sell/Receive, batch table, linked corrections and refunds, complete history with filters/pagination, preserved list state, mobile price/margin visibility, clearer success/recovery states and report links.
3. **Growth milestone:** stocktake sessions, imports, product variants/barcodes, supplier balances, transfers and reorder planning, in the order justified by real usage.

Keep the existing shared controls, stock ledger and weighted-average COGS foundation. A complete redesign is unnecessary. The first milestone should make the numbers and transaction outcomes trustworthy; the next should reduce repeated work at the counter.

## Verification performed

- Loaded the checked-in inventory table definitions and `0081` RPCs into an isolated local PGlite database with minimal auth/branch fixtures. Confirmed the wrong-batch expiry write-off, sale acceptance with expired stock present, an unbatched return without sale reversal, and archived-product sale acceptance. These checks exercised SQL, not a simplified JavaScript recreation of its rules.
- Exercised actual `getInventoryDashboardStats`, `listProducts` and expiry predicates against focused fixtures. Confirmed exclusion of archived stock, inclusion of a prior-period sale entered this month, zero-stock legacy expiry warnings, omission of already-expired warnings, and silent truncation under a simulated 1,000-row API cap.
- Checked the UTC/IST date boundary at 00:15 IST. The database `current_date` risk remains conditional on the deployed session timezone.
- Inspected the installed React ID generation and RPC replay paths for the idempotency collision risk. Did not claim a live browser reproduction.
- Attempted a read-only dev inventory visit; it redirected to sign-in. No credentials were obtained, and no live transaction was submitted.
- No comprehensive regression suite or build was run; application code was unchanged.
