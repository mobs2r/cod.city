-- cod.city disc ownership, recipe codcity-disc-id/v1.
-- Do not apply from this repository. Review it, then run it on Omerta's Supabase
-- after 20261018023000_codcity_match_progression.sql (PR #22). cod.city never runs it.
--
-- codcity_links.account_id is players.steam_id, an Omerta account. The handler
-- passes link_id only. codcity_bind_disc, codcity_unlink_disc, and
-- codcity_disc_status resolve account_id themselves, because omerta_app cannot
-- read codcity_links under RLS.
-- They then call core.resolve_account('omerta', account_id). Product 'codcity'
-- would mint a fresh unbanned id. Do not copy illicit_id onto these rows.
-- link_id is the session uuid. It is not the ownership key.
--
-- Account deletion must not be blocked. Bindings reference codcity_links with
-- ON DELETE CASCADE. codcity_disc_events has no foreign key, so the history
-- survives deletion. events.account_id is nullable for a malformed attempt that
-- has no account. Rows older than 12 months are removed by
-- codcity_purge_disc_events(), scheduled as omerta_app (monthly is enough):
--   select codcity_purge_disc_events();
--
-- Writes go through codcity_bind_disc and codcity_unlink_disc (security definer,
-- search_path public, pg_temp). Status is codcity_disc_status(link_id), same
-- definer. omerta_app has EXECUTE on bind, unlink, status, and the purge, plus
-- SELECT. It has no direct DML, and no EXECUTE on codcity_links_release_discs:
-- that trigger runs as postgres. codcity_app has no privileges on these tables.
-- anon, authenticated, and service_role have nothing.
--
-- HOLD for Alyx: codcity_disc_bindings_live_fingerprint is the only global
-- uniqueness rule. Drop that index alone to let many accounts bind one build
-- fingerprint. Uniqueness on (account_id, disc_code) stays. After the drop, count
-- live rows for the fingerprint and pass that count to core.record_signal (soft,
-- no new grant). This file does not drop the index and does not call record_signal.

begin;
set local search_path = public, pg_temp;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
declare
  links_schema text;
begin
  if current_schema() is distinct from 'public' then
    raise exception 'preflight: search_path did not resolve to public';
  end if;
  if to_regprocedure('gen_random_uuid()') is null then
    raise exception 'preflight: gen_random_uuid() is unavailable';
  end if;
  if to_regprocedure('core.resolve_account(text, text)') is null then
    raise exception 'preflight: core.resolve_account(text, text) is missing';
  end if;
  if to_regprocedure('core.is_globally_banned(uuid)') is null then
    raise exception 'preflight: core.is_globally_banned(uuid) is missing';
  end if;
  if to_regprocedure('core.effective_trust(uuid)') is null then
    raise exception 'preflight: core.effective_trust(uuid) is missing';
  end if;
  if to_regprocedure('core.audit(text, uuid, text, uuid, jsonb)') is null then
    raise exception 'preflight: core.audit(text, uuid, text, uuid, jsonb) is missing';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'omerta_app') then
    raise exception 'preflight: role omerta_app is missing';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'codcity_app') then
    raise exception 'preflight: role codcity_app is missing';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'preflight: role service_role is missing';
  end if;
  select n.nspname into links_schema
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relname = 'codcity_links' and c.relkind = 'r' and n.nspname = 'public';
  if links_schema is null then
    raise exception 'preflight: public.codcity_links is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'codcity_links' and column_name = 'account_id' and data_type = 'text'
  ) then
    raise exception 'preflight: codcity_links.account_id text is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'codcity_links' and column_name = 'link_id' and data_type = 'uuid'
  ) then
    raise exception 'preflight: codcity_links.link_id uuid is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'codcity_links' and column_name = 'unlinked_at' and data_type = 'timestamp with time zone'
  ) then
    raise exception 'preflight: codcity_links.unlinked_at timestamptz is missing';
  end if;
  if not exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'codcity_links' and i.indisunique and i.indnkeyatts = 1
      and (select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum = i.indkey[0]) = 'account_id'
  ) then
    raise exception 'preflight: codcity_links.account_id must have its own unique index';
  end if;
