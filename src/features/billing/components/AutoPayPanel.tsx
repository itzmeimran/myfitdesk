"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { Select } from "@/components/Select";
import { useToast } from "@/components/Toast";
import { PaymentProcessingOverlay } from "@/components/PaymentProcessingOverlay";
import { formatMinor } from "@/core/money/format";
import { loadCheckoutScript, type CheckoutResponse } from "@/features/payment-gateway/checkout-script";
import { createAutoPay, verifyAutoPayAuthorization, cancelAutoPay, refreshAutoPayStatus, setSaasWhatsAppReceipts } from "@/app/dashboard/billing/autopay-actions";
import type { AutoPayView } from "@/features/billing/autopay-queries";
import { recurringMethodLabel, recurringStatusLabel, TERMINAL_RECURRING_STATUSES } from "../autopay-policy";

const buttonClass = "min-h-11 border-[1.5px] border-ink px-4 py-2 text-[12.5px] font-bold text-ink transition hover:bg-ink hover:text-paper disabled:opacity-50";
export function AutoPayPanel({ view, timeZone }: { view: AutoPayView; timeZone: string }) {
  const router = useRouter(); const toast = useToast();
  const [selected, setSelected] = useState(view.choices[0]?.id ?? "");
  const [busy, setBusy] = useState(false); const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false); const [atEnd, setAtEnd] = useState(true);
  const sub = view.subscription; const priceChange = view.priceChange;
  const nonterminal = !!sub?.id && !TERMINAL_RECURRING_STATUSES.has(sub.status ?? "unknown");
  const choice = view.choices.find((c) => c.id === selected);
  const fmt = (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : null;
  const firstAt = fmt(view.firstBillingAt) ?? "the billing start shown by Checkout";
  const attention = sub?.status === "pending" || sub?.status === "halted";
  async function run(action: () => Promise<{ error: string | null; message?: string }>) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await action();
      if (result.error) setError(result.error);
      else { toast.success(result.message ?? "AutoPay updated."); setCancelOpen(false); router.refresh(); }
    } catch { setError("Couldn't reach the server. Refresh status before trying again."); }
    finally { setBusy(false); }
  }
  async function enable() {
    if (busy || !choice) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const result = await createAutoPay(choice.id);
      if (result.error) { setError(result.error); setBusy(false); return; }
      if (!result.session) { setNote(result.message ?? "Refresh to see your AutoPay status."); setBusy(false); router.refresh(); return; }
      await loadCheckoutScript();
      if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable.");
      const session = result.session;
      let callbackStarted = false;
      const checkout = new window.Razorpay({
        key: session.key, subscription_id: session.subscriptionId, name: "MyFitDesk",
        description: `${session.packageName} AutoPay`, theme: { color: "#bf3b15" },
        handler: (response: CheckoutResponse) => {
          callbackStarted = true; setVerifying(true);
          void verifyAutoPayAuthorization({ paymentId: response.razorpay_payment_id ?? "", subscriptionId: response.razorpay_subscription_id ?? "", signature: response.razorpay_signature ?? "" })
            .then((confirmed) => {
              if (confirmed.error) setError(confirmed.error);
              else setNote(confirmed.message ?? "Authorization response verified. Refresh status for confirmation.");
            }).catch(() => setError("Authorization confirmation is delayed. Refresh status; do not authorize another mandate."))
            .finally(() => { setBusy(false); setVerifying(false); router.refresh(); });
        },
        modal: { ondismiss: () => {
          if (callbackStarted) return;
          setBusy(false); setNote("Checkout closed. Refresh status to check whether a mandate was authorized."); router.refresh();
        } },
      });
      checkout.on("payment.failed", (response) => { setBusy(false); setError(response.error?.description ?? "Mandate authorization failed. You can try again or use manual payment."); router.refresh(); });
      checkout.open();
    } catch { setBusy(false); setError("Couldn't open Checkout. Your setup is saved; retry Enable AutoPay or Refresh status to reuse it."); }
  }
  if (!view.configured) return null;
  return <section id="autopay" className="flex flex-col gap-3 border-2 border-ink bg-paper p-4 sm:p-5" aria-labelledby="autopay-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="autopay-title" className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">AutoPay</h2>
      <span className="bg-sand px-2.5 py-1 text-[10px] font-bold">{priceChange ? "Renewal price requires action" : recurringStatusLabel(sub?.status ?? null, sub?.cancelAtEnd)}</span>
    </div>
    <p className="text-[12px] leading-relaxed text-mute">Authorize once and your MyFitDesk subscription will renew automatically. You can cancel AutoPay from your subscription settings.</p>
    {priceChange ? <div role="status" className="border-[1.5px] border-accent bg-accent/8 p-3 text-[12px] text-accent">
      <p className="font-bold">Your renewal price is now {formatMinor(priceChange.amountMinor, priceChange.currency)} from {fmt(priceChange.effectiveAt)}.</p>
      <p className="mt-1">Your current paid access is unchanged. {priceChange.status === "pending_cancel"
        ? "We are stopping your previous AutoPay mandate. Refresh status to continue."
        : priceChange.status === "review_required" ? "A debit from your previous mandate needs refund/reconciliation. Contact support before paying again."
        : "Authorize AutoPay at the updated price, or renew manually. Your previous mandate will not renew your plan at its old price."}</p>
      {priceChange.error ? <p className="mt-1">{priceChange.error}</p> : null}
    </div> : null}
    {sub?.id ? <dl className="grid gap-3 text-[12px] sm:grid-cols-3">
      {sub.name ? <div><dt className="text-mute">Plan</dt><dd className="font-bold">{sub.name}</dd></div> : null}
      <div><dt className="text-mute">AutoPay</dt><dd className="font-bold">{priceChange?.status === "pending_cancel" ? "Stopping previous mandate" : priceChange?.status === "review_required" ? "Requires reconciliation" : priceChange ? "Authorization required" : sub.enabled ? "Enabled" : sub.cancelAtEnd ? "Cancellation scheduled" : sub.status === "created" ? "Awaiting authorization" : "Disabled"}</dd></div>
      {sub.amountMinor !== null && sub.period ? <div><dt className="text-mute">Billing</dt><dd className="font-bold">{formatMinor(sub.amountMinor, sub.currency)} / {sub.period}</dd></div> : null}
      {recurringMethodLabel(sub.method) ? <div><dt className="text-mute">Payment method</dt><dd className="font-bold">{recurringMethodLabel(sub.method)}</dd></div> : null}
      {sub.currentStart ? <div><dt className="text-mute">Current access period</dt><dd className="font-bold">{fmt(sub.currentStart)} – {fmt(sub.currentEnd)}</dd></div> : null}
      {!priceChange && sub.nextBillingAt && sub.amountMinor !== null ? <div><dt className="text-mute">Next payment</dt><dd className="font-bold">{formatMinor(sub.amountMinor, sub.currency)} on {fmt(sub.nextBillingAt)}</dd></div> : null}
    </dl> : null}
    {attention ? <p className="border-[1.5px] border-accent bg-accent/8 p-3 text-[12px] text-accent">Your automatic subscription payment could not be completed. Razorpay manages retries. To make a manual payment, cancel AutoPay immediately and refresh status first; any unresolved charge must be reconciled before checkout.</p> : null}
    {sub?.setupPending ? <p className="text-[12px] text-mute">Mandate setup is saved. Resume authorization with Enable AutoPay, or refresh status if a previous request was interrupted.</p> : null}
    {(!nonterminal || sub?.status === "created") && choice ? <>
      <div className="flex flex-col gap-1.5 text-[12px] font-bold">
        <span>Plan and billing cycle</span>
        <Select aria-label="Plan and billing cycle" value={selected} disabled={busy} onChange={setSelected}
          className="font-medium" options={view.choices.map((c) => ({ value: c.id,
            label: `${c.name} — ${formatMinor(c.amountMinor, c.currency)} / ${c.period}` }))} />
      </div>
      <p className="text-[12px] text-mute">{formatMinor(choice.amountMinor, choice.currency)} will be automatically charged on {firstAt} and then every {choice.period} until cancelled, for up to {choice.totalCount} billing cycles. Razorpay may require a small mandate authentication transaction; this does not buy a subscription period.</p>
      <button className={buttonClass} disabled={busy} onClick={() => void enable()}>{busy ? "Opening Checkout…" : "Enable AutoPay"}</button>
    </> : !sub?.id && view.choices.length === 0 ? <p className="text-[12px] text-mute">AutoPay is not available for the current catalogue yet. Manual subscription payments remain available below.</p> : null}
    <div className="flex flex-wrap gap-2">
      {(sub?.id || sub?.setupPending) ? <button className={buttonClass} disabled={busy} onClick={() => void run(refreshAutoPayStatus)}>Refresh status</button> : null}
      {nonterminal ? <button className={buttonClass} disabled={busy} onClick={() => { setAtEnd(sub?.status === "active"); setCancelOpen(true); }}>Cancel AutoPay / Change plan</button> : null}
    </div>
    {nonterminal ? <p className="text-[11.5px] text-mute">To change plans, cancel this mandate first. Once Razorpay confirms cancellation and pending charges are reconciled, select a new plan and authorize a new mandate. Your payment history stays available.</p> : null}
    <label className="flex items-start gap-2 border-t border-line pt-3 text-[12px] text-mute">
      <input type="checkbox" className="mt-0.5" checked={view.receiptsEnabled} disabled={busy} onChange={(event) => void run(() => setSaasWhatsAppReceipts(event.target.checked))} />
      Send MyFitDesk payment receipts to the primary owner&apos;s WhatsApp number.
    </label>
    {note ? <p role="status" className="text-[12px] text-mute">{note}</p> : null}
    {error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 p-3 text-[12px] text-accent">{error}</p> : null}
    <PaymentProcessingOverlay open={verifying} title="Verifying mandate authorization…" detail="Your subscription dates will update only when Razorpay confirms a genuine charge." />
    <Sheet open={cancelOpen} onClose={() => { if (!busy) setCancelOpen(false); }} eyebrow="Manage AutoPay" title="Cancel AutoPay?">
      <p className="text-[12.5px] text-mute">Your gym keeps its already-paid access until {fmt(sub?.currentEnd)} under the existing access rules. Future automatic debits stop once Razorpay confirms cancellation.</p>
      {sub?.status === "active" ? <label className="flex gap-2 text-[12.5px]"><input type="checkbox" checked={atEnd} disabled={busy} onChange={(event) => setAtEnd(event.target.checked)} /> Cancel at the end of this billing period</label> : null}
      {!atEnd ? <p className="text-[12px] text-mute">Cancel immediately to use manual payment or choose a new plan after charge reconciliation.</p> : null}
      {error ? <p role="alert" className="text-[12px] text-accent">{error}</p> : null}
      <div className="flex gap-2"><button className={buttonClass} disabled={busy} onClick={() => setCancelOpen(false)}>Keep AutoPay</button><button className={buttonClass} disabled={busy} onClick={() => void run(() => cancelAutoPay(atEnd))}>{busy ? "Cancelling…" : "Confirm cancellation"}</button></div>
    </Sheet>
  </section>;
}
