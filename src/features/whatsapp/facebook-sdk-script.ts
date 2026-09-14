/**
 * Loads Meta's Facebook JS SDK (for WhatsApp Embedded Signup) once per page,
 * on demand.
 *
 * A memoised promise rather than next/script: next/script dedupes by `src`
 * but only fires `onLoad` for the first mount that ever requested it — a
 * second `WhatsAppConnectButton` mount in the same client-side session
 * (found in production: the compact card on /dashboard/settings and the full
 * page at /dashboard/whatsapp render the very same component) never gets its
 * own `onLoad` called, so `sdkReady` gets stuck `false` forever with no error
 * shown — the button looks like it does nothing when clicked, because it's
 * silently `disabled`. Same class of bug already hit and fixed for
 * Razorpay's checkout.js — see `features/payment-gateway/checkout-script.ts`.
 */

declare global {
  interface Window {
    FB?: {
      init: (params: { appId: string; version: string; xfbml: boolean }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } }) => void,
        options: Record<string, unknown>,
      ) => void;
    };
    fbAsyncInit?: () => void;
  }
}

const FB_SDK_SRC = "https://connect.facebook.net/en_US/sdk.js";

let fbSdkScript: Promise<void> | null = null;

export function loadFacebookSdk(appId: string): Promise<void> {
  if (fbSdkScript) return fbSdkScript;
  fbSdkScript = new Promise<void>((resolve, reject) => {
    if (window.FB) {
      resolve();
      return;
    }
    window.fbAsyncInit = () => {
      window.FB?.init({ appId, version: "v21.0", xfbml: false });
      resolve();
    };
    const script = document.createElement("script");
    script.src = FB_SDK_SRC;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      // Let the next mount/retry try again rather than caching the failure forever.
      fbSdkScript = null;
      reject(new Error("Couldn't load Facebook's connect script."));
    };
    document.body.appendChild(script);
  });
  return fbSdkScript;
}
