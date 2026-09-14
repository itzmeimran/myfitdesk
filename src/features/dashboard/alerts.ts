import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { getInventoryAlertCounts } from "@/features/inventory/queries";
import { countLeadFollowUpsDue } from "@/features/leads/queries";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { getWhatsAppIntegrationSummary } from "@/features/whatsapp/queries";
import { canHandlePayments, canSeeFinancialReports, type Role } from "@/core/auth/permissions";

/**
 * Overview's "Needs attention" strip.
 *
 * Every condition here was already detected somewhere in the app and only
 * reachable by navigating to the screen that owns it — a gym owner had to
 * remember to go looking. Nothing new is computed: each count comes from the
 * same query the owning feature uses, so the strip can never disagree with
 * the screen it links to.
 *
 * Two hard rules, both of which the app leans on elsewhere:
 *
 *  1. **An alert strip is never a reason to take Overview down.** Every
 *     underlying query swallows its own errors and returns a zero/empty
 *     result — an unapplied migration, a role without access, a table that
 *     does not exist on this deployment. The worst outcome is a missing
 *     alert, never a crash on the app's landing screen.
 *  2. **Silence when all is well.** An empty array renders nothing at all,
 *     not an "everything's fine" card. Overview is already long on a phone,
 *     and a strip that is always present is one nobody reads.
 */

export type OverviewAlertTone = "urgent" | "attention";

export type OverviewAlert = {
  id: string;
  tone: OverviewAlertTone;
  /** The count that makes this actionable, rendered as the leading figure.
   * Null for a state rather than a quantity (WhatsApp credits exhausted). */
  count: number | null;
  label: string;
  detail: string;
  href: string;
};

/** Raw counts, before they are turned into rows. Kept separate from the
 * composition step so the copy and ordering below are a pure function of
 * numbers — and so the pending-payments count, which Overview has already
 * fetched for the Collected card, does not have to be re-queried here. */
export type OverviewAlertData = {
  lowStock: number;
  expiringStock: number;
  leadFollowUps: number;
  whatsappConnected: boolean;
  whatsappCredits: number;
};

export const EMPTY_ALERT_DATA: OverviewAlertData = {
  lowStock: 0,
  expiringStock: 0,
  leadFollowUps: 0,
  whatsappConnected: false,
  whatsappCredits: 0,
};

/** Below this, a gym is close enough to running out that an automated
 * reminder run could be cut short mid-way — worth saying before it happens
 * rather than after. */
export const LOW_WHATSAPP_CREDIT_THRESHOLD = 50;

/**
 * Loads everything the strip needs, in parallel, for one branch.
 *
 * Role gating here mirrors the RLS on each source rather than re-deciding
 * it: inventory and leads are owner-or-staff (`inventory_products_select`,
 * `leads_select`, migration 0058), WhatsApp is owner-only. A role that
 * cannot read a source does not query it — so a trainer issues nothing at
 * all and gets an empty strip, rather than firing four queries that RLS
 * would filter to nothing anyway.
 */
