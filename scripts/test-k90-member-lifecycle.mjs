import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Install the real K90 migrations in disposable PostgreSQL. The fixtures model
// the regular device queue and roster, without contacting a database or terminal.
const db = new PGlite();
const migrations = new URL("../supabase/migrations/", import.meta.url);
async function install(serial) {
  const file = (await readdir(migrations)).find(name => name.startsWith(serial + "_"));
  await db.exec((await readFile(new URL(file, migrations), "utf8")).replaceAll("\r\n", "\n"));
}
const run = sql => db.exec(sql);
async function value(sql) { return Object.values((await db.query(sql)).rows[0])[0]; }
const device = "'00000000-0000-0000-0000-000000000001'";
const member = "'00000000-0000-0000-0000-000000000002'";
const enrollment = "'00000000-0000-0000-0000-000000000003'";
const scope = "'00000000-0000-0000-0000-000000000004'";
const today = "(now() at time zone 'Asia/Kolkata')::date";
const poll = () => run(`select app.k90_reconcile_lifecycle(${device},clock_timestamp())`);
const targetState = () => value("select state from app.k90_lifecycle_targets");
const jobs = phase => value(`select count(*)::int from app.k90_fingerprint_jobs where phase='${phase}' and status='queued'`);
try {
  await run(`
    create schema app; create schema auth; create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key);
    create table public.members(id uuid primary key, organization_id uuid,branch_id uuid,status text,deleted_at timestamptz);
    create table public.member_subscriptions(member_id uuid,organization_id uuid,group_id uuid,start_date date,end_date date,status text,deleted_at timestamptz);
    create table public.biometric_devices(id uuid primary key,organization_id uuid,integration_id uuid,branch_id uuid,serial text,
      device_model text,push_dialect text,firmware text,status text,writes_quarantined_at timestamptz,validity_command_profile text,users_synced_at timestamptz);
    create table public.biometric_device_enrollments(id uuid primary key,device_id uuid,organization_id uuid,integration_id uuid,
      device_serial text,member_id uuid,enrollment_id text,enabled boolean,is_present boolean,fingerprint_status text,fingerprint_enrolled_at timestamptz,
      face_status text,card_status text,created_at timestamptz,disabled_reason text);
    create table public.biometric_device_commands(id uuid primary key,device_enrollment_id uuid,organization_id uuid,integration_id uuid,
      member_id uuid,enrollment_id text,device_serial text,kind text,status text,command_text text,sent_at timestamptz,completed_at timestamptz,
      created_at timestamptz,expires_at timestamptz,result_detail text);
    create table public.biometric_device_users(integration_id uuid,device_serial text,enrollment_id text);
    create table app.biometric_inventory_reads(device_id uuid primary key,command_id uuid,status text,completed_at timestamptz,expected_count int,error_code text);
    create table app.biometric_inventory_read_ids(command_id uuid,enrollment_id text);
    create table app.biometric_removal_checks(command_id uuid,device_id uuid,target_pin text,status text,checked_at timestamptz,observed_read_id uuid);
    create function app.smart_access_active(uuid) returns boolean language sql as 'select true';
    create function app.is_owner(uuid) returns boolean language sql as 'select true';
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create schema extensions;
    create function extensions.digest(text,text) returns bytea language sql as 'select sha256(convert_to($1,''UTF8''))';
    create function app.ensure_biometric_inventory_read(uuid) returns void language sql as 'select';
    set check_function_bodies=off;
  `);
  for (const serial of ["0178","0179","0180","0183","0184","0185","0186","0187","0188","0197","0198",
    "0201","0202","0203","0204","0205","0206","0207"]) await install(serial);
  await run(`
    create or replace function app.wake_biometric_device(p_serial text) returns bigint language sql as 'select null::bigint';
    insert into public.biometric_devices values (${device},${scope},${scope},${scope},'TEST','eSSL K90 Pro','tna','original','active');
    insert into app.k90_fingerprint_relays(device_id,source_ip,token_hash) values (${device},'127.0.0.1',decode(repeat('00',32),'hex'));
    insert into app.k90_model_freeze_devices(device_id) values (${device});
    insert into public.members values (${member},${scope},${scope},'active');
    insert into public.member_subscriptions values (${member},${scope},${scope},${today}-30,${today}+12,'frozen');
    insert into public.biometric_device_enrollments values (${enrollment},${device},${scope},${scope},'TEST',${member},'MEM1',false,false,'none',null,'none','none',now(),'missing');
    insert into app.biometric_k90_pro_backups(device_enrollment_id,source_firmware,encryption_key_id,fingerprint_ciphertext)
      values (${enrollment},'original',${scope},decode(repeat('00',48),'hex'));
    update public.biometric_devices set firmware='updated';
    insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,status,sent_at,fingerprint_enrolled_at)
      values (${device},${enrollment},'remove_user','done',now()-interval '30 seconds',now());
    insert into app.k90_lifecycle_targets(device_id,member_id,enrollment_id,expiry_enabled,state,reason,removal_job_id,verify_after,expected_ids)
      select ${device},${member},${enrollment},true,'verifying_removal','freeze',id,now()-interval '20 seconds','{}' from app.k90_fingerprint_jobs;
    insert into app.biometric_inventory_reads values (${device},${scope},'complete',clock_timestamp(),0);
    create function app.member_door_window_at(uuid,date) returns table(start_date date,end_date date) language sql as
      'select s.start_date,s.end_date from public.member_subscriptions s where s.member_id=$1 and s.status=''active''';
  `);
  await run("begin; update public.member_subscriptions set status='active'");
  await poll();
  assert.equal(await targetState(),"review");
  assert.equal(await value("select review_reason from app.k90_lifecycle_targets"),"restore_identity_changed");
  await run("rollback");
  await run("set check_function_bodies=on");
  await install("0208");
  await run(`alter table public.member_subscriptions add column id uuid default gen_random_uuid();
    create function public.sell_membership_write(uuid,uuid,uuid,uuid,text,date,date,bigint,bigint,text,text,uuid,uuid,uuid[])
      returns uuid language sql as 'select $2';`);
  const overlappingRenewal = `select public.renew_overlapping_membership(${scope},${member},${scope},null,
    'Plan',${today},${today}+30,0,0,'INR',null,null,${scope},array(select id from public.member_subscriptions))`;
  await assert.rejects(db.query(overlappingRenewal), { code: "55000" });
  await run("begin; update public.member_subscriptions set status='active'");
  assert.equal(await value(overlappingRenewal),member.slice(1,-1));
  await poll();
  await poll();
  assert.equal(await targetState(),"restoring");
  assert.equal(await jobs("restore_user"),1);
  await run("savepoint before_network_restore");
  await install("0210");
  await install("0211");
  await run(`create table public.notifications (organization_id uuid, branch_id uuid, type text, title text,
    description text, entity_type text, entity_id uuid, created_by uuid, created_at timestamptz default now());
    create function app.enqueue_mobile_push() returns trigger language plpgsql as 'begin return new; end';`);
  await install("0213");
  await run(`create or replace function auth.uid() returns uuid language sql as 'select ${member.replaceAll("'","''")}::uuid';
    update app.k90_fingerprint_relays set enabled_at=now(),token_hash=extensions.digest(repeat('0',64),'sha256');
    update public.biometric_devices set users_synced_at=clock_timestamp();
    alter table public.members add column first_name text, add column last_name text;
    create function app.biometric_name_for_device(text,text) returns text language sql as 'select null::text';
    create function app.biometric_command_text_for(text,text,text,text) returns text language sql as
      'select ''DATA UPDATE USERINFO PIN='' || $3';
    create schema vault;
    create table vault.decrypted_secrets(id uuid,name text,decrypted_secret text);
    insert into vault.decrypted_secrets values(${scope},'mfd_k90_fp_v1_' || ${enrollment},repeat('ab',32));
    update app.k90_fingerprint_jobs set created_at=now()-interval '1 hour' where status='queued';`);
  const restorePoll = "select public.k90_fingerprint_relay(repeat('0',64),'TEST','203.0.113.21','claim')";
  assert.equal(await value(restorePoll),null);
  assert.equal(await jobs("restore_user"),1);
  const restoreChallenge = await value(`select challenge from public.pending_k90_network_changes(${scope})`);
  const defer = `select public.defer_k90_network_change(${scope},${device},'${restoreChallenge}')`;
  const notices = `from public.k90_network_notices(${scope})`;
  assert.equal(await value(`select deferred ${notices}`), false);
  assert.equal(await value(defer), true);
  assert.equal(await value(defer), true);
  assert.equal(await value(`select deferred ${notices}`), true);
  assert.equal(await value("select count(*)::int from public.notifications where type='k90_network_deferred'"), 1);
  assert.equal(await value(`select public.confirm_k90_network_change(${scope},${device},'${restoreChallenge}',gen_random_uuid())`), false);
  assert.equal(await value("select count(*)::int from public.notifications where type='k90_network_confirmed'"), 0);
  const restoreProof = await value(`select public.k90_fingerprint_relay(repeat('0',64),'TEST','203.0.113.21','network_proof','${restoreChallenge}')->>'proof'`);
  assert.equal(await value(`select public.confirm_k90_network_change(${scope},${device},'${restoreChallenge}','${restoreProof}')`),true);
  assert.equal(await value(`select count(*)::int ${notices}`), 0);
  assert.equal(await value(defer), false);
  assert.equal(await value(`select count(*)::int from public.notifications where type='k90_network_confirmed'
    and organization_id=${scope} and branch_id=${scope} and created_by=${member} and entity_id=${device}`), 1);
  const userCommand = await value(restorePoll);
  assert.equal(userCommand?.command,"DATA UPDATE USERINFO PIN=MEM1");
  await run(`select public.k90_fingerprint_relay(repeat('0',64),'TEST','203.0.113.21','result',null,${userCommand.id},0)`);
  assert.equal(await value("select public.k90_fingerprint_relay(repeat('0',64),'TEST','198.51.100.9','claim')"),null);
  const template = await value("select public.k90_fingerprint_relay(repeat('0',64),'TEST','127.0.0.1','claim')");
  assert.equal(template?.phase,"restore_fingerprint");
  assert.ok(template.ciphertext);
  assert.equal(await value(`select count(*)::int from public.pending_k90_network_changes(${scope})`),0);
  await run("rollback to before_network_restore");
  console.log("PASS restore continues on a previously approved network without another prompt; an unknown peer receives no template");
  await run(`update app.k90_fingerprint_relays set token_hash=extensions.digest(repeat('0',64),'sha256');
    update app.k90_fingerprint_jobs set created_at=now()-interval '1 hour' where phase='restore_user';
    update public.members set status='inactive';
    select public.k90_fingerprint_relay(repeat('0',64),'TEST','127.0.0.1','claim');`);
  assert.equal(await jobs("restore_user"),0);
  assert.equal(await value("select count(*)::int from app.k90_fingerprint_jobs where phase='restore_user' and sent_at is not null"),0);
  await run("rollback");
  console.log("PASS unfreeze during removal verification reproduces on 0207 and queues one restore on 0208");

  await install("0212");
  await run(`begin;
    delete from app.k90_lifecycle_targets;
    delete from app.k90_fingerprint_jobs;
    delete from app.biometric_k90_pro_backups;
    update public.member_subscriptions set status='active',end_date=${today};
    update public.biometric_device_enrollments set is_present=true,enabled=true,disabled_reason=null,
      fingerprint_status='enrolled',fingerprint_enrolled_at=now();
    update app.biometric_inventory_reads set expected_count=1;
    insert into app.biometric_inventory_read_ids values (${scope},'MEM1');
  `);
  const nextMidnight = `((${today} + 1)::timestamp at time zone 'Asia/Kolkata')`;
  assert.equal(await value(`select app.k90_membership_current(${member}, ${nextMidnight} - interval '1 microsecond')`), true);
  assert.equal(await value(`select app.k90_membership_current(${member}, ${nextMidnight})`), false);
  await poll();
  assert.equal(await targetState(),"watching");
  assert.equal(await jobs("remove_user"),0);
  await run(`update public.member_subscriptions set end_date=${today}-1`);
  await poll();
  assert.equal(await targetState(),"waiting_backup");
  assert.equal(await jobs("remove_user"),0);
  await run(`update app.k90_fingerprint_jobs set status='sent' where phase='backup';
    insert into app.biometric_k90_pro_backups(device_enrollment_id,source_firmware,encryption_key_id,fingerprint_ciphertext)
      values (${enrollment},'updated','test',decode(repeat('00',48),'hex'));
    update app.k90_fingerprint_jobs set status='done' where phase='backup';`);
  assert.equal(await jobs("remove_user"),1);
  await run("savepoint before_renewal");
  await run(`insert into public.member_subscriptions values (${member},${scope},${scope},${today},${today}+30,'active')`);
  await poll();
  assert.equal(await jobs("remove_user"),0);
  assert.equal(await jobs("restore_user"),0);
  await run(`rollback to before_renewal;
    update app.k90_fingerprint_jobs set status='done',sent_at=clock_timestamp() where phase='remove_user';`);
  await poll();
  await run(`update public.biometric_device_enrollments set enabled=false,is_present=false,disabled_reason='missing',
      fingerprint_status='none',fingerprint_enrolled_at=null;
    delete from app.biometric_inventory_read_ids;
    update app.biometric_inventory_reads set status='complete',expected_count=0,completed_at=clock_timestamp();`);
  await poll();
  assert.equal(await targetState(),"removed");
  assert.equal(await jobs("restore_user"),0);
  await run(`insert into public.member_subscriptions values (${member},${scope},${scope},${today},${today}+30,'active')`);
  await poll();
  assert.equal(await jobs("restore_user"),1);
  assert.equal(await value("select count(*)::int from app.biometric_k90_pro_backups"),1);
  await run("rollback");
  console.log("PASS expired first enrollment requires backup commit before deletion, and covered renewal cancels an unsent delete");

  await run(`begin;
    delete from app.k90_lifecycle_targets;
    update public.biometric_device_enrollments set disabled_reason='removed';
    insert into public.biometric_device_commands(id,device_enrollment_id,organization_id,integration_id,member_id,enrollment_id,device_serial,kind,status)
      values (${scope},${enrollment},${scope},${scope},${member},'MEM1','TEST','delete_user','succeeded');
    insert into app.biometric_removal_checks values (${scope},${device},'MEM1','verified',now()-interval '10 seconds',${scope});
    insert into app.k90_archive_restore_requests values (${enrollment},${scope});
    select app.k90_process_archive_restores(${device});`);
  assert.equal(await jobs("restore_user"),0);
  await run(`update public.member_subscriptions set status='active';
    select app.k90_process_archive_restores(${device}); select app.k90_process_archive_restores(${device});`);
  assert.equal(await jobs("restore_user"),1);
  await run("rollback");
  console.log("PASS verified archive removal waits for eligibility and reuses the restore queue once");

  await run(`begin;
    create trigger biometric_member_archive_sync after update of deleted_at on public.members
      for each row execute function app.biometric_member_archive_sync();
    delete from app.k90_lifecycle_targets;
    delete from app.k90_fingerprint_jobs;
    update public.member_subscriptions set status='active';
    update public.biometric_device_enrollments set enabled=true,is_present=true,disabled_reason=null,
      fingerprint_status='enrolled',fingerprint_enrolled_at=(select captured_at from app.biometric_k90_pro_backups);
    update app.biometric_inventory_reads set expected_count=1;
    insert into app.biometric_inventory_read_ids values (${scope},'MEM1');
    update public.members set deleted_at=clock_timestamp(),status='left';`);
  assert.equal(await jobs("remove_user"),1);
  assert.equal(await value("select reason from app.k90_lifecycle_targets"),"archive");
  await run(`update public.member_subscriptions set end_date=${today}-1;
    update public.members set deleted_at=null,status='active';`);
  await poll();
  assert.equal(await jobs("remove_user"),1);
  assert.equal(await jobs("restore_user"),0);
  await run("rollback");
  console.log("PASS ineligible unarchive preserves the required deletion; overlapping renewal preserves a freeze");

  // Install the actual poll-time fallback from 0138, which runs independently
  // of the member trigger, and reproduce a freeze/unfreeze before first backup.
  const legacy = (await readFile(new URL("0138_guarded_biometric_removal.sql", migrations), "utf8")).replaceAll("\r\n", "\n");
  const archiveCleanup = legacy.match(/create or replace function app\.queue_archived_device_removals\([\s\S]*?end \$\$;/i);
  assert.ok(archiveCleanup);
  await run(archiveCleanup[0]);
  await run(`alter table public.biometric_device_commands add column requested_by uuid;
    alter table public.biometric_device_commands alter column id set default gen_random_uuid();
    create function app.biometric_command_text_for(text,text,text) returns text language sql as 'select $2';
    delete from app.k90_lifecycle_targets;
    delete from app.k90_fingerprint_jobs;
    delete from app.biometric_k90_pro_backups;
    update public.biometric_device_enrollments set enabled=true,is_present=true,disabled_reason=null,
      fingerprint_status='enrolled',fingerprint_enrolled_at=clock_timestamp();
    create trigger biometric_member_archive_sync after update of deleted_at on public.members
      for each row execute function app.biometric_member_archive_sync();
    update public.member_subscriptions set status='active';
    update public.member_subscriptions set status='frozen';
    update public.member_subscriptions set status='active';
    update public.members set deleted_at=clock_timestamp(),status='left';`);
  assert.equal(await targetState(),"waiting_backup");
  const legacyPoll = () => run(`select app.queue_archived_device_removals(${device})`);
  const archiveDeletes = () => value("select count(*)::int from public.biometric_device_commands where kind='delete_user'");
  await run("begin");
  await legacyPoll();
  assert.equal(await archiveDeletes(),1);
  await run("rollback");
  await install("0209");
  await legacyPoll();
  assert.equal(await archiveDeletes(),0);
  assert.equal(await jobs("remove_user"),0);
  assert.equal(await jobs("backup"),1);
  await install("0210");
  await install("0211");
  await run(`begin;
    create or replace function auth.uid() returns uuid language sql as 'select ${member.replaceAll("'","''")}::uuid';
    create or replace function app.is_owner(uuid) returns boolean language sql as 'select $1=${scope.replaceAll("'","''")}::uuid';
    update app.k90_fingerprint_relays set enabled_at=now(),token_hash=extensions.digest(repeat('0',64),'sha256');
    update app.k90_fingerprint_jobs set created_at=now()-interval '1 hour' where status='queued';`);
  const newIp = "203.0.113.28";
  const rpc = (ip,operation="claim",pin=null,token="0") => db.query(
    "select public.k90_fingerprint_relay(repeat($1,64),'TEST',$2,$3,$4) as result",[token,ip,operation,pin]
  ).then(result => result.rows[0].result);
  const changes = () => db.query(`select * from public.pending_k90_network_changes(${scope})`).then(result => result.rows);
  const confirm = (challenge,proof,org=scope) => db.query(
    `select public.confirm_k90_network_change(${org},${device},$1,$2) as ok`,[challenge,proof]
  ).then(result => result.rows[0].ok);
  assert.equal(await rpc(newIp,"claim",null,"1"),null);
  assert.deepEqual(await changes(),[]);
  assert.equal(await rpc(newIp),null);
  const [{challenge}] = await changes();
  assert.equal(await rpc(newIp,"prepare_upload","MEM1"),null);
  assert.equal(await rpc(newIp),null);
  assert.equal((await changes())[0].challenge,challenge);
  assert.equal(await rpc("198.51.100.4","network_proof",challenge),null);
  assert.equal(await jobs("backup"),1);
  const {proof} = await rpc(newIp,"network_proof",challenge);
  assert.equal(await confirm(challenge,proof,member),false);
  await run("update app.k90_pending_networks set last_poll=now()-interval '6 minutes'");
  assert.equal(await confirm(challenge,proof),false);
  await rpc(newIp);
  const [renewed] = await changes();
  assert.notEqual(renewed.challenge,challenge);
  assert.equal(await confirm(challenge,proof),false);
  const fresh = await rpc(newIp,"network_proof",renewed.challenge);
  assert.equal(await confirm(renewed.challenge,fresh.proof),true);
  assert.equal(await confirm(renewed.challenge,fresh.proof),false);
  assert.deepEqual(await changes(),[]);
  const saved = () => db.query("select host(peer) as ip from app.biometric_backup_approved_networks order by peer")
    .then(result => result.rows.map(row => row.ip));
  assert.deepEqual(await saved(),["127.0.0.1",newIp]);
  await run("update app.k90_fingerprint_relays set confirmed_at=now()-interval '2 hours'");
  assert.equal(await rpc("198.51.100.4"),null);
  const [unknown] = await changes();
  assert.ok(unknown.challenge);
  assert.deepEqual(await saved(),["127.0.0.1",newIp]);
  const resumed = await rpc("127.0.0.1");
  assert.equal(resumed?.command,"DATA QUERY FINGERTMP PIN=MEM1");
  assert.deepEqual(await changes(),[]);
  assert.equal(await rpc(newIp),null); // The same job is already in flight.
  assert.deepEqual(await changes(),[]);
  assert.equal(await value("select count(*)::int from app.k90_fingerprint_jobs where phase='backup' and status='sent'"),1);
  assert.equal(await value("select has_table_privilege('authenticated','app.biometric_backup_approved_networks','insert')"),false);
  await run(`insert into public.biometric_devices(id,organization_id,integration_id,branch_id,serial,device_model,push_dialect,firmware,status)
    values (${member},${scope},${scope},${scope},'SECOND','eSSL K90 Pro','tna','Ver 6.60 Apr 13 2022','active');
    insert into app.k90_fingerprint_relays(device_id,source_ip,token_hash,enabled_at)
    values (${member},'192.0.2.22',extensions.digest(repeat('1',64),'sha256'),now());`);
  assert.equal(await value(`select public.k90_fingerprint_relay(repeat('1',64),'SECOND','${newIp}','claim')`),null);
  assert.deepEqual((await changes()).map(row => row.serial),["SECOND"]);
  assert.equal(await value(`select app.biometric_backup_network_approved(${member},${scope},'SECOND','192.0.2.22')`),true);
  await run(`update public.biometric_devices set organization_id=${member} where id=${device}`);
  assert.equal(await value(`select count(*)::int from app.biometric_backup_approved_networks where device_id=${device}`),0);
  assert.equal(await rpc(newIp),null);
  assert.equal(await value(`select count(*)::int from app.k90_pending_networks where device_id=${device} and organization_id=${member}`),1);
  await run(`delete from app.k90_fingerprint_relays where device_id=${member}`);
  assert.equal(await value("select count(*)::int from app.biometric_backup_approved_networks"),0);
  await run("rollback");
  console.log("PASS hour-old backup resumes on return, new IPs require approval, and history is isolated by gym and registration");
  // Exercise the real relay RPC on both supported RFID enrollment shapes.
  await run("alter table public.biometric_device_enrollments add column card_enrolled_at timestamptz");
  await install("0214");
  await install("0215");
  await run("update public.biometric_device_enrollments set card_status='enrolled',card_enrolled_at=now()");
  await install("0216");
  const cardStatus = () => value("select card_status from public.biometric_device_enrollments");
  assert.equal(await cardStatus(),"unverified","historical acknowledgment without readback");
  for (const withFinger of [true,false]) {
    await run(`begin;
      delete from app.k90_fingerprint_jobs;
      delete from app.k90_lifecycle_targets;
      delete from app.biometric_k90_pro_backups;
      update public.members set status='active',deleted_at=null;
      update public.member_subscriptions set status='active',start_date=${today}-20,end_date=${today}-1;
      update public.biometric_devices set firmware='Ver 6.60 Apr 13 2022',users_synced_at=clock_timestamp();
      update app.k90_fingerprint_relays set enabled_at=now(),token_hash=extensions.digest(repeat('0',64),'sha256');
      create schema vault;
      create table vault.decrypted_secrets(id uuid,name text,decrypted_secret text);
      insert into vault.decrypted_secrets values(${scope},'mfd_k90_fp_v1_'||${enrollment},repeat('ab',32));
      alter table public.members add column first_name text,add column last_name text;
      alter table public.biometric_device_users add column organization_id uuid;
      create function app.biometric_name_for_device(text,text) returns text language sql as 'select null::text';
      create function app.biometric_command_text_for(text,text,text,text) returns text language sql as 'select ''DATA UPDATE USERINFO PIN=''||$3';
      update public.biometric_device_enrollments set card_status='enrolled',card_enrolled_at=now()-interval '1 day',
        fingerprint_status='${withFinger ? "enrolled" : "none"}',fingerprint_enrolled_at=${withFinger ? "now()-interval '2 days'" : "null"};
      update app.biometric_inventory_reads set status='complete',expected_count=1,completed_at=clock_timestamp();
      delete from app.biometric_inventory_read_ids;
      insert into app.biometric_inventory_read_ids values (${scope},'MEM1');`);
    if (withFinger) await run(`insert into app.biometric_k90_pro_backups(device_enrollment_id,source_firmware,encryption_key_id,fingerprint_ciphertext)
      values(${enrollment},'Ver 6.60 Apr 13 2022',${scope},decode(repeat('09',48),'hex'))`);
    const call = async (operation, pin=null, id=null, result=null, cipher=null) =>
      (await db.query("select public.k90_fingerprint_relay(repeat('0',64),'TEST','127.0.0.1',$1,$2,$3,$4,$5) as reply",
        [operation,pin,id,result,cipher])).rows[0].reply;
    const capture = await call("claim");
    assert.equal(capture?.cardAction,"capture");
    assert.equal(await cardStatus(),"unverified","an acknowledgment cannot confirm a new card");
    assert.equal((await call("card_target")).pin,"MEM1");
    const saved = Buffer.alloc(34,1).toString("base64");
    assert.equal(await call("commit_card","OTHER",capture.id,null,saved),null);
    assert.equal(await cardStatus(),"unverified");
    assert.equal((await call("prepare_card","MEM1")).id,capture.id);
    assert.equal((await call("commit_card","MEM1",capture.id,null,saved)).handled,true);
    assert.equal(await cardStatus(),"enrolled","exact member and attempt read back");
    await run("savepoint confirmed_card");
    await run("update public.biometric_device_enrollments set card_status='enrolled',card_enrolled_at=clock_timestamp()");
    assert.equal(await cardStatus(),"unverified","an older backup cannot confirm re-enrollment");
    await run("rollback to confirmed_card");
    await run(`insert into app.k90_fingerprint_jobs(device_id,enrollment_id,phase,status,card_step,card_enrollment_version,
      fingerprint_enrolled_at,sent_at) select device_id,id,'backup','sent','capture',card_enrolled_at,
      coalesce(fingerprint_enrolled_at,card_enrolled_at),clock_timestamp() from public.biometric_device_enrollments;
      update app.k90_fingerprint_jobs set status='failed',error_code='device_-4105' where status='sent';`);
    assert.equal(await cardStatus(),"unverified","a later blank card invalidates the displayed confirmation");
    await run("update public.biometric_device_enrollments set card_status='enrolled'");
    assert.equal(await cardStatus(),"unverified","a cached backup cannot override a blank readback");
    await run("rollback to confirmed_card");
    assert.equal(await jobs("remove_user"),0);
    await run(`insert into app.k90_card_acceptance(device_id,firmware,trial_enrollment) select id,firmware,${enrollment} from public.biometric_devices`);
    const removal = await call("claim");
    assert.equal(removal?.command,"DATA DELETE USERINFO PIN=MEM1");
    await call("result",null,removal.id,0);
    await poll();
    await run(`update public.biometric_device_enrollments set enabled=false,is_present=false,disabled_reason='missing',
      card_status='none',card_enrolled_at=null,fingerprint_status='none',fingerprint_enrolled_at=null;
      delete from app.biometric_inventory_read_ids;
      update app.biometric_inventory_reads set status='complete',expected_count=0,completed_at=clock_timestamp();`);
    await poll();
    assert.equal(await targetState(),"removed");
    await run(`update public.member_subscriptions set end_date=${today}+1`);
    const restore = await call("claim");
    assert.equal(restore?.cardAction,"restore");
    assert.equal(restore.ciphertext,saved);
    await call("result",null,restore.id,0);
    if (withFinger) {
      const finger = await call("claim");
      assert.equal(finger?.phase,"restore_fingerprint");
      await call("result",null,finger.id,0);
    }
    const verify = await call("claim");
    assert.equal(verify?.cardAction,"verify");
    assert.equal(verify.readRoster,true);
    assert.equal(await call("commit_card","MEM1",verify.id,null,Buffer.alloc(34,2).toString("base64")),null);
    assert.equal(await value("select is_present from public.biometric_device_enrollments"),false);
    await call("commit_card","MEM1",verify.id,null,saved);
    if (withFinger) {
      assert.equal(await value("select is_present from public.biometric_device_enrollments"),false);
      const fp = await call("claim");
      assert.match(fp.command,/QUERY FINGERTMP/);
      const expected = await call("prepare_upload","MEM1");
      await call("commit_upload","MEM1",fp.id,null,expected.ciphertext);
    }
    await poll();
    assert.equal(await targetState(),"watching");
    assert.equal(await value("select card_status from public.biometric_device_enrollments"),"enrolled");
    assert.equal(await value("select fingerprint_status from public.biometric_device_enrollments"),withFinger ? "enrolled" : "none");
    await run("rollback");
  }
  console.log("PASS authorized card capture, pilot gating, expiry, renewal and readback for RFID-only and RFID plus fingerprint");
  await run("delete from app.k90_lifecycle_targets");
  await legacyPoll();
  assert.equal(await archiveDeletes(),0);
  await run("update public.biometric_devices set device_model=null");
  await legacyPoll();
  assert.equal(await archiveDeletes(),1);
  console.log("PASS regular archive polling preserves an enrolled K90 fingerprint awaiting backup and still removes an unmanaged identity");
} finally {
  await db.close();
}
