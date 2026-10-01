<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Environment mapping

The user confirmed these mappings on 2026-10-01:

| Environment | Supabase project reference | Canonical application URL |
| --- | --- | --- |
| Dev | `pgedlnxuuelmtpmbkdwm` | `https://dev.myfitdesk.app` |
| Production | `clbphruocsqsmklmrloq` | `https://myfitdesk.app` |

- Pass the intended Supabase project reference explicitly for database work. The repository's CLI link targets dev; production uses a different database.
- Use these custom domains for environment configuration and verification instead of generated Vercel deployment or branch URLs.
- Production's apex domain redirects to `https://www.myfitdesk.app`. Supabase's `myfitdesk_base_url` must use that direct URL for cron requests, because following the cross-host redirect drops the Authorization header.
- Dev cron requests need the existing Vercel automation bypass token from Vault (`vercel_protection_bypass`) in the `x-vercel-protection-bypass` header. Keep token values out of source control and logs.
- The application's dates, displays and wall-clock schedules use IST (`Asia/Kolkata`). Store timestamp instants in UTC.
