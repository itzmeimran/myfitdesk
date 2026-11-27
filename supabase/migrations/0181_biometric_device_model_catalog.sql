-- 0181: Shared Smart Access model catalog and member-scoped enrollment capabilities.
-- Admin enrollment forms write this catalog through the AdminMyFitdesk RPCs.
create table app.biometric_device_models (
  model_key text primary key check (model_key = btrim(model_key) and char_length(model_key) between 1 and 120),
  brand text not null check (brand = btrim(brand) and char_length(brand) between 1 and 55),
  model_name text not null check (model_name = btrim(model_name) and char_length(model_name) between 1 and 64),
  supports_face boolean not null,
  supports_fingerprint boolean not null,
  supports_card boolean not null,
  created_at timestamptz not null default now(),
  check (supports_face or supports_fingerprint or supports_card)
);
create unique index biometric_device_models_key_ci on app.biometric_device_models(lower(model_key));
create unique index biometric_device_models_brand_name_ci on app.biometric_device_models(lower(brand),lower(model_name));
alter table app.biometric_device_models enable row level security;
alter table app.biometric_device_models force row level security;
revoke all on app.biometric_device_models from public, anon, authenticated, service_role;

-- Keep the existing registered model keys so expiry profiles and scoped K90 checks keep working.
insert into app.biometric_device_models
  (model_key,brand,model_name,supports_face,supports_fingerprint,supports_card)
values ('eSSL K90 Pro','eSSL','K90 Pro',false,true,true),
       ('eSSL X990','eSSL','X990',false,true,true),
       ('eSSL AIFace Orcus','eSSL','AIFace Orcus',true,true,true);

create function public.list_member_device_enrollment_options(p_member_id uuid)
returns table (
  id uuid, label text, branch_name text, same_branch boolean, online boolean,
  supports_face boolean, supports_fingerprint boolean, supports_card boolean, remote_card_enrollment boolean
)
language sql stable security definer set search_path=pg_catalog as $$
  select offered.id,offered.label,offered.branch_name,offered.same_branch,offered.online,
         model.supports_face,model.supports_fingerprint,model.supports_card,
         coalesce(device.push_dialect='acc',false)
  from public.list_member_devices(p_member_id) with ordinality as offered(id,label,branch_name,same_branch,online,ordinal)
  join public.biometric_devices device on device.id=offered.id
  left join app.biometric_device_models model on lower(model.model_key)=lower(device.device_model)
  order by offered.ordinal;
$$;
revoke all on function public.list_member_device_enrollment_options(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_member_device_enrollment_options(uuid) to authenticated;
