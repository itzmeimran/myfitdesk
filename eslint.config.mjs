import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".worktrees/**",
    ".vercel/**",
  ]),
  {
    // The service client bypasses RLS — a human's permissions must govern
    // any operation in features/**, so it may only be reached from admin
    // scripts, webhook handlers, and the signup RPC path (plan.md §21.1,
    // §19.3). Importing it from a 'use client' file is already blocked at
    // build time by the `server-only` package inside service-client.ts.
    files: ["src/features/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/core/db/service-client", "@/core/db/service-client"],
              message:
                "features/** must not use the service client — it bypasses RLS. Use @/core/db/server-client instead.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