end
$preflight$;

create table if not exists codcity_disc_bindings (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  link_id uuid not null,
  disc_code text not null,
  title_id text not null,
  internal_id text not null,
  recipe text not null,
  container text not null,
  bound_at timestamptz not null default now(),
  unlinked_at timestamptz,
  cooldown_until timestamptz
);

create table if not exists codcity_disc_events (
  id uuid primary key default gen_random_uuid(),
  account_id text,
  link_id uuid,
  internal_id text,
  disc_code text,
  action text not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create table if not exists codcity_disc_requests (
  account_id text not null,
  idempotency_key text not null,
  action text not null,
  request_hash text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (account_id, idempotency_key, action)
);

alter table codcity_disc_events alter column account_id drop not null;
alter table codcity_disc_events alter column link_id drop not null;
alter table codcity_disc_requests add column if not exists request_hash text;

-- A previous draft of this file keyed idempotency on (account_id, idempotency_key)
-- only. Action has to be part of the key so a bind key can be reused on unlink.
do $requests_pk$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_requests_pkey'
      and conrelid = 'codcity_disc_requests'::regclass
      and cardinality(conkey) is distinct from 3
  ) then
    alter table codcity_disc_requests drop constraint codcity_disc_requests_pkey;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_requests_pkey' and conrelid = 'codcity_disc_requests'::regclass
  ) then
    delete from codcity_disc_requests where request_hash is null;
    alter table codcity_disc_requests alter column request_hash set not null;
    alter table codcity_disc_requests add constraint codcity_disc_requests_pkey
      primary key (account_id, idempotency_key, action);
  end if;
end
$requests_pk$;

comment on table codcity_disc_bindings is
  'Wii disc fingerprints owned by codcity_links.account_id (players.steam_id). Resolve with core.resolve_account(''omerta'', account_id). Global one-owner-per-fingerprint is only the index codcity_disc_bindings_live_fingerprint. Account delete cascades these rows. Unlink sets unlinked_at and does not modify progression.';
comment on table codcity_disc_events is
  'Link, unlink, and rejection codes. Not an analytics stream. No foreign key, so history survives account deletion. account_id is null for a malformed attempt with no account. Rows older than 12 months are removed by codcity_purge_disc_events().';
comment on table codcity_disc_requests is
  'Idempotency-Key replies, one row per account, key, and action. request_hash is md5 of the disc fields. 5xx, rate-limit, and cooldown are not stored. Purged after 24 hours. No grants to app roles.';
comment on column codcity_disc_events.account_id is
  'codcity_links.account_id when the attempt had one. Null for a malformed attempt that did not. Left in place when the account is deleted; the 12 month purge removes it.';
comment on column codcity_disc_bindings.account_id is
  'codcity_links.account_id, which is players.steam_id. Not illicit_id.';
comment on column codcity_disc_bindings.link_id is
  'codcity_links.link_id from the cod.city session. Correlation only.';
comment on column codcity_disc_bindings.cooldown_until is
  'After unlink, this account_id cannot bind this internal_id again until this time. Other accounts are not blocked.';

