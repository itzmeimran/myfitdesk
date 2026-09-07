/**
 * Resolves this project's `@/…` path alias for plain `node` runs.
 *
 * Node strips TypeScript types itself (22.18+), but it does not read
 * `tsconfig.json`, so a bare `node scripts/…` run cannot follow any `@/`
 * import. `scripts/generate-auth-email-templates.mjs` sidesteps that by only
 * ever reaching modules whose `@/` imports are `import type` (erased before
 * resolution) — the renewal logic has real value imports, so it needs this.
 *
 * Used with `--import ./scripts/ts-alias-hook.mjs`. Nothing in the app
 * itself loads this; it exists so the pure rules can be exercised directly,
 * without a bundler and without a copy of them drifting alongside.
 */
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SRC = path.resolve(import.meta.dirname, "..", "src");

function resolveAlias(specifier) {
  const base = path.join(SRC, specifier.slice(2));
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const resolved = resolveAlias(specifier);
      if (resolved) return { url: pathToFileURL(resolved).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
