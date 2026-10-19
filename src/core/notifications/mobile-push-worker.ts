import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NotificationRow } from "@/features/notifications/queries";
import { activitySources, mergeRelatedActivity } from "@/features/notifications/grouping";

type Device = { installation_hash: string; user_id: string; organization_id: string; expo_token: string };
type Job = { id: string; state: "pending" | "ticket"; attempts: number; ticket_id: string | null; ticket_at: string | null; notification: NotificationRow };
type Claim = { device: Device; lease: string; jobs: Job[] };
type ExpoResult = { status: "ok" | "error"; id?: string; details?: { error?: string } };
type Options = { fetch?: typeof fetch; now?: () => number; accessToken?: string; maxDevices?: number; maxDurationMs?: number };

export function pushMessage(device: Device, rows: readonly NotificationRow[]) {
  const id = rows.map(r => r.id).sort()[0];
  return {
    to: device.expo_token, title: "MyFitDesk", body: "New activity in your gym. Tap to view.",
    channelId: "gym-activity", sound: "default", priority: "normal", ttl: 3600,
    collapseId: id, tag: id,
    data: { kind: "gym-activity", version: 1, userId: device.user_id, organizationId: device.organization_id, notificationIds: rows.map(r => r.id) },
  };
}

/** Service-only worker. No raw tokens, Expo errors, names or amounts in logs.
 * Tickets are checked separately; an accepted ticket is never resent just
 * because its receipt is not yet available. Transport retries are bounded. */