do $constraints$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_account_id_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_account_id_chk
      check (char_length(account_id) between 1 and 128) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_disc_code_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_disc_code_chk
      check (disc_code in ('RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52')) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_title_pair_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_title_pair_chk
      check (
        (disc_code = 'RCDE52' and title_id = 'cod3')
        or (disc_code = 'RJAE52' and title_id = 'cod4')
        or (disc_code = 'RVYE52' and title_id = 'waw')
        or (disc_code = 'SC7E52' and title_id = 'black-ops')
        or (disc_code = 'SM8E52' and title_id = 'mw3')
      ) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_internal_id_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_internal_id_chk
      check (internal_id ~ '^[0-9a-f]{64}$') not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_recipe_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_recipe_chk
      check (recipe = 'codcity-disc-id/v1' and container = 'folder') not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_unlink_chk' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_unlink_chk
      check (
        (unlinked_at is null or unlinked_at >= bound_at)
        and (cooldown_until is null or unlinked_at is not null)
      ) not valid;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_account_fkey'
      and conrelid = 'codcity_disc_bindings'::regclass
      and confdeltype is distinct from 'c'
  ) then
    alter table codcity_disc_bindings drop constraint codcity_disc_bindings_account_fkey;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_bindings_account_fkey' and conrelid = 'codcity_disc_bindings'::regclass
  ) then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_account_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_events_action_chk' and conrelid = 'codcity_disc_events'::regclass
  ) then
    alter table codcity_disc_events add constraint codcity_disc_events_action_chk
      check (action in ('link', 'unlink', 'rejected')) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_events_reason_chk' and conrelid = 'codcity_disc_events'::regclass
  ) then
    alter table codcity_disc_events add constraint codcity_disc_events_reason_chk
      check (reason in (
        'bound', 'unlinked', 'banned', 'standing-unavailable', 'cooldown',
        'conflict', 'rate-limit', 'trust-review', 'not-owner', 'malformed'
      )) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_events_account_id_chk' and conrelid = 'codcity_disc_events'::regclass
  ) then
    alter table codcity_disc_events add constraint codcity_disc_events_account_id_chk
      check (char_length(account_id) between 1 and 128) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_events_identity_chk' and conrelid = 'codcity_disc_events'::regclass
  ) then
    alter table codcity_disc_events add constraint codcity_disc_events_identity_chk
      check (
        (internal_id is null or internal_id ~ '^[0-9a-f]{64}$')
        and (action = 'rejected' or internal_id is not null)
        and (disc_code is null or disc_code in ('RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52'))
      ) not valid;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'codcity_disc_requests_key_chk' and conrelid = 'codcity_disc_requests'::regclass
  ) then
    alter table codcity_disc_requests drop constraint codcity_disc_requests_key_chk;
  end if;
  alter table codcity_disc_requests add constraint codcity_disc_requests_key_chk
    check (
      idempotency_key ~ '^[A-Za-z0-9_-]{8,128}$'
      and action in ('bind', 'unlink')
      and request_hash ~ '^[0-9a-f]{32}$'
    ) not valid;
end
$constraints$;

alter table codcity_disc_bindings validate constraint codcity_disc_bindings_account_id_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_disc_code_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_title_pair_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_internal_id_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_recipe_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_unlink_chk;
alter table codcity_disc_bindings validate constraint codcity_disc_bindings_account_fkey;
alter table codcity_disc_events validate constraint codcity_disc_events_action_chk;
alter table codcity_disc_events validate constraint codcity_disc_events_reason_chk;
alter table codcity_disc_events validate constraint codcity_disc_events_account_id_chk;
alter table codcity_disc_events validate constraint codcity_disc_events_identity_chk;
alter table codcity_disc_requests validate constraint codcity_disc_requests_key_chk;

-- Partial unique indexes cannot be NOT VALID table constraints.
--
-- SWITCH (do not drop until Alyx decides): codcity_disc_bindings_live_fingerprint
-- is the only global uniqueness rule. While it exists, one live row per
-- internal_id means one account holds a build fingerprint.
-- To allow many accounts to bind the same build fingerprint, drop only this index:
--   drop index if exists codcity_disc_bindings_live_fingerprint;
-- codcity_disc_bindings_live_title stays: one live disc of each title per account.
-- After the drop, codcity_bind_disc should count live rows for that internal_id
-- and pass the count to core.record_signal. Do not add that call while this
-- index still rejects the second account.
create unique index if not exists codcity_disc_bindings_live_fingerprint
  on codcity_disc_bindings (internal_id) where unlinked_at is null;
create unique index if not exists codcity_disc_bindings_live_title
  on codcity_disc_bindings (account_id, disc_code) where unlinked_at is null;
create index if not exists codcity_disc_bindings_seller_cooldown
  on codcity_disc_bindings (account_id, internal_id, cooldown_until);
create index if not exists codcity_disc_events_account_time
  on codcity_disc_events (account_id, created_at);
create index if not exists codcity_disc_events_fingerprint_time
  on codcity_disc_events (internal_id, created_at);
create index if not exists codcity_disc_events_created_at
  on codcity_disc_events (created_at);