export async function getOverviewAlertData(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timeZone: string,
  role: Role,
): Promise<OverviewAlertData> {
  const canSeeOperations = canHandlePayments(role);
  if (!canSeeOperations) return EMPTY_ALERT_DATA;

  const todayIso = todayIsoInTimeZone(timeZone);
  const isOwner = canSeeFinancialReports(role);

  const [inventory, leadFollowUps, whatsapp, credits] = await Promise.all([
    getInventoryAlertCounts(supabase, organizationId, branchId, timeZone),
    countLeadFollowUpsDue(supabase, organizationId, branchId, todayIso),
    // The integration is checked, not just the balance: a gym that has never
    // connected WhatsApp has a zero balance permanently and does not want to
    // be told about it on every load for the rest of its life.
    isOwner ? getWhatsAppIntegrationSummary(supabase, organizationId).catch(() => null) : null,
    isOwner ? getWhatsAppCreditSummary(supabase, organizationId).catch(() => null) : null,
  ]);

  return {
    lowStock: inventory.lowStock,
    expiringStock: inventory.expiringSoon,
    leadFollowUps,
    whatsappConnected: whatsapp?.status === "connected",
    whatsappCredits: credits?.balance ?? 0,
  };
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * Turns the counts into ordered rows. Pure — no Supabase, no dates — so the
 * wording and the ordering can be reasoned about (and tested) without a
 * database.
 *
 * Ordered by how much money is at stake if it is ignored: unconfirmed
 * payments first (money already handed over that the gym has not banked),
 * then sending capability, then stock, then leads.
 */
export function buildOverviewAlerts(
  data: OverviewAlertData,
  options: {
    role: Role;
    branchSuffix: string;
    /** From the Collected card's own revenue summary, which Overview has
     * already fetched — passed in rather than re-queried. Owner-only, like
     * every other aggregate money figure on this screen. */
    pendingPaymentsCount: number;
  },
): OverviewAlert[] {
  const { branchSuffix, pendingPaymentsCount, role } = options;
  const alerts: OverviewAlert[] = [];
  // Owner-only sources are gated here as well as in the loader above, which
  // never populates them for anyone else. Deliberate belt-and-braces: this
  // function is pure and takes its data as an argument, so a future caller
  // passing a differently-sourced `OverviewAlertData` must not be able to
  // put an owner-only figure in front of staff. P0.2 is the precedent — a
  // UI-only gate let a staff session read every payment.
  const isOwner = canSeeFinancialReports(role);

  if (isOwner && pendingPaymentsCount > 0) {
    alerts.push({
      id: "pending-payments",
      tone: "urgent",
      count: pendingPaymentsCount,
      label: `${plural(pendingPaymentsCount, "payment", "payments")} awaiting confirmation`,
      detail: "Collected but not confirmed — the member still shows as owing.",
      href: `/dashboard/payments${branchSuffix}&dues=1`,
    });
  }

  if (isOwner && data.whatsappConnected && data.whatsappCredits === 0) {
    alerts.push({
      id: "whatsapp-credits-empty",
      tone: "urgent",
      count: null,
      label: "WhatsApp credits exhausted",
      detail: "Reminders and receipts will not send until you top up.",
      href: "/dashboard/whatsapp",
    });
  } else if (isOwner && data.whatsappConnected && data.whatsappCredits <= LOW_WHATSAPP_CREDIT_THRESHOLD) {
    alerts.push({
      id: "whatsapp-credits-low",
      tone: "attention",
      count: data.whatsappCredits,
      label: `WhatsApp ${plural(data.whatsappCredits, "credit", "credits")} left`,
      detail: "Enough for a few more sends. Top up before the next reminder run.",
      href: "/dashboard/whatsapp",
    });
  }

  if (data.lowStock > 0) {
    alerts.push({
      id: "low-stock",
      tone: "attention",
      count: data.lowStock,
      label: `${plural(data.lowStock, "product", "products")} low on stock`,
      detail: "At or below the reorder level you set.",
      href: `/dashboard/inventory${branchSuffix}`,
    });
  }

  if (data.expiringStock > 0) {
    alerts.push({
      id: "expiring-stock",
      tone: "attention",
      count: data.expiringStock,
      label: `${plural(data.expiringStock, "product expires", "products expire")} within 30 days`,
      detail: "Sell or write off before it becomes a loss.",
      href: `/dashboard/inventory${branchSuffix}`,
    });
  }

  if (data.leadFollowUps > 0) {
    alerts.push({
      id: "lead-follow-ups",
      tone: "attention",
      count: data.leadFollowUps,
      label: `${plural(data.leadFollowUps, "lead needs", "leads need")} a follow-up`,
      detail: "Due today or overdue.",
      href: `/dashboard/leads${branchSuffix}`,
    });
  }

  return alerts;
}
