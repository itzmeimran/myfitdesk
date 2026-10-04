import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/core/db/database.types';
import { metaTimestampToIso, type WhatsAppStatusEvent } from '@/features/whatsapp/server/webhook';

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const missing = (code: string | undefined) => code === 'PGRST202' || code === '42P01';

/** Called only AFTER the existing raw-body signature verification. The tenant parser
 * and tenant writes remain unchanged; only the configured managed number enters here.
 * Migration 1023 belongs to AdminMyFitdesk, in the shared project. */
export async function consumePlatformInbox(db: SupabaseClient<Database>, payload: unknown, statuses: WhatsAppStatusEvent[], managedPhoneId: string | undefined) {
 const consumedStatuses = new Set<string>();
 if (!managedPhoneId) return { consumedStatuses, writeFailed: false };
 const inboxDb = db as unknown as SupabaseClient;
 let writeFailed = false;
 for (const event of statuses) {
  if (event.phoneNumberId !== managedPhoneId) continue;
  const { data, error } = await inboxDb.rpc('platform_wa_record_status', { p_meta_id: event.metaMessageId, p_status: event.status,
   p_at: event.timestamp, p_callback: event.callbackData, p_error_code: event.errorCode });
  // Additive rollout: until 1023 is applied, preserve all existing gym behavior.
  if (error && missing(error.code)) return { consumedStatuses, writeFailed };
  if (error) { console.error('Platform WhatsApp status write failed', error.code); writeFailed = true; }
  else if (data === true) consumedStatuses.add(event.metaMessageId);
 }
 const entries = record(payload) && Array.isArray(payload.entry) ? payload.entry : [];
 for (const entry of entries) {
  if (!record(entry) || !Array.isArray(entry.changes)) continue;
  for (const change of entry.changes) {
   if (!record(change) || !record(change.value)) continue;
   const value = change.value;
   if (!record(value.metadata) || value.metadata.phone_number_id !== managedPhoneId || !Array.isArray(value.messages)) continue;
   const contacts = Array.isArray(value.contacts) ? value.contacts : [];
   for (const raw of value.messages) {
    if (!record(raw) || typeof raw.id !== 'string' || typeof raw.from !== 'string') continue;
    const type = typeof raw.type === 'string' ? raw.type : 'unknown';
    const body = type === 'text' && record(raw.text) && typeof raw.text.body === 'string' ? raw.text.body : `[${type} — preview unavailable]`;
    const contact = contacts.find(c => record(c) && c.wa_id === raw.from);
    const profile = record(contact) && record(contact.profile) && typeof contact.profile.name === 'string' ? contact.profile.name : null;
    const { error } = await inboxDb.rpc('platform_wa_ingest', { p_phone: raw.from, p_meta_id: raw.id, p_at: metaTimestampToIso(raw.timestamp),
     p_type: type, p_body: body.slice(0,4096), p_profile: profile?.slice(0,100) ?? null });
    if (error && missing(error.code)) return { consumedStatuses, writeFailed };
    if (error) { console.error('Platform WhatsApp inbound write failed', error.code); writeFailed = true; }
   }
  }
 }
 return { consumedStatuses, writeFailed };
}
