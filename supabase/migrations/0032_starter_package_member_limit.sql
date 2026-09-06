-- Raise the Starter package's member cap from 150 to 300, per owner decision.
-- platform_packages' seeding pattern (migration 0031) is a re-runnable
-- upsert specifically so a limit/price change later is a new migration
-- with a plain `update`, not an edit to an already-applied migration file.
update platform_packages set max_members = 300 where code = 'starter_monthly';
