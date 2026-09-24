-- ===========================================================================
-- VERIFY: migration 0077 (WhatsApp credit pricing update)
--
-- Run this in the Supabase SQL Editor AFTER 0077_combined.sql.
--
-- Strictly READ-ONLY. Reads whatsapp_credit_rates and reports the real rate
-- every WhatsApp send is currently billed against, plus what your most
-- recent sends were actually charged under whichever rate was live at the
-- time -- that second part is what tells you whether the old 1/3 rate ever
-- actually reached a real send.
--
-- Read the PASS/FAIL table in result set 1: every row must say PASS.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with rates as (
  select category, credits_cost from public.whatsapp_credit_rates
),
checks as (
  select 1 as ord,
         'utility row exists' as check_name,
         exists (select 1 from rates where category = 'utility') as ok,
         'no row here is the exact bug this migration fixes' as detail

  union all select 2,
         'utility costs 5 credits',
         coalesce((select credits_cost from rates where category = 'utility') = 5, false),
         'was seeded 1 by migration 0062'

  union all select 3,
         'marketing row exists',
         exists (select 1 from rates where category = 'marketing'),
         'no row here is the exact bug this migration fixes'

  union all select 4,
         'marketing costs 12 credits',
         coalesce((select credits_cost from rates where category = 'marketing') = 12, false),
         'was seeded 3 by migration 0062'

  union all select 5,
         'authentication row exists and is unchanged (1 credit)',
         coalesce((select credits_cost from rates where category = 'authentication') = 1, false),
         'this migration deliberately does not touch it'

  union all select 6,
         'exactly 3 category rows total',
         (select count(*) from rates) = 3,
         'the table''s own check constraint allows only these 3'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the rates as Postgres now holds them ─────────────────
select category, credits_cost, updated_at
  from public.whatsapp_credit_rates
 order by category;

-- ── 3. Informational: what recent sends were actually charged ──────────────
-- If any 'utility' row here shows credits < 5 (or 'marketing' shows < 12)
-- with a created_at AFTER this migration ran, something is still bypassing
-- whatsapp_credit_rates -- report back rather than assuming this migration
-- alone closed the gap. Expect nothing surprising once this migration has
-- been live for a few sends.
select m.category,
       m.credits_used,
       m.status,
       m.origin,
       m.created_at
  from public.whatsapp_messages m
 where m.credits_used is not null
 order by m.created_at desc
 limit 20;

-- ── 4. Informational: current balances, for context ─────────────────────────
select organization_id, balance, purchased_total, used_total, updated_at
  from public.whatsapp_credit_balances
 order by updated_at desc
 limit 20;
