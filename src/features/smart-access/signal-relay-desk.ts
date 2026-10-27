import "server-only";

import { signRelayRequest } from "./adms-security";

/** Wake the device's held poll as soon as an enrollment command commits.
 * The database's pg_net trigger remains the fallback for all queue writers. */
export async function signalRelayDesk(serial: string): Promise<void> {
  const secret = process.env.ESSL_RELAY_SECRET;
  if (!secret || secret.length < 32 || !/^[A-Z0-9_-]{1,64}$/.test(serial)) return;
  const url = "https://push.myfitdesk.app/_desk/signal";
  const body = JSON.stringify({ serial });
  try {
    const headers = await signRelayRequest(url, "POST", body, secret);
    await fetch(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // The durable database signal and the relay heartbeat still deliver it.
  }
}
