"use client";

import { useState } from "react";
import { connectPaymentGateway, disconnectPaymentGateway } from "@/features/payment-gateway/actions";
import type { PaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { ButtonLabel } from "@/components/ButtonLabel";
import { ConnectIcon, DisconnectIcon } from "@/core/ui/icons";
import { RequiredMark } from "@/components/RequiredMark";
import { PasswordField } from "@/components/PasswordField";

const PROVIDER_LABEL: Record<"razorpay" | "phonepe", string> = {
  razorpay: "Razorpay",
  phonepe: "PhonePe",
};

/**
 * Settings → Payments → Payment gateway. Owner-only, matching the rest of
 * this page. Each gym connects its OWN gateway account by pasting the Key
 * ID/Key Secret/webhook secret from its own dashboard — there is no
 * MyFitDesk-level gateway account, mirroring how the WhatsApp integration
 * connects each gym's own WABA rather than sharing one number. PhonePe is
 * selectable but not yet wired up (see src/features/payment-gateway/
 * providers/phonepe.ts) — picking it surfaces a clear error rather than
 * pretending to connect.
 */
export function PaymentGatewaySettingsCard({
  integration,
  organizationId,
  origin,
}: {
  integration: PaymentGatewayIntegrationSummary;
  organizationId: string;
  /** This request's origin, resolved server-side (see resolveOrigin()) —
   * deliberately not read from window.location on the client, which would
   * be unset during the server-rendered pass and cause a hydration
   * mismatch on first paint. */
  origin: string;
}) {
  const connected = integration?.status === "connected";
  const [provider, setProvider] = useState<"razorpay" | "phonepe">(integration?.provider ?? "razorpay");
  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const webhookUrl = `${origin}/api/webhooks/payments/${provider}/${organizationId}`;

  async function handleConnect() {
    setPending(true);
    setError(null);
    const result = await connectPaymentGateway({ provider, keyId, keySecret, webhookSecret });
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setKeyId("");
    setKeySecret("");
    setWebhookSecret("");
  }

  async function handleDisconnect() {
    setPending(true);
    setError(null);
    const result = await disconnectPaymentGateway();
    setPending(false);
    if (result.error) setError(result.error);
  }

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Payments — Payment gateway</span>

      {!connected ? (
        <>
          <p className="text-[12.5px] leading-relaxed text-mute">
            Connect your gym&apos;s own payment gateway account to send real payment links for pending
            UPI payments. Money goes straight to your gateway account — MyFitDesk never holds it.
          </p>

          {integration?.status === "error" && integration.lastError ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {integration.lastError}
            </p>
          ) : null}

          <label className="flex flex-col gap-1.5">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Provider</span>
            <div className="flex gap-1.5">
              {(["razorpay", "phonepe"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setProvider(p)}
                  className={`min-h-[40px] flex-1 border-[1.5px] px-3 text-[11.5px] font-bold ${
                    provider === p ? "border-ink bg-ink text-paper" : "border-line"
                  }`}
                >
                  {PROVIDER_LABEL[p]}
                </button>
              ))}
            </div>
          </label>

          {provider === "phonepe" ? (
            <p className="border-[1.5px] border-line bg-sand/60 px-3 py-2 text-[12px] text-mute">
              PhonePe isn&apos;t available yet — pick Razorpay for now.
            </p>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                  Key ID
                  <RequiredMark />
                </span>
                <input
                  value={keyId}
                  onChange={(e) => setKeyId(e.target.value)}
                  placeholder="rzp_live_..."
                  className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                  Key Secret
                  <RequiredMark />
                </span>
                <PasswordField
                  label="Key Secret"
                  value={keySecret}
                  onChange={(e) => setKeySecret(e.target.value)}
                  className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                  Webhook secret
                  <RequiredMark />{" "}
                  <span className="font-normal normal-case tracking-normal text-mute">
                    — set this same value when you add the webhook URL below in Razorpay
                  </span>
                </span>
                <PasswordField
                  label="Webhook secret"
                  value={webhookSecret}
                  onChange={(e) => setWebhookSecret(e.target.value)}
                  className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
                />
              </label>

              <div className="flex flex-col gap-1">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
                  Webhook URL — add this in Razorpay → Webhooks
                </span>
                <span className="break-all border-[1.5px] border-line bg-sand/60 px-2.5 py-2 font-mono text-[10.5px]">
                  {webhookUrl}
                </span>
              </div>

              {error ? (
                <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                  {error}
                </p>
              ) : null}

              <button
                type="button"
                disabled={pending || !keyId.trim() || !keySecret.trim() || !webhookSecret.trim()}
                onClick={handleConnect}
                className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink disabled:opacity-60"
              >
                <ButtonLabel icon={ConnectIcon} pending={pending}>
                  {pending ? "Connecting…" : "Connect Razorpay"}
                </ButtonLabel>
              </button>
            </>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12.5px]">
            <Field label="Provider" value={PROVIDER_LABEL[integration.provider]} />
            <Field label="Status" value="Connected" />
            <Field
              label="Connected"
              value={
                integration.connectedAt
                  ? new Date(integration.connectedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata",
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })
                  : "—"
              }
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Webhook URL</span>
            <span className="break-all border-[1.5px] border-line bg-sand/60 px-2.5 py-2 font-mono text-[10.5px]">
              {webhookUrl}
            </span>
          </div>

          {error ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {error}
            </p>
          ) : null}

          <button
            type="button"
            disabled={pending}
            onClick={handleDisconnect}
            className="flex items-center justify-center border-[1.5px] border-ink py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink disabled:opacity-60"
          >
            <ButtonLabel icon={DisconnectIcon} pending={pending}>
              {pending ? "Disconnecting…" : "Disconnect"}
            </ButtonLabel>
          </button>
        </>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className="text-[12.5px] font-bold">{value}</span>
    </div>
  );
}
