import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/core/db/database.types';
import { metaTimestampToIso, type WhatsAppStatusEvent } from '@/features/whatsapp/server/webhook';
import { serverEnv } from '@/core/config/server';

/** Archive only AFTER the shared RPC classifies the sender as a platform contact. */
async function archiveMedia(db: SupabaseClient, metaId: string, mediaId: string, filename: string) {
 const row = await db.from('platform_wa_messages').select('id,conversation_id,media').eq('meta_message_id',metaId).eq('direction','in').maybeSingle();
 if (row.error || !row.data) throw new Error('Media row unavailable');
 if (row.data.media?.path) return;
 const token = serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN || serverEnv.WHATSAPP_SYSTEM_USER_TOKEN;
 if (!token || !/^\d+$/.test(mediaId)) throw new Error('Media access unavailable');
 const headers = {Authorization:`Bearer ${token}`};
 const version = serverEnv.META_GRAPH_API_VERSION || 'v21.0';
 const metadata = await fetch(`https://graph.facebook.com/${version}/${mediaId}?phone_number_id=${serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID}`,{headers,cache:'no-store',signal:AbortSignal.timeout(15000)});
 if (!metadata.ok) throw new Error('Media metadata unavailable');
 const info = await metadata.json();
 if (Number(info.file_size)>104857600) throw new Error('Media too large');
 const url = new URL(info.url);
 if (url.protocol!=='https:' || !(url.hostname.endsWith('.fbcdn.net') || url.hostname.endsWith('.facebook.com') || url.hostname.endsWith('.fbsbx.com'))) throw new Error('Invalid media URL');
 const response = await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
 if (!response.ok) throw new Error('Media download failed');
 const blob = await response.blob();
 if (blob.size>104857600) throw new Error('Media too large');
 const path = `incoming/${row.data.conversation_id}/${row.data.id}/${filename.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
 const stored = await db.storage.from('platform-wa-media').upload(path,blob,{contentType:info.mime_type || 'application/octet-stream',upsert:true});
 if (stored.error) throw new Error('Media archive failed');
 const saved = await db.from('platform_wa_messages').update({media:{...row.data.media,path,size:blob.size,mime:info.mime_type}}).eq('id',row.data.id);
 if (saved.error) throw new Error('Media archive reference failed');
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const missing = (code: string | undefined) => code === 'PGRST202' || code === '42P01';

/** Called only AFTER the existing raw-body signature verification. The tenant parser
 * and tenant writes remain unchanged; only the configured managed number enters here.
 * Migration 1023 belongs to AdminMyFitdesk, in the shared project. */
export async function consumePlatformInbox(db: SupabaseClient<Database>, payload: unknown, statuses: WhatsAppStatusEvent[], managedPhoneId: string | undefined) {
 const consumedStatuses = new Set<string>();
 const consumedInboundMessageIds = new Set<string>();
 if (!managedPhoneId) return { consumedStatuses, consumedInboundMessageIds, writeFailed: false };
 const inboxDb = db as unknown as SupabaseClient;
 let writeFailed = false;
 for (const event of statuses) {
  if (event.phoneNumberId !== managedPhoneId) continue;
  const { data, error } = await inboxDb.rpc('platform_wa_record_status', { p_meta_id: event.metaMessageId, p_status: event.status,
   p_at: event.timestamp, p_callback: event.callbackData, p_error_code: event.errorCode });
  // Additive rollout: until 1023 is applied, preserve all existing gym behavior.
  if (error && missing(error.code)) return { consumedStatuses, consumedInboundMessageIds, writeFailed };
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
    const media = ['image','video','audio','document','sticker'].includes(type) && record(raw[type]) ? raw[type] as Record<string,unknown> : null;
    const attachment = media && typeof media.id==='string' ? {kind:type,id:media.id,filename:typeof media.filename==='string'?media.filename.slice(0,180):`${type}-${raw.id.replace(/[^a-z0-9]/gi,'').slice(-24)}`,mime:typeof media.mime_type==='string'?media.mime_type:'application/octet-stream',size:0} : null;
    const body = type === 'text' && record(raw.text) && typeof raw.text.body === 'string' ? raw.text.body : media && typeof media.caption==='string' ? media.caption : `[${type}]`;
    const contact = contacts.find(c => record(c) && c.wa_id === raw.from);
    const profile = record(contact) && record(contact.profile) && typeof contact.profile.name === 'string' ? contact.profile.name : null;
    const { data, error } = await inboxDb.rpc(attachment ? 'platform_wa_ingest_media' : 'platform_wa_ingest', { p_phone: raw.from, p_meta_id: raw.id, p_at: metaTimestampToIso(raw.timestamp),
     p_type: type, p_body: body.slice(0,4096), p_profile: profile?.slice(0,100) ?? null,...(attachment?{p_media:attachment}:{}) });
    if (error && missing(error.code)) return { consumedStatuses, consumedInboundMessageIds, writeFailed: attachment ? true : writeFailed };
    if (error) { console.error('Platform WhatsApp inbound write failed', error.code); writeFailed = true; }
    if (!error && data?.classification==='platform') {
     consumedInboundMessageIds.add(raw.id);
     const context=await inboxDb.rpc('platform_wa_set_reply_context',{p_meta_id:raw.id,p_reply_meta_id:record(raw.context) && typeof raw.context.id==='string'?raw.context.id:null});
     if(context.error){console.error('Platform WhatsApp reply context write failed',context.error.code);writeFailed=true;}
    }
    if (!error && attachment && data?.classification==='platform') {
     try {await archiveMedia(inboxDb,raw.id,attachment.id,attachment.filename);} catch {console.error('Platform WhatsApp media archive failed');writeFailed=true;}
    }
   }
  }
 }
 return { consumedStatuses, consumedInboundMessageIds, writeFailed };
}