export async function drainMobilePush(client: SupabaseClient, options: Options = {}) {
  const now = options.now ?? Date.now;
  const started = now();
  const send = options.fetch ?? fetch;
  const summary = { devices: 0, accepted: 0, receipts: 0, skipped: 0, retrying: 0, failed: 0 };
  async function expo(path: string, body: unknown) {
    const response = await send(`https://exp.host/--/api/v2/push/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json",
        ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(12_000),
    });
    // Do not surface Expo's error body, which may include device tokens.
    if (!response.ok) throw new Error("Push service unavailable");
    return response.json();
  }
  for (let i = 0; i < (options.maxDevices ?? 8) && now() - started < (options.maxDurationMs ?? 40_000); i++) {
    const { data, error } = await client.rpc("claim_mobile_push_jobs");
    if (error) throw new Error("Couldn't claim notification delivery work.");
    if (!data) break;
    const claim = data as Claim;
    const { device, lease, jobs } = claim;
    summary.devices++;
    async function update(ids: string[], values: Record<string, unknown>) {
      if (!ids.length) return;
      const result = await client.from("mobile_push_jobs").update({ ...values, lease: null }).eq("lease", lease).in("id", ids);
      if (result.error) throw new Error("Couldn't save notification delivery progress.");
    }
    async function retry(items: Job[]) {
      const lastAttempt = Math.max(...items.map(j => j.attempts), 1);
      const failed = lastAttempt >= 5;
      await update(items.map(j => j.id), { state: failed ? "failed" : "pending", last_error: "delivery_unavailable",
        available_at: new Date(now() + Math.min(1800, 30 * 2 ** lastAttempt) * 1000).toISOString() });
      summary[failed ? "failed" : "retrying"] += items.length;
    }
    async function invalidateToken() {
      const result = await client.from("mobile_push_devices").delete().eq("installation_hash", device.installation_hash).eq("expo_token", device.expo_token).eq("lease", lease);
      if (result.error) throw new Error("Couldn't remove an unavailable notification device.");
    }
    try {
      const ticketJobs = jobs.filter(j => j.state === "ticket" && j.ticket_id);
      if (ticketJobs.length) {
        try {
          const result = await expo("getReceipts", { ids: [...new Set(ticketJobs.map(j => j.ticket_id))] }) as { data?: Record<string, ExpoResult> };
          for (const job of ticketJobs) {
            const receipt = result.data?.[job.ticket_id!];
            if (receipt?.details?.error === "DeviceNotRegistered") { await invalidateToken(); break; }
            const expired = now() - Date.parse(job.ticket_at ?? "") > 23 * 3600_000;
            await update([job.id], receipt ? { state: receipt.status === "ok" ? "done" : "failed", last_error: receipt.status === "ok" ? null : "provider_rejected" }
              : expired ? { state: "failed", last_error: "receipt_unavailable" }
              : { available_at: new Date(now() + 120_000).toISOString() });
            if (receipt?.status === "ok") summary.receipts++;
          }
        } catch {
          // Receipt transport failure cannot turn an accepted ticket back
          // into a send; keep it for the next receipt check.
          for (const job of ticketJobs) {
            await update([job.id], now() - Date.parse(job.ticket_at ?? "") > 23 * 3600_000
              ? { state: "failed", last_error: "receipt_unavailable" }
              : { available_at: new Date(now() + 300_000).toISOString() });
          }
        }
      }
      const pending = jobs.filter(j => j.state === "pending");
      if (!pending.length) continue;
      const rows = pending.map(j => ({ ...j.notification, readAt: null }));
      const paymentIds = rows.filter(r => r.entity_type === "payment" && r.entity_id).map(r => r.entity_id!);
      const subscriptionIds = rows.filter(r => r.entity_type === "member_subscription" && r.entity_id).map(r => r.entity_id!);
      const payments = paymentIds.length ? await client.from("payments").select("id,subscription_id").eq("organization_id", device.organization_id).in("id", paymentIds) : { data: [], error: null };
      const subscriptions = subscriptionIds.length ? await client.from("member_subscriptions").select("id,member_id").eq("organization_id", device.organization_id).in("id", subscriptionIds) : { data: [], error: null };
      if (payments.error || subscriptions.error) { await retry(pending); continue; }
      const paymentMap = new Map<string,string>((payments.data ?? []).filter(p => p.subscription_id).map(p => [p.id,p.subscription_id]));
      const memberMap = new Map<string,string>((subscriptions.data ?? []).map(s => [s.id,s.member_id]));
      const groups = mergeRelatedActivity(rows, paymentMap, memberMap);
      for (const group of groups) {
        if (now() - started >= (options.maxDurationMs ?? 40_000)) break;
        const sources = activitySources(group);
        const groupJobs = pending.filter(j => sources.some(r => r.id === j.notification.id));
        const ids = groupJobs.map(j => j.id);
        const current = await client.rpc("mobile_push_claim_is_current", {
          p_installation_hash: device.installation_hash, p_lease: lease, p_notification_ids: sources.map(r => r.id),
        });
        if (current.error) { await retry(groupJobs); continue; }
        if (current.data !== true) { await update(ids, { state: "skipped" }); summary.skipped += ids.length; continue; }
        try {
          const result = await expo("send", [pushMessage(device, sources)]) as { data?: ExpoResult[] };
          const ticket = result.data?.[0];
          if (ticket?.details?.error === "DeviceNotRegistered") { await invalidateToken(); break; }
          if (ticket?.status === "ok" && ticket.id) {
            await update(ids, { state: "ticket", ticket_id: ticket.id, ticket_at: new Date(now()).toISOString(),
              available_at: new Date(now() + 15 * 60_000).toISOString(), last_error: null });
            summary.accepted++;
          } else if (ticket?.details?.error === "MessageRateExceeded" || !ticket) await retry(groupJobs);
          else { await update(ids, { state: "failed", last_error: "provider_rejected" }); summary.failed += ids.length; }
        } catch { await retry(groupJobs); }
      }
    } finally {
      // Do not release a newer worker's lease after this worker timed out.
      const released = await client.from("mobile_push_devices").update({ leased_until: null })
        .eq("installation_hash", device.installation_hash).eq("lease", lease);
      if (released.error) throw new Error("Couldn't release notification delivery work.");
    }
  }
  return summary;
}
