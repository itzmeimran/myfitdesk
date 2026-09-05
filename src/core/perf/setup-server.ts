import "server-only";
import { registerPerfSink } from "./collector";
import { consolePerfSink } from "./console-sink";
import { databasePerfSink, isPerfPersistenceEnabled } from "./db-sink";

/**
 * Attaches the server-side destinations for spans. Idempotent and cheap —
 * called from createClient()/createServiceClient() rather than from an
 * instrumentation entry point, because Next has no single server bootstrap
 * that reliably runs before the first query in every runtime.
 *
 * Console output is opt-in even in development (PERF_LOG=console): a line
 * per Supabase call is genuinely useful when chasing a slow screen and
 * genuinely noisy the rest of the time.
 */
const GLOBAL_KEY = Symbol.for("fitdesk.perf.serverSinksInstalled");

export function ensureServerPerfSinks(): void {
  const slot = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (slot[GLOBAL_KEY]) return;
  slot[GLOBAL_KEY] = true;

  if (process.env.PERF_LOG === "console") registerPerfSink(consolePerfSink);
  if (isPerfPersistenceEnabled()) registerPerfSink(databasePerfSink);
}
