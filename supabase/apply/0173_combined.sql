-- Keep WhatsApp contact consent writes behind the guarded preference RPC.
--
-- Supabase default privileges can grant service_role direct table writes on
-- newly created public tables. Migration 0172 intended these tables to be
-- read-only outside the SECURITY DEFINER RPC, so revoke the inherited writes
-- explicitly while preserving diagnostic/read access.

revoke all on table public.whatsapp_contact_preferences from service_role;
revoke all on table public.whatsapp_contact_preference_events from service_role;

grant select on table public.whatsapp_contact_preferences to service_role;
grant select on table public.whatsapp_contact_preference_events to service_role;
