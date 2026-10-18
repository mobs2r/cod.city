-- cod.city disc ownership, recipe codcity-disc-id/v1.
-- Idempotent. Review and apply on Omerta's Supabase (branch omerta). Do not run from cod.city boot.
--
-- Names are unqualified on purpose. Apply with search_path pointing at the schema
-- that holds codcity_links today (public). When those tables move to schema codcity,
-- run this file again with that schema on the search_path. Do not write public. qualifiers.
--
-- Ownership is the cod.city account_id (text), the live codcity_links key.
-- link_id is the unique uuid already in the cod.city session cookie; it is stored
-- for correlation and is not the ownership key.
-- Map account_id to the shared Illicit id with core.resolve_account('codcity', account_id).
-- Do not copy illicit_id onto these rows and do not read core tables from here.
--
-- A global ban is enforced by the Omerta handlers (core.is_globally_banned), not by
-- deleting these rows. Unlink does not touch progression tables; this file has no
-- foreign key to them.
--
-- No SECURITY DEFINER function is defined. If one is added later it must
-- SET search_path = public, pg_temp.
--
-- omerta_app and codcity_app do not bypass RLS, so they have an explicit policy.
-- anon, authenticated, and service_role are revoked and have no policy.

begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
declare
  links_schema text;
begin
  if to_regprocedure('gen_random_uuid()') is null then
    raise exception 'preflight: gen_random_uuid() is unavailable';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'omerta_app') then
    raise exception 'preflight: role omerta_app is missing';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'codcity_app') then
    raise exception 'preflight: role codcity_app is missing';
  end if;
  select n.nspname into links_schema
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relname = 'codcity_links'
    and c.relkind = 'r'
    and n.nspname = any (current_schemas(true))
  order by array_position(current_schemas(true), n.nspname)
  limit 1;
  if links_schema is null then
    raise exception 'preflight: codcity_links is not visible on search_path';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = links_schema and table_name = 'codcity_links' and column_name = 'account_id' and data_type = 'text'
  ) then
    raise exception 'preflight: codcity_links.account_id text is missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = links_schema and table_name = 'codcity_links' and column_name = 'link_id' and data_type = 'uuid'
  ) then
    raise exception 'preflight: codcity_links.link_id uuid is missing';
  end if;
  if not exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = links_schema
      and c.relname = 'codcity_links'
      and i.indisunique
      and i.indnkeyatts = 1
      and (
        select a.attname from pg_attribute a
        where a.attrelid = c.oid and a.attnum = i.indkey[0]
      ) = 'account_id'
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
  account_id text not null,
  link_id uuid,
  internal_id text,
  disc_code text,
  action text not null,
  reason text not null,
  created_at timestamptz not null default now()
);

comment on table codcity_disc_bindings is
  'One live Wii disc fingerprint per internal_id. Owned by codcity_links.account_id. Resolve Illicit id with core.resolve_account(''codcity'', account_id). Unlink sets unlinked_at and does not modify progression.';
comment on table codcity_disc_events is
  'Append-only link, unlink, and rejection codes. Not an analytics stream. Handlers also call core.audit.';
comment on column codcity_disc_bindings.account_id is
  'codcity_links.account_id (text), the ownership key. Not illicit_id.';
comment on column codcity_disc_bindings.link_id is
  'codcity_links.link_id uuid from the cod.city session. Correlation only.';
comment on column codcity_disc_bindings.cooldown_until is
  'After unlink, this account_id cannot bind this internal_id again until this time. Other accounts are not blocked, so a sale can complete.';

do $constraints$
begin
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_account_id_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_account_id_chk
      check (char_length(account_id) between 1 and 128) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_disc_code_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_disc_code_chk
      check (disc_code in ('RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_title_pair_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_title_pair_chk
      check (
        (disc_code = 'RCDE52' and title_id = 'cod3')
        or (disc_code = 'RJAE52' and title_id = 'cod4')
        or (disc_code = 'RVYE52' and title_id = 'waw')
        or (disc_code = 'SC7E52' and title_id = 'black-ops')
        or (disc_code = 'SM8E52' and title_id = 'mw3')
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_internal_id_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_internal_id_chk
      check (internal_id ~ '^[0-9a-f]{64}$') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_recipe_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_recipe_chk
      check (recipe = 'codcity-disc-id/v1' and container = 'folder') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_unlink_chk') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_unlink_chk
      check (
        (unlinked_at is null or unlinked_at >= bound_at)
        and (cooldown_until is null or unlinked_at is not null)
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_bindings_account_fkey') then
    alter table codcity_disc_bindings add constraint codcity_disc_bindings_account_fkey
      foreign key (account_id) references codcity_links (account_id) on delete restrict not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_events_action_chk') then
    alter table codcity_disc_events add constraint codcity_disc_events_action_chk
      check (action in ('link', 'unlink', 'rejected')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_events_reason_chk') then
    alter table codcity_disc_events add constraint codcity_disc_events_reason_chk
      check (reason in (
        'bound', 'unlinked', 'banned', 'standing-unavailable', 'cooldown',
        'conflict', 'rate-limit', 'trust-review', 'not-owner', 'malformed'
      )) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_events_account_id_chk') then
    alter table codcity_disc_events add constraint codcity_disc_events_account_id_chk
      check (char_length(account_id) between 1 and 128) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_disc_events_identity_chk') then
    alter table codcity_disc_events add constraint codcity_disc_events_identity_chk
      check (
        (internal_id is null or internal_id ~ '^[0-9a-f]{64}$')
        and (action = 'rejected' or internal_id is not null)
        and (disc_code is null or disc_code in ('RCDE52', 'RJAE52', 'RVYE52', 'SC7E52', 'SM8E52'))
      ) not valid;
  end if;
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

-- Partial unique indexes cannot be NOT VALID table constraints. They are the
-- uniqueness rule: one live owner per fingerprint, one live disc per title per account.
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

alter table codcity_disc_bindings enable row level security;
alter table codcity_disc_bindings force row level security;
alter table codcity_disc_events enable row level security;
alter table codcity_disc_events force row level security;

drop policy if exists codcity_disc_bindings_app on codcity_disc_bindings;
create policy codcity_disc_bindings_app on codcity_disc_bindings
  for all to omerta_app, codcity_app using (true) with check (true);
drop policy if exists codcity_disc_events_app on codcity_disc_events;
create policy codcity_disc_events_app on codcity_disc_events
  for all to omerta_app, codcity_app using (true) with check (true);

revoke all on table codcity_disc_bindings from PUBLIC;
revoke all on table codcity_disc_events from PUBLIC;

do $revoke$
declare role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table codcity_disc_bindings from %I', role_name);
      execute format('revoke all on table codcity_disc_events from %I', role_name);
    end if;
  end loop;
end
$revoke$;

grant select, insert, update on table codcity_disc_bindings to omerta_app, codcity_app;
grant select, insert on table codcity_disc_events to omerta_app, codcity_app;

commit;