comment on index codcity_disc_bindings_live_fingerprint is
  'HOLD for Alyx. Drop only this index to allow many accounts per build fingerprint, then send the live count via core.record_signal. Title uniqueness is a different index.';

alter table codcity_disc_bindings enable row level security;
alter table codcity_disc_bindings force row level security;
alter table codcity_disc_events enable row level security;
alter table codcity_disc_events force row level security;
alter table codcity_disc_requests enable row level security;
alter table codcity_disc_requests force row level security;

drop policy if exists codcity_disc_bindings_app on codcity_disc_bindings;
drop policy if exists codcity_disc_bindings_read on codcity_disc_bindings;
create policy codcity_disc_bindings_read on codcity_disc_bindings
  for select to omerta_app using (true);
drop policy if exists codcity_disc_events_app on codcity_disc_events;
drop policy if exists codcity_disc_events_read on codcity_disc_events;
create policy codcity_disc_events_read on codcity_disc_events
  for select to omerta_app using (true);

revoke all on table codcity_disc_bindings from public, anon, authenticated, service_role, codcity_app;
revoke all on table codcity_disc_events from public, anon, authenticated, service_role, codcity_app;
revoke all on table codcity_disc_requests from public, anon, authenticated, service_role, codcity_app;
grant select on table codcity_disc_bindings to omerta_app;
grant select on table codcity_disc_events to omerta_app;

-- Earlier signatures took account_id from the handler. Drop them so only the
-- link_id forms remain. Those drops do not lock codcity_links.
drop function if exists codcity_disc_remember(text, text, text, jsonb);
drop function if exists codcity_bind_disc(text, uuid, text, text, text, text, text, text);
drop function if exists codcity_unlink_disc(text, uuid, text, text);

