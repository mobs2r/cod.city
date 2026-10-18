-- Review only. This file was not applied by the pull request.
-- No refunds: the removed pills were only held by the owner during testing.
--
-- Thresholds, also declared as constants in the cleanup block:
--   max_stuck_pill_holdings = 1
--   max_stale_loadout_rows = 1
--
-- user_inventory deletes match only codcity:pill:<id>. Bare ids such as
-- overtime were loadout-slot values and must not match the shared Omerta table.
-- The loadout delete runs only in the same pass that inserts the snapshot.
-- A second run sees that snapshot and does not delete rows saved later,
-- including a new loadout for an account that was in the first snapshot.
--
-- The Supabase CLI (2.121.0) does not recognise "-- supabase: disable-transaction".
-- Its only migration directive is a first line of "-- pg-delta: transaction=false",
-- which opts out of the CLI transaction. This file has no BEGIN/COMMIT. SET LOCAL
-- runs inside the transaction the CLI opens for a transactional migration.
-- In the SQL editor, run the file as one transaction so SET LOCAL and LOCK TABLE apply.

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

comment on table codcity_pill_cleanup_backup_20261018 is
  'Backup of stuck pill holdings and stale loadout rows from 2026-10-18. Can be dropped after 2027-01-16 (90 days). Hand-run docs/runbooks/codcity-pill-backup-drop.sql; it is not a migration.';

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
  max_stuck_pill_holdings constant integer := 1;
  max_stale_loadout_rows constant integer := 1;
  removed_inventory_ids constant text[] := array[
    'codcity:pill:mint-condition',
    'codcity:pill:quick-fix',
    'codcity:pill:overtime',
    'codcity:pill:pocket-reserve',
    'codcity:pill:board-certified',
    'codcity:pill:second-wind'
  ];
  removed_catalog_ids constant text[] := array[
    'mint-condition',
    'quick-fix',
    'overtime',
    'pocket-reserve',
    'board-certified',
    'second-wind'
  ];
  holding_count integer;
  loadout_count integer;
  pills_table regclass;
  offers_table regclass;
  offer_hits integer;
begin
  select count(*) into holding_count
  from user_inventory as inventory
  where inventory.item_id = any (removed_inventory_ids);
  if holding_count > max_stuck_pill_holdings then
    raise exception 'codcity pill cleanup pre-flight failed, user_inventory matches % which is above max_stuck_pill_holdings %', holding_count, max_stuck_pill_holdings
      using errcode = '23514';
  end if;

  select count(*) into loadout_count from codcity_pill_loadouts;
  if loadout_count > max_stale_loadout_rows then
    raise exception 'codcity pill cleanup pre-flight failed, codcity_pill_loadouts has % rows which is above max_stale_loadout_rows %', loadout_count, max_stale_loadout_rows
      using errcode = '23514';
  end if;

  insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
  select 'user_inventory', to_jsonb(inventory)
  from user_inventory as inventory
  where inventory.item_id = any (removed_inventory_ids)
  for update;

  delete from user_inventory as inventory
  where inventory.item_id = any (removed_inventory_ids);

  -- Snapshot loadouts once, then delete only those rows. A later run finds
  -- the snapshot and skips the delete, so a loadout saved after the first
  -- run stays, even for an account id that was in the snapshot.
  if not exists (
    select 1
    from codcity_pill_cleanup_backup_20261018
    where source_table = 'codcity_pill_loadouts'
  ) then
    insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
    select 'codcity_pill_loadouts', to_jsonb(loadout)
    from codcity_pill_loadouts as loadout
    for update;

    if not found then
      insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
      values ('codcity_pill_loadouts', jsonb_build_object('account_id', null, 'snapshot', 'empty'));
    end if;

    delete from codcity_pill_loadouts as loadout
    where loadout.account_id in (
      select backup.row_data->>'account_id'
      from codcity_pill_cleanup_backup_20261018 as backup
      where backup.source_table = 'codcity_pill_loadouts'
        and backup.row_data->>'account_id' is not null
    );
  end if;

  select to_regclass(format('%I.%I', current_schema(), 'codcity_pills')) into pills_table;
  if pills_table is null then
    return;
  end if;
  if not exists (
    select 1
    from information_schema.columns as columns
    where columns.table_schema = current_schema()
      and columns.table_name = 'codcity_pills'
      and columns.column_name = 'id'
  ) then
    raise exception 'codcity pill cleanup pre-flight failed, missing codcity_pills.id'
      using errcode = '42703';
  end if;

  select to_regclass(format('%I.%I', current_schema(), 'codcity_pill_offers')) into offers_table;
  if offers_table is not null then
    if not exists (
      select 1
      from information_schema.columns as columns
      where columns.table_schema = current_schema()
        and columns.table_name = 'codcity_pill_offers'
        and columns.column_name = 'pill_id'
    ) then
      raise exception 'codcity pill cleanup pre-flight failed, missing codcity_pill_offers.pill_id'
        using errcode = '42703';
    end if;
    execute 'lock table codcity_pill_offers in share row exclusive mode';
    execute
      'select count(*) from codcity_pill_offers where pill_id = any ($1) or pill_id = any ($2)'
      into offer_hits
      using removed_catalog_ids, removed_inventory_ids;
    if offer_hits > 0 then
      raise notice 'codcity pill cleanup left codcity_pills in place because % codcity_pill_offers rows reference removed ids', offer_hits;
      return;
    end if;
  end if;

  execute 'lock table codcity_pills in share row exclusive mode';
  execute
    $copy$
      insert into codcity_pill_cleanup_backup_20261018 (source_table, row_data)
      select 'codcity_pills', to_jsonb(pill)
      from codcity_pills as pill
      where pill.id = any ($1)
      for update
    $copy$
    using removed_catalog_ids;
  execute
    'delete from codcity_pills where id = any ($1)'
    using removed_catalog_ids;
end
$cleanup$;
