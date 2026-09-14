"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { connectWhatsAppAccount } from "@/features/whatsapp/actions";
import { loadFacebookSdk } from "@/features/whatsapp/facebook-sdk-script";
import { ButtonLabel } from "@/components/ButtonLabel";
import { ConnectIcon } from "@/core/ui/icons";

type EmbeddedSignupSession = { wabaId: string; phoneNumberId: string };

/** How long to wait for the Facebook SDK before telling the owner something's wrong. */
const SDK_LOAD_TIMEOUT_MS = 8000;

/**
 * Meta WhatsApp Embedded Signup: the JS-SDK popup flow (not a plain OAuth
 * redirect), because it's the only flow that reports back which WABA and
 * phone number the gym owner picked inside the popup — a redirect-only
 * exchange only proves *a* WABA was authorized, not *which one* when an
 * account has several. Meta posts that selection via `window.postMessage`
 * while the popup is open; the final `FB.login` callback separately hands
 * back a one-time `code`. Both are required before the server can do
 * anything, so the button stays disabled until the SDK has loaded.
 */
export function WhatsAppConnectButton({ appId, configId }: { appId: string; configId: string }) {
  const router = useRouter();
  const [sdkReady, setSdkReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sessionRef = useRef<EmbeddedSignupSession | null>(null);

  useEffect(() => {
    let live = true;
    const timeoutId = window.setTimeout(() => {
      if (live) {
        setError(
          "Facebook's connect script is taking a long time to load — if this doesn't finish, an ad blocker or privacy extension may be blocking connect.facebook.net. Allow that domain and reload.",
        );
      }
    }, SDK_LOAD_TIMEOUT_MS);

    loadFacebookSdk(appId).then(
      () => {
        if (!live) return;
        window.clearTimeout(timeoutId);
        setSdkReady(true);
      },
      () => {
        if (!live) return;
        window.clearTimeout(timeoutId);
        setError("Couldn't load Facebook's connect script. Check your network connection or disable an ad blocker for this site, then reload.");
      },
    );

    return () => {
      live = false;
      window.clearTimeout(timeoutId);
    };
  }, [appId]);

  const handleMessage = useCallback((event: MessageEvent) => {
    if (event.origin !== "https://www.facebook.com" && event.origin !== "https://web.facebook.com") return;
    try {
      const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event === "FINISH" || data.event === "FINISH_ONLY_WABA") {
        const wabaId = data.data?.waba_id;
        const phoneNumberId = data.data?.phone_number_id;
        if (typeof wabaId === "string" && typeof phoneNumberId === "string") {
          sessionRef.current = { wabaId, phoneNumberId };
        }
      }
    } catch {
      // Not a WhatsApp Embedded Signup message — ignore.
    }
  }, []);

  function handleConnect() {
    if (!window.FB) {
      setError("WhatsApp connect isn't ready yet — wait a moment and try again.");
      return;
    }
    setError(null);
    sessionRef.current = null;
    window.addEventListener("message", handleMessage);

    window.FB.login(
      async (response) => {
        window.removeEventListener("message", handleMessage);
        const code = response.authResponse?.code;
        const session = sessionRef.current;

        if (!code || !session) {
          setError("WhatsApp connection was cancelled or didn't finish.");
          return;
        }

        setPending(true);
        const result = await connectWhatsAppAccount({
          code,
          wabaId: session.wabaId,
          phoneNumberId: session.phoneNumberId,
        });
        setPending(false);

        if (result.error) {
          setError(result.error);
          return;
        }
        router.refresh();
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        // Embedded Signup v4's documented shape for a standard WABA/phone
        // connection (not the separate "Coexistence"/WhatsApp Business app
        // import flow, which additionally needs featureType). v2/v3's
        // `{ feature: "whatsapp_embedded_signup", sessionInfoVersion: 3 }`
        // is deprecated — Meta is retiring it on 2026-10-15, and the old
        // `feature` key "does nothing" under v4 per Meta's own migration
        // guidance. The completion postMessage's shape (type:
        // "WA_EMBEDDED_SIGNUP", event: "FINISH"/"FINISH_ONLY_WABA",
        // data.waba_id/data.phone_number_id) is unchanged in v4, so
        // handleMessage below needs no change.
        extras: { setup: {} },
      },
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleConnect}
        disabled={!sdkReady || pending}
        className="flex min-h-[46px] w-full items-center justify-center border-none bg-hi text-[13px] font-bold text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={ConnectIcon} pending={pending || !sdkReady}>
          {pending ? "Connecting…" : sdkReady ? "Connect WhatsApp" : "Loading…"}
        </ButtonLabel>
      </button>
      {error ? <p className="text-[11.5px] font-semibold text-accent">{error}</p> : null}
    </>
  );
}
