-- Review only. This file was not applied by the pull request.
-- No refunds: the removed pills were only held by the owner during testing.
--
-- Omerta PR #167 removed six pill ids. The equip API is gone, so every row in
-- codcity_pill_loadouts is stale. This statement copies the affected rows into
-- codcity_pill_cleanup_backup_20261018, then deletes them.
--
-- One transaction. The Supabase CLI wraps migration files in its own
-- transaction unless this directive is present, and SET LOCAL only works
-- inside a transaction. The directive keeps this BEGIN/COMMIT as the single
-- transaction when the file is later applied with the CLI. In the SQL editor,
-- run the file as-is.
-- supabase: disable-transaction

begin;

set local search_path = public, pg_temp;
set local lock_timeout = '3s';
set local statement_timeout = '60s';

do $preflight$
declare
  missing text;
begin
  select string_agg(format('%s.%s', needed.table_name, needed.column_name), ', ' order by needed.table_name, needed.column_name)
    into missing
  from (
    values
      ('user_inventory', 'item_id'),
      ('codcity_pill_loadouts', 'account_id'),
      ('codcity_pill_loadouts', 'slots'),
      ('codcity_pill_loadouts', 'updated_at')
  ) as needed(table_name, column_name)
  where not exists (
    select 1
    from information_schema.columns as columns
    join information_schema.tables as tables
      on tables.table_schema = columns.table_schema
     and tables.table_name = columns.table_name
    where tables.table_schema = current_schema()
      and tables.table_type = 'BASE TABLE'
      and columns.table_name = needed.table_name
      and columns.column_name = needed.column_name
  );
  if missing is not null then
    raise exception 'codcity pill cleanup pre-flight failed, missing %', missing
      using errcode = '42703';
  end if;
end
$preflight$;

create table if not exists codcity_pill_cleanup_backup_20261018 (
  backup_id bigint generated always as identity primary key,
  source_table text not null,
  row_data jsonb not null,
  backed_up_at timestamptz not null default now()
);

alter table codcity_pill_cleanup_backup_20261018 enable row level security;
alter table codcity_pill_cleanup_backup_20261018 force row level security;

revoke all privileges on table codcity_pill_cleanup_backup_20261018 from public;
revoke all privileges on table codcity_pill_cleanup_backup_20261018 from anon, authenticated, service_role;

do $revoke_sequence$
declare
  sequence_name text := pg_get_serial_sequence('codcity_pill_cleanup_backup_20261018', 'backup_id');
begin
  if sequence_name is null then
    raise exception 'codcity pill cleanup pre-flight failed, missing identity sequence for codcity_pill_cleanup_backup_20261018.backup_id'
      using errcode = '42703';
  end if;
  execute format('revoke all privileges on sequence %s from public, anon, authenticated, service_role', sequence_name);
end
$revoke_sequence$;

-- Alphabetical lock order. Share row exclusive blocks writers for the copy/delete pair.
lock table codcity_pill_loadouts in share row exclusive mode;
lock table user_inventory in share row exclusive mode;

do $cleanup$
declare
  -- Prefixed inventory ids and the bare ids the old loadout slots stored.
  removed text[] := array[
    'codcity:pill:mint-condition', 'mint-condition',
    'codcity:pill:quick-fix', 'quick-fix',
    'codcity:pill:overtime', 'overtime',
    'codcity:pill:pocket-reserve', 'pocket-reserve',
    'codcity:pill:board-certified', 'board-certified',
    'codcity:pill:second-wind', 'second-wind'
  ];
begin
  insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
  select 'user_inventory', to_jsonb(inventory)
  from user_inventory as inventory
  where inventory.item_id = any (removed)
  for update;

  delete from user_inventory as inventory
  where inventory.item_id = any (removed);

  -- Equip was removed with the six pills, so every loadout row is unused.
  insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
  select 'codcity_pill_loadouts', to_jsonb(loadout)
  from codcity_pill_loadouts as loadout
  for update;

  delete from codcity_pill_loadouts;
end
$cleanup$;

commit;