-- Stores an Idempotency-Key reply. Skips 5xx, rate-limit, and cooldown so a
-- later retry is not stuck with the temporary failure for 24 hours.
create or replace function codcity_disc_remember(
  p_account_id text,
  p_key text,
  p_action text,
  p_response jsonb,
  p_request_hash text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  if p_account_id is not null and char_length(p_account_id) between 1 and 128
     and p_key is not null and p_key ~ '^[A-Za-z0-9_-]{8,128}$'
     and p_action in ('bind', 'unlink')
     and p_request_hash ~ '^[0-9a-f]{32}$'
     and coalesce((p_response->>'status')::int, 500) < 500
     and coalesce(p_response->>'reason', '') not in ('rate-limit', 'cooldown') then
    insert into codcity_disc_requests (account_id, idempotency_key, action, request_hash, response)
    values (p_account_id, p_key, p_action, p_request_hash, p_response)
    on conflict (account_id, idempotency_key, action) do nothing;
  end if;
  return p_response;
end;
$fn$;

-- Rejects a change once the row is unlinked, and any change to account_id or internal_id.
create or replace function codcity_disc_bindings_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $fn$
begin
  if old.unlinked_at is not null then
    raise exception 'unlinked disc binding cannot be changed';
  end if;
  if new.account_id is distinct from old.account_id
     or new.internal_id is distinct from old.internal_id then
    raise exception 'account_id and internal_id cannot be changed';
  end if;
  return new;
end;
$fn$;

drop trigger if exists codcity_disc_bindings_guard on codcity_disc_bindings;
create trigger codcity_disc_bindings_guard
  before update on codcity_disc_bindings
  for each row
  execute function codcity_disc_bindings_guard();

create or replace function codcity_bind_disc(
  p_link_id uuid,
  p_disc_code text,
  p_title_id text,
  p_internal_id text,
  p_recipe text,
  p_container text,
  p_idempotency_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_account text;
  v_actor uuid;
  v_band text;
  v_attempts integer;
  v_binding_id uuid;
  v_existing_code text;
  v_response jsonb;
  v_stored_hash text;
  v_key text := nullif(p_idempotency_key, '');
  v_hash text;
begin
  if v_key is not null and v_key !~ '^[A-Za-z0-9_-]{8,128}$' then
    return jsonb_build_object('ok', false, 'status', 400, 'reason', 'malformed');
  end if;
  if p_link_id is null then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (null, null, null, null, 'rejected', 'malformed');
    return jsonb_build_object('ok', false, 'status', 400, 'reason', 'malformed');
  end if;

  -- omerta_app cannot select codcity_links under RLS. Resolve here.
  select account_id into v_account
  from codcity_links
  where link_id = p_link_id and unlinked_at is null;
  if not found or v_account is null or char_length(v_account) < 1 or char_length(v_account) > 128 then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (null, p_link_id, null, null, 'rejected', 'not-owner');
    return jsonb_build_object('ok', false, 'status', 403, 'reason', 'not-owner');
  end if;

  perform pg_advisory_xact_lock(hashtext('disc:' || v_account)::bigint);
  v_hash := md5(
    coalesce(p_disc_code, '') || chr(10) || coalesce(p_title_id, '') || chr(10)
    || coalesce(p_internal_id, '') || chr(10) || coalesce(p_recipe, '') || chr(10)
    || coalesce(p_container, '')
  );

  if v_key is not null then
    select response, request_hash into v_response, v_stored_hash
    from codcity_disc_requests
    where account_id = v_account and idempotency_key = v_key and action = 'bind';
    if found then
      if v_stored_hash is distinct from v_hash then
        return jsonb_build_object('ok', false, 'status', 422, 'reason', 'malformed');
      end if;
      return v_response;
    end if;
  end if;

  if p_recipe is distinct from 'codcity-disc-id/v1' or p_container is distinct from 'folder'
     or p_disc_code is null or p_title_id is null
     or p_internal_id is null or p_internal_id !~ '^[0-9a-f]{64}$'
     or (p_disc_code, p_title_id) not in (
       ('RCDE52', 'cod3'), ('RJAE52', 'cod4'), ('RVYE52', 'waw'), ('SC7E52', 'black-ops'), ('SM8E52', 'mw3')
     ) then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (
      v_account, p_link_id,
      case when p_internal_id ~ '^[0-9a-f]{64}$' then p_internal_id else null end,
      case when p_disc_code in ('RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52') then p_disc_code else null end,
      'rejected', 'malformed'
    );
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 400, 'reason', 'malformed'), v_hash);
  end if;

  select disc_code into v_existing_code
  from codcity_disc_bindings
  where account_id = v_account and internal_id = p_internal_id and unlinked_at is null;
  if found then
    if v_existing_code = p_disc_code then
      return codcity_disc_remember(v_account, v_key, 'bind',
        jsonb_build_object('ok', true, 'status', 200, 'bound', true, 'internal_id', p_internal_id, 'idempotent', true), v_hash);
    end if;
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'conflict');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 409, 'reason', 'conflict'), v_hash);
  end if;

  if exists (
    select 1 from codcity_disc_bindings
    where account_id = v_account and internal_id = p_internal_id and cooldown_until > now()
  ) then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'cooldown');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 429, 'reason', 'cooldown'), v_hash);
  end if;

  -- Before any core call, so a retry storm cannot mint illicit ids.
  select count(*)::integer into v_attempts
  from codcity_disc_events
  where account_id = v_account
    and created_at > now() - interval '1 hour'
    and reason in ('bound', 'banned', 'standing-unavailable', 'cooldown', 'conflict', 'rate-limit', 'not-owner', 'malformed');
  if v_attempts >= 8 then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'rate-limit');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 429, 'reason', 'rate-limit'), v_hash);
  end if;

  begin
    v_actor := core.resolve_account('omerta', v_account);
  exception when others then
    v_actor := null;
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'standing-unavailable');
    begin
      perform core.audit('codcity', null, 'disc_rejected', null,
        jsonb_build_object('reason', 'standing-unavailable', 'internal_id', p_internal_id, 'account_id', v_account));
    exception when others then
      null;
    end;
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 503, 'reason', 'standing-unavailable'), v_hash);
  end;

  if v_actor is null then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'standing-unavailable');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 503, 'reason', 'standing-unavailable'), v_hash);
  end if;

  declare
    v_banned boolean;
  begin
    v_banned := core.is_globally_banned(v_actor);
    if v_banned is null then
      insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
      values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'standing-unavailable');
      return codcity_disc_remember(v_account, v_key, 'bind',
        jsonb_build_object('ok', false, 'status', 503, 'reason', 'standing-unavailable'), v_hash);
    end if;
    if v_banned then
      insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
      values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'banned');
      begin
        perform core.audit('codcity', v_actor, 'disc_rejected', null,
          jsonb_build_object('reason', 'banned', 'internal_id', p_internal_id, 'account_id', v_account));
      exception when others then
        null;
      end;
      return codcity_disc_remember(v_account, v_key, 'bind',
        jsonb_build_object('ok', false, 'status', 403, 'reason', 'banned'), v_hash);
    end if;
  exception when others then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'standing-unavailable');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 503, 'reason', 'standing-unavailable'), v_hash);
  end;

  begin
    select t.band into v_band from core.effective_trust(v_actor) as t;
  exception when others then
    v_band := null;
  end;
  if v_band = 'review' and v_attempts >= 4 then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'rate-limit');
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 429, 'reason', 'rate-limit'), v_hash);
  end if;
  if v_band = 'review' then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'link', 'trust-review');
  end if;

  begin
    insert into codcity_disc_bindings (account_id, link_id, disc_code, title_id, internal_id, recipe, container)
    values (v_account, p_link_id, p_disc_code, p_title_id, p_internal_id, p_recipe, p_container)
    returning id into v_binding_id;
  exception when unique_violation then
    -- live_fingerprint (global, the Alyx switch) or live_title (per account).
    -- Dropping codcity_disc_bindings_live_fingerprint removes the global case.
    -- Shared-fingerprint counts then belong in core.record_signal, not here.
    v_binding_id := null;
  end;
  if v_binding_id is null then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, p_disc_code, 'rejected', 'conflict');
    begin
      perform core.audit('codcity', v_actor, 'disc_rejected', null,
        jsonb_build_object('reason', 'conflict', 'internal_id', p_internal_id, 'account_id', v_account));
    exception when others then
      null;
    end;
    return codcity_disc_remember(v_account, v_key, 'bind',
      jsonb_build_object('ok', false, 'status', 409, 'reason', 'conflict'), v_hash);
  end if;

  insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
  values (v_account, p_link_id, p_internal_id, p_disc_code, 'link', 'bound');
  begin
    perform core.audit(
      'codcity',
      v_actor,
      'disc_bind',
      v_binding_id,
      jsonb_build_object('reason', 'bound', 'internal_id', p_internal_id, 'account_id', v_account)
    );
  exception when others then
    null;
  end;
  return codcity_disc_remember(v_account, v_key, 'bind',
    jsonb_build_object('ok', true, 'status', 200, 'bound', true, 'binding_id', v_binding_id, 'internal_id', p_internal_id), v_hash);
