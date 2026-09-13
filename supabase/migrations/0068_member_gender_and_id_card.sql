-- ─────────────────────────────────────────────────────────────────────────
-- members.gender (optional Male/Female, matching the leads table's own
-- gender field — leads already collect this and members never did) and
-- members.id_card_url/id_card_path (an optional second photo slot, same
-- shape as avatar_url/avatar_path — a bare provider-independent object key
-- going forward, with a legacy full-URL column kept for the same backward-
-- compatibility reason avatar_path/avatar_url already established).
-- ─────────────────────────────────────────────────────────────────────────

alter table members add column gender text check (gender is null or gender in ('male', 'female'));
alter table members add column id_card_url text;
alter table members add column id_card_path text;
