-- Extensions and custom schemas, extracted from live introspection of the
-- source project (pgedlnxuuelmtpmbkdwm) on 2026-09-16.
--
-- NOTE: citext and btree_gist are installed in the `public` schema on the
-- source project, which trips Supabase's "Extension in Public" security
-- advisory (finding L-4 in this app's own audit backlog). That was a
-- deliberate, measured decision on the source project — moving citext out
-- of `public` breaks unqualified `citext` DDL project-wide unless
-- `extensions` is added back onto the search_path, which reintroduces the
-- exposure it was meant to fix. Replicated here as-is to match; revisit
-- only if you want to re-litigate that call on the new project too.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE SCHEMA IF NOT EXISTS app;