end;
$fn$;

create or replace function codcity_unlink_disc(
  p_link_id uuid,
  p_internal_id text,
  p_idempotency_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_account text;
  v_actor uuid;
  v_binding_id uuid;
  v_unlinks integer;
  v_response jsonb;
  v_stored_hash text;
  v_key text := nullif(p_idempotency_key, '');
  v_hash text;
begin
  if v_key is not null and v_key !~ '^[A-Za-z0-9_-]{8,128}$' then
    return jsonb_build_object('ok', false, 'status', 400, 'reason', 'malformed');
  end if;
  if p_link_id is null or p_internal_id is null or p_internal_id !~ '^[0-9a-f]{64}$' then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (null, null, case when p_internal_id ~ '^[0-9a-f]{64}$' then p_internal_id else null end, null, 'rejected', 'malformed');
    return jsonb_build_object('ok', false, 'status', 400, 'reason', 'malformed');
  end if;

  select account_id into v_account
  from codcity_links
  where link_id = p_link_id and unlinked_at is null;
  if not found or v_account is null or char_length(v_account) < 1 or char_length(v_account) > 128 then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (null, p_link_id, p_internal_id, null, 'rejected', 'not-owner');
    return jsonb_build_object('ok', false, 'status', 403, 'reason', 'not-owner');
  end if;

  perform pg_advisory_xact_lock(hashtext('disc:' || v_account)::bigint);
  v_hash := md5(p_internal_id);

  if v_key is not null then
    select response, request_hash into v_response, v_stored_hash
    from codcity_disc_requests
    where account_id = v_account and idempotency_key = v_key and action = 'unlink';
    if found then
      if v_stored_hash is distinct from v_hash then
        return jsonb_build_object('ok', false, 'status', 422, 'reason', 'malformed');
      end if;
      return v_response;
    end if;
  end if;

  select id into v_binding_id
  from codcity_disc_bindings
  where account_id = v_account and internal_id = p_internal_id and unlinked_at is null;
  if not found then
    if exists (
      select 1 from codcity_disc_bindings
      where account_id = v_account and internal_id = p_internal_id and unlinked_at is not null
    ) then
      return codcity_disc_remember(v_account, v_key, 'unlink',
        jsonb_build_object('ok', true, 'status', 200, 'unlinked', true, 'internal_id', p_internal_id, 'idempotent', true), v_hash);
    end if;
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, null, 'rejected', 'not-owner');
    return codcity_disc_remember(v_account, v_key, 'unlink',
      jsonb_build_object('ok', false, 'status', 404, 'reason', 'not-owner'), v_hash);
  end if;

  select count(*)::integer into v_unlinks
  from codcity_disc_events
  where account_id = v_account and reason = 'unlinked' and created_at > now() - interval '24 hours';
  if v_unlinks >= 6 then
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    values (v_account, p_link_id, p_internal_id, null, 'rejected', 'rate-limit');
    return codcity_disc_remember(v_account, v_key, 'unlink',
      jsonb_build_object('ok', false, 'status', 429, 'reason', 'rate-limit'), v_hash);
  end if;

  update codcity_disc_bindings
  set unlinked_at = now(), cooldown_until = now() + interval '24 hours'
  where id = v_binding_id and unlinked_at is null;
  insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
  values (v_account, p_link_id, p_internal_id, null, 'unlink', 'unlinked');

  begin
    v_actor := core.resolve_account('omerta', v_account);
  exception when others then
    v_actor := null;
  end;
  begin
    perform core.audit(
      'codcity',
      v_actor,
      'disc_unbind',
      v_binding_id,
      jsonb_build_object('reason', 'unlinked', 'internal_id', p_internal_id, 'account_id', v_account)
    );
  exception when others then
    null;
  end;
  return codcity_disc_remember(v_account, v_key, 'unlink',
    jsonb_build_object('ok', true, 'status', 200, 'unlinked', true, 'binding_id', v_binding_id, 'internal_id', p_internal_id), v_hash);
