/**
 * Module hooks that let this project's *server* modules run under plain
 * `node`, so the payment/renewal paths can be exercised without a browser,
 * a Next server or a database.
 *
 * Three things stand in the way of importing them directly, all of them
 * environmental rather than logical:
 *
 *   - `@/…` — Node does not read tsconfig paths (see ts-alias-hook.mjs).
 *   - `server-only` — throws on import outside a React Server Component.
 *   - `next/server` — `after()` needs a live request scope. The stub here
 *     collects the callbacks instead, and exposes them so a test can decide
 *     whether to run them.
 *
 * Nothing in the app loads this; it is test scaffolding only.
 */
import { registerHooks } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = path.resolve(import.meta.dirname, "..", "src");

const STUBS = {
  "stub:server-only": "export default {};",
  "stub:next-headers": `
    export async function cookies() {
      return { getAll: () => [], get: () => undefined, set: () => {} };
    }
    export async function headers() { return new Map(); }
  `,
  "stub:next-cache": `
    export function revalidatePath() {}
    export function revalidateTag() {}
    export function updateTag(tag) { globalThis.__testUpdateTag?.(tag); }
    export function refresh() { globalThis.__testRouterRefresh?.(); }
    export function unstable_cache(...args) {
      // Most server tests never use display caching. Cache-specific checks
      // supply Next's real implementation with an isolated cache backend.
      if (!globalThis.__testUnstableCache) throw new Error("Install a test cache before using unstable_cache.");
      return globalThis.__testUnstableCache(...args);
    }
  `,
  "stub:next-server": `
    export const __afterCallbacks = [];
    export function after(fn) { __afterCallbacks.push(fn); }
    export async function __flushAfter() {
      const queued = __afterCallbacks.splice(0);
      for (const fn of queued) await fn();
    }
  `,
};

function isFile(candidate) {
  return existsSync(candidate) && statSync(candidate).isFile();
}

function firstExisting(base) {
  return [`${base}.ts`, `${base}.tsx`, base, path.join(base, "index.ts")].find(isFile) ?? null;
}

function resolveAlias(specifier) {
  return firstExisting(path.join(SRC, specifier.slice(2)));
}

/** TypeScript source imports its siblings without an extension; Node's ESM
 * resolver requires one. */
function resolveRelative(specifier, parentURL) {
  if (!specifier.startsWith(".") || !parentURL?.startsWith("file:")) return null;
  if (path.extname(specifier)) return null;
  // fileURLToPath, not `new URL(...).pathname` — the pathname of a
  // file: URL is URL-encoded and, on Windows, keeps a leading slash before
  // the drive letter ("/C:/Users/..."), which path.dirname/path.resolve
  // (the Windows-native `path` module) do not parse as the same path
  // fileURLToPath would produce ("C:\Users\..."). That mismatch silently
  // broke every extensionless relative import one file deep on Windows.
  const base = path.resolve(path.dirname(fileURLToPath(parentURL)), specifier);
  return firstExisting(base);
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "stub:server-only", shortCircuit: true };
    if (specifier === "next/server") return { url: "stub:next-server", shortCircuit: true };
    if (specifier === "next/headers") return { url: "stub:next-headers", shortCircuit: true };
    if (specifier === "next/cache") return { url: "stub:next-cache", shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const resolved = resolveAlias(specifier);
      if (resolved) return { url: pathToFileURL(resolved).href, shortCircuit: true };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      // Only once Node's own resolution has failed — so real packages are
      // never shadowed by a same-named source file.
      const relative = resolveRelative(specifier, context.parentURL);
      if (relative) return { url: pathToFileURL(relative).href, shortCircuit: true };
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url in STUBS) {
      return { format: "module", source: STUBS[url], shortCircuit: true };
    }
    // Node 22 can erase simple TypeScript syntax, but its native stripping
    // currently collides with Supabase's CommonJS dependencies when these
    // custom hooks are active. Transpile only this repo's source modules
    // through the already-installed TypeScript compiler and leave packages
    // to Node's normal loader.
    if (url.startsWith("file:") && /\.tsx?$/.test(new URL(url).pathname)) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const { outputText } = ts.transpileModule(source, {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          verbatimModuleSyntax: true,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
