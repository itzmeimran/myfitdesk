/**
 * WhatsApp-test-specific module stub, layered on top of
 * test-server-hooks.mjs (load both, this one second, so it intercepts
 * first — Node calls the most-recently-registered hook first).
 *
 * Stubs @/core/rate-limit entirely rather than letting it fall through to
 * the real module: that module's own fallback path (see its doc comment)
 * constructs a real service-role Supabase client and attempts a network
 * call before falling back to in-process counting, which works but adds
 * noise and a real (failing) network attempt to every test run. Controlled
 * via `globalThis.__testRateLimitAllow` so a test can still exercise the
 * "rate limited" branch of the queue worker.
 */
import { registerHooks } from "node:module";

const STUBS = {
  "stub:rate-limit": `
    export async function checkRateLimit() {
      if (globalThis.__testRateLimitAllow === "throw") {
        throw new Error("rate-limit preflight failed (simulated)");
      }
      return globalThis.__testRateLimitAllow !== false;
    }
  `,
  "stub:supabase-js": `
    export function createClient() {
      throw new Error("The WhatsApp unit tests must use createFakeSupabase, not a network Supabase client.");
    }
  `,
  "stub:supabase-ssr": `
    export function createServerClient() {
      if (globalThis.__testWhatsAppClient) return globalThis.__testWhatsAppClient;
      throw new Error("The WhatsApp unit tests must use createFakeSupabase, not a network Supabase client.");
    }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/core/rate-limit") return { url: "stub:rate-limit", shortCircuit: true };
    if (specifier === "@supabase/supabase-js") return { url: "stub:supabase-js", shortCircuit: true };
    if (specifier === "@supabase/ssr") return { url: "stub:supabase-ssr", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url in STUBS) return { format: "module", source: STUBS[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});