end;
$fn$;

-- Cod City account unlink (codcity_links.unlinked_at) must release live discs.
-- SECURITY DEFINER so the update is not blocked by the caller's lack of DML.
create or replace function codcity_links_release_discs()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  if old.unlinked_at is null and new.unlinked_at is not null then
    with released as (
      update codcity_disc_bindings
      set unlinked_at = now(), cooldown_until = now() + interval '24 hours'
      where account_id = new.account_id and unlinked_at is null
      returning account_id, link_id, internal_id, disc_code
    )
    insert into codcity_disc_events (account_id, link_id, internal_id, disc_code, action, reason)
    select account_id, link_id, internal_id, disc_code, 'unlink', 'unlinked' from released;
  end if;
  return new;
end;
$fn$;

drop trigger if exists codcity_links_release_discs on codcity_links;
create trigger codcity_links_release_discs
  after update of unlinked_at on codcity_links
  for each row
  execute function codcity_links_release_discs();

-- Retention is 12 months from created_at, including rows whose account was deleted.
-- Also drops Idempotency-Key replies older than 24 hours.
-- Run as omerta_app on a schedule. Not at cod.city boot.
create or replace function codcity_purge_disc_events()
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  removed bigint;
begin
  delete from codcity_disc_events where created_at < now() - interval '12 months';
  get diagnostics removed = row_count;
  delete from codcity_disc_requests where created_at < now() - interval '24 hours';
  return removed;
end;
$fn$;

-- Status cannot select codcity_links as omerta_app (RLS). This definer resolves
-- the live link, then reads live bindings. Core errors leave the rows in place
-- and set standing to unavailable. No trust fields.
create or replace function codcity_disc_status(p_link_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_account text;
  v_actor uuid;
  v_banned boolean;
  v_discs jsonb := '[]'::jsonb;
  v_standing text := 'unavailable';
begin
  if p_link_id is not null then
    select account_id into v_account
    from codcity_links
    where link_id = p_link_id and unlinked_at is null;
  end if;

  if v_account is not null and char_length(v_account) between 1 and 128 then
    select coalesce(jsonb_agg(jsonb_build_object(
      'disc_code', disc_code,
      'title_id', title_id,
      'internal_id', internal_id,
      'bound_at', bound_at
    ) order by disc_code), '[]'::jsonb)
    into v_discs
    from codcity_disc_bindings
    where account_id = v_account and unlinked_at is null;

    begin
      v_actor := core.resolve_account('omerta', v_account);
      if v_actor is not null then
        v_banned := core.is_globally_banned(v_actor);
        if v_banned is true then
          v_standing := 'banned';
        elsif v_banned is false then
          v_standing := 'clear';
        end if;
      end if;
    exception when others then
      v_standing := 'unavailable';
    end;
  end if;

  return jsonb_build_object(
    'schema', 1,
    'standing', v_standing,
    'banned', v_standing = 'banned',
    'discs', v_discs
  );
end;
$fn$;

comment on function codcity_bind_disc(uuid, text, text, text, text, text, text) is
  'Bind one disc. Resolves account_id from link_id. Rate limit runs before core.resolve_account. core.audit runs after the insert and cannot roll the bind back. Idempotency is per action and request hash.';
comment on function codcity_unlink_disc(uuid, text, text) is
  'Unlink one live fingerprint. Resolves account_id from link_id. A global ban does not block this. Already-unlinked returns unlinked true.';
comment on function codcity_purge_disc_events() is
  'Deletes codcity_disc_events older than 12 months and idempotency replies older than 24 hours. Schedule as omerta_app. Returns the number of events removed.';
comment on function codcity_disc_bindings_guard() is
  'BEFORE UPDATE. Rejects any change once unlinked_at is set, and any change to account_id or internal_id.';
comment on function codcity_links_release_discs() is
  'AFTER UPDATE OF unlinked_at on codcity_links. When it becomes non-null, releases that account''s live discs and sets a 24 hour cooldown, including on its own discs. Relinking does not restore them.';
comment on function codcity_disc_status(uuid) is
  'Live bindings for one link_id, plus standing from core.resolve_account(''omerta'', account_id) and core.is_globally_banned. A core error returns standing unavailable and still includes the rows. No trust fields.';

revoke all on function codcity_disc_remember(text, text, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function codcity_disc_bindings_guard() from public, anon, authenticated, service_role;
revoke all on function codcity_bind_disc(uuid, text, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function codcity_unlink_disc(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function codcity_purge_disc_events() from public, anon, authenticated, service_role;
revoke all on function codcity_links_release_discs() from public, anon, authenticated, service_role;
revoke all on function codcity_disc_status(uuid) from public, anon, authenticated, service_role;

grant execute on function codcity_bind_disc(uuid, text, text, text, text, text, text) to omerta_app;
grant execute on function codcity_unlink_disc(uuid, text, text) to omerta_app;
grant execute on function codcity_purge_disc_events() to omerta_app;
grant execute on function codcity_disc_status(uuid) to omerta_app;

-- FORCE RLS applies to the table owner. These functions write only because postgres bypasses RLS.
alter function codcity_disc_remember(text, text, text, jsonb, text) owner to postgres;
alter function codcity_disc_bindings_guard() owner to postgres;
alter function codcity_bind_disc(uuid, text, text, text, text, text, text) owner to postgres;
alter function codcity_unlink_disc(uuid, text, text) owner to postgres;
alter function codcity_purge_disc_events() owner to postgres;
alter function codcity_links_release_discs() owner to postgres;
alter function codcity_disc_status(uuid) owner to postgres;

commit;
