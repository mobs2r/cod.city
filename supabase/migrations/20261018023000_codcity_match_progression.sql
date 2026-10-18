-- cod.city match progression for the Omerta Chat database.
-- Do not apply to production from this repository. Run it on a Supabase branch,
-- or after a snapshot, and confirm the live column names first.
--
-- Confirmed against Omerta Chat before this file was written:
--   codcity_links primary key is account_id (text), referencing players(steam_id)
--   on delete cascade. link_id (uuid) is only UNIQUE. It is not the key.
--   codcity_links.unlinked_at is a nullable timestamp on that same row, and there
--   is no trigger that deletes the row. Unlink keeps the row. The row goes away
--   when the player account is deleted. Career rows cascade from codcity_links
--   for that account deletion, and they survive an unlink.
--   codcity_matches primary key is already (account_id, match_id). match_id is text.
--   codcity_progress primary key is account_id.
--
-- Unqualified names resolve through search_path. record_codcity_match pins
-- search_path to public, pg_temp. When these tables move into the codcity schema,
-- change those search_path settings instead of rewriting the objects.
--
-- cod.city never connects as codcity_app. That role receives no grants and no
-- policies. omerta_app is the only writer. record_codcity_match clamps account
-- XP to 50000 per UTC day by summing recorded_at, the time the row was
-- written, and still stores the match. played_at more than 24 hours in the
-- past, or more than 5 minutes in the future, is rejected. A value inside
-- that window is stored as least(played_at, now()).
--
-- The Supabase CLI wraps this file in a transaction. There is no BEGIN/COMMIT
-- here. SET LOCAL applies inside that transaction. In the SQL editor, run the
-- file as one transaction so SET LOCAL and LOCK TABLE apply.
--
-- If the (account_id, match_id) key is missing, extra rows are copied into
-- codcity_match_dedupe_backup_20261018 before any delete. A 2026-10-18
-- read-only check of Omerta Chat found that primary key already present,
-- 0 rows in codcity_matches, and 0 duplicate rows. max_duplicate_match_rows
-- is 0, so any duplicate aborts before a delete. codcity_progress is not
-- adjusted: there is no duplicate XP to subtract, and progress had 0 rows.
-- Drop the backup by hand with
-- docs/runbooks/codcity-match-dedupe-backup-drop.sql on or after 2027-01-16.
-- That runbook is not a migration.

set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = public, pg_temp;

do $$
declare
  required text[] := array[
    'codcity_links', 'account_id', 'text',
    'codcity_matches', 'account_id', 'text',
    'codcity_matches', 'match_id', 'text',
    'codcity_matches', 'mode', 'text',
    'codcity_matches', 'map', 'text',
    'codcity_matches', 'result', 'text',
    'codcity_matches', 'score', 'bigint',
    'codcity_matches', 'kills', 'integer',
    'codcity_matches', 'deaths', 'integer',
    'codcity_matches', 'assists', 'integer',
    'codcity_matches', 'xp', 'bigint',
    'codcity_matches', 'duration_seconds', 'integer',
    'codcity_matches', 'played_at', 'timestamp with time zone',
    'codcity_matches', 'created_at', 'timestamp with time zone',
    'codcity_progress', 'account_id', 'text',
    'codcity_progress', 'xp', 'bigint',
    'codcity_progress', 'updated_at', 'timestamp with time zone',
    'codcity_pill_offers', 'pill_id', 'text'
  ];
  optional text[] := array[
    'codcity_matches', 'headshots', 'integer',
    'codcity_matches', 'objectives', 'integer',
    'codcity_matches', 'rounds', 'integer',
    'codcity_matches', 'killstreak_xp', 'integer',
    'codcity_matches', 'training', 'boolean',
    'codcity_matches', 'weapon_kills', 'jsonb',
    'codcity_progress', 'matches', 'integer',
    'codcity_progress', 'kills', 'integer',
    'codcity_progress', 'deaths', 'integer',
    'codcity_progress', 'assists', 'integer',
    'codcity_progress', 'wins', 'integer',
    'codcity_progress', 'headshots', 'integer',
    'codcity_progress', 'objectives', 'integer',
    'codcity_progress', 'best_zombie_round', 'integer'
  ];
  i integer;
  actual text;
begin
  if not exists (select 1 from pg_roles where rolname = 'omerta_app') then
    raise exception 'omerta_app must exist before this migration';
  end if;
  if current_schema() is distinct from 'public' then
    raise exception 'search_path did not resolve to public';
  end if;
  for i in 0 .. (array_length(required, 1) / 3) - 1 loop
    select c.data_type into actual
    from information_schema.columns as c
    where c.table_schema = current_schema()
      and c.table_name = required[i * 3 + 1]
      and c.column_name = required[i * 3 + 2];
    if actual is null then
      raise exception 'missing %.%', required[i * 3 + 1], required[i * 3 + 2];
    end if;
    if actual is distinct from required[i * 3 + 3] then
      raise exception '%.% is %, expected %', required[i * 3 + 1], required[i * 3 + 2], actual, required[i * 3 + 3];
    end if;
  end loop;
  for i in 0 .. (array_length(optional, 1) / 3) - 1 loop
    select c.data_type into actual
    from information_schema.columns as c
    where c.table_schema = current_schema()
      and c.table_name = optional[i * 3 + 1]
      and c.column_name = optional[i * 3 + 2];
    if actual is not null and actual is distinct from optional[i * 3 + 3] then
      raise exception '%.% is %, expected %', optional[i * 3 + 1], optional[i * 3 + 2], actual, optional[i * 3 + 3];
    end if;
  end loop;
end $$;

create table if not exists codcity_match_dedupe_backup_20261018 (
  backup_id bigint generated always as identity primary key,
  source_table text not null,
  row_data jsonb not null,
  backed_up_at timestamptz not null default now()
);

comment on table codcity_match_dedupe_backup_20261018 is
  'Backup of duplicate codcity_matches rows from 2026-10-18. Can be dropped after 2027-01-16 (90 days). Hand-run docs/runbooks/codcity-match-dedupe-backup-drop.sql; it is not a migration.';

alter table codcity_match_dedupe_backup_20261018 enable row level security;
alter table codcity_match_dedupe_backup_20261018 force row level security;

revoke all privileges on table codcity_match_dedupe_backup_20261018 from public;
revoke all privileges on table codcity_match_dedupe_backup_20261018 from anon, authenticated, service_role;

do $revoke_match_backup_sequence$
declare
  sequence_name text := pg_get_serial_sequence('codcity_match_dedupe_backup_20261018', 'backup_id');
begin
  if sequence_name is null then
    raise exception 'codcity match dedupe pre-flight failed, missing identity sequence for codcity_match_dedupe_backup_20261018.backup_id'
      using errcode = '42703';
  end if;
  execute format('revoke all privileges on sequence %s from public, anon, authenticated, service_role', sequence_name);
end
$revoke_match_backup_sequence$;

do $dedupe_matches$
declare
  -- 2026-10-18 Omerta Chat read: 0 codcity_matches rows, so 0 duplicates.
  max_duplicate_match_rows constant integer := 0;
  rel oid := 'codcity_matches'::regclass;
  account_att int2;
  match_att int2;
  already boolean;
  duplicate_rows integer;
begin
  select attnum into account_att from pg_attribute
  where attrelid = rel and attname = 'account_id' and not attisdropped;
  select attnum into match_att from pg_attribute
  where attrelid = rel and attname = 'match_id' and not attisdropped;
  select exists (
    select 1 from pg_constraint
    where conrelid = rel and contype in ('p', 'u') and conkey = array[account_att, match_att]::int2[]
  ) into already;
  if already then
    return;
  end if;
  lock table codcity_matches in share row exclusive mode;
  select count(*) into duplicate_rows
  from (
    select row_number() over (partition by account_id, match_id order by created_at, ctid) as n
    from codcity_matches
  ) as ranked
  where ranked.n > 1;
  if duplicate_rows > max_duplicate_match_rows then
    raise exception 'codcity match dedupe pre-flight failed, % duplicate rows is above max_duplicate_match_rows %', duplicate_rows, max_duplicate_match_rows
      using errcode = '23514';
  end if;
  with extras as (
    select ranked.ctid
    from (
      select ctid, row_number() over (partition by account_id, match_id order by created_at, ctid) as n
      from codcity_matches
    ) as ranked
    where ranked.n > 1
  ),
  copied as (
    insert into codcity_match_dedupe_backup_20261018 (source_table, row_data)
    select 'codcity_matches', to_jsonb(match) || jsonb_build_object('ctid', match.ctid::text)
    from codcity_matches as match
    join extras on extras.ctid = match.ctid
    for update of match
    returning (row_data->>'ctid')::tid as row_ctid
  )
  delete from codcity_matches as match
  where match.ctid in (select copied.row_ctid from copied);
  alter table codcity_matches
    add constraint codcity_matches_account_id_match_id_key unique (account_id, match_id);
end
$dedupe_matches$;

alter table codcity_matches
  add column if not exists headshots integer not null default 0,
  add column if not exists objectives integer not null default 0,
  add column if not exists rounds integer not null default 0,
  add column if not exists killstreak_xp integer not null default 0,
  add column if not exists training boolean not null default false,
  add column if not exists weapon_kills jsonb not null default '{}'::jsonb;

update codcity_matches set weapon_kills = '{}'::jsonb where weapon_kills is null;

alter table codcity_matches
  add column if not exists recorded_at timestamptz;

update codcity_matches
  set recorded_at = created_at
  where recorded_at is null;

alter table codcity_matches
  alter column recorded_at set default now();
alter table codcity_matches
  alter column recorded_at set not null;

create index if not exists codcity_matches_account_id_recorded_at_idx
  on codcity_matches (account_id, recorded_at);

do $$
declare
  definition text;
begin
  select pg_get_constraintdef(oid) into definition
  from pg_constraint
  where conname = 'codcity_matches_weapon_kills_check' and conrelid = 'codcity_matches'::regclass;
  if definition is not null and position('floor()' in definition) = 0 then
    alter table codcity_matches drop constraint codcity_matches_weapon_kills_check;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_matches_weapon_kills_check' and conrelid = 'codcity_matches'::regclass
  ) then
    alter table codcity_matches
      add constraint codcity_matches_weapon_kills_check
      check (
        jsonb_typeof(weapon_kills) = 'object'
        and pg_column_size(weapon_kills) < 8192
        and not jsonb_path_exists(weapon_kills, 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 10000 || @.floor() != @)')
      ) not valid;
  end if;
end $$;
alter table codcity_matches validate constraint codcity_matches_weapon_kills_check;

alter table codcity_progress
  add column if not exists matches integer not null default 0,
  add column if not exists kills integer not null default 0,
  add column if not exists deaths integer not null default 0,
  add column if not exists assists integer not null default 0,
  add column if not exists wins integer not null default 0,
  add column if not exists headshots integer not null default 0,
  add column if not exists objectives integer not null default 0,
  add column if not exists best_zombie_round integer not null default 0;

create table if not exists codcity_weapon_progress (
  account_id text not null,
  weapon_id text not null,
  xp integer not null default 0,
  kills integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account_id, weapon_id)
);

create table if not exists codcity_challenge_progress (
  account_id text not null,
  challenge_id text not null,
  progress integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account_id, challenge_id)
);

create table if not exists codcity_unlocks (
  account_id text not null,
  kind text not null,
  item_id text not null,
  source text not null default '',
  unlocked_at timestamptz not null default now(),
  primary key (account_id, kind, item_id)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'codcity_weapon_progress_xp_check') then
    alter table codcity_weapon_progress add constraint codcity_weapon_progress_xp_check check (xp >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_weapon_progress_kills_check') then
    alter table codcity_weapon_progress add constraint codcity_weapon_progress_kills_check check (kills >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_challenge_progress_progress_check') then
    alter table codcity_challenge_progress add constraint codcity_challenge_progress_progress_check check (progress >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_unlocks_kind_check') then
    alter table codcity_unlocks add constraint codcity_unlocks_kind_check check (kind in ('card', 'emblem', 'camo', 'attachment')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_weapon_progress_account_id_fkey') then
    alter table codcity_weapon_progress
      add constraint codcity_weapon_progress_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_challenge_progress_account_id_fkey') then
    alter table codcity_challenge_progress
      add constraint codcity_challenge_progress_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_unlocks_account_id_fkey') then
    alter table codcity_unlocks
      add constraint codcity_unlocks_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade not valid;
  end if;
end $$;

alter table codcity_weapon_progress validate constraint codcity_weapon_progress_xp_check;
alter table codcity_weapon_progress validate constraint codcity_weapon_progress_kills_check;
alter table codcity_challenge_progress validate constraint codcity_challenge_progress_progress_check;
alter table codcity_unlocks validate constraint codcity_unlocks_kind_check;
alter table codcity_weapon_progress validate constraint codcity_weapon_progress_account_id_fkey;
alter table codcity_challenge_progress validate constraint codcity_challenge_progress_account_id_fkey;
alter table codcity_unlocks validate constraint codcity_unlocks_account_id_fkey;

alter table codcity_weapon_progress enable row level security;
alter table codcity_challenge_progress enable row level security;
alter table codcity_unlocks enable row level security;
alter table codcity_weapon_progress force row level security;
alter table codcity_challenge_progress force row level security;
alter table codcity_unlocks force row level security;

-- cod.city does not connect to this database. codcity_app gets no policy.
drop policy if exists codcity_rw on codcity_weapon_progress;
drop policy if exists codcity_rw on codcity_challenge_progress;
drop policy if exists codcity_rw on codcity_unlocks;
create policy codcity_rw on codcity_weapon_progress for all to omerta_app using (true) with check (true);
create policy codcity_rw on codcity_challenge_progress for all to omerta_app using (true) with check (true);
create policy codcity_rw on codcity_unlocks for all to omerta_app using (true) with check (true);

-- Returns true only when this call inserted the match. Counters move only then.
-- Out-of-range input is rejected. Null counters are stored as 0.
-- The progress row is inserted, or updated when account_id already exists.
-- Account XP is clamped to 50,000 per UTC day of recorded_at. The match is still stored.
create or replace function record_codcity_match(
  p_account_id text,
  p_match_id text,
  p_mode text,
  p_map text,
  p_result text,
  p_score bigint,
  p_kills integer,
  p_deaths integer,
  p_assists integer,
  p_headshots integer,
  p_objectives integer,
  p_rounds integer,
  p_killstreak_xp integer,
  p_xp bigint,
  p_duration_seconds integer,
  p_played_at timestamptz,
  p_training boolean,
  p_weapon_kills jsonb
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inserted boolean;
  v_kills integer := coalesce(p_kills, 0);
  v_deaths integer := coalesce(p_deaths, 0);
  v_assists integer := coalesce(p_assists, 0);
  v_headshots integer := coalesce(p_headshots, 0);
  v_objectives integer := coalesce(p_objectives, 0);
  v_rounds integer := coalesce(p_rounds, 0);
  v_streak integer := coalesce(p_killstreak_xp, 0);
  v_xp bigint := coalesce(p_xp, 0);
  v_score bigint := coalesce(p_score, 0);
  v_duration integer := coalesce(p_duration_seconds, 0);
  v_weapon jsonb := coalesce(p_weapon_kills, '{}'::jsonb);
  v_round integer;
  v_win integer;
  v_earned bigint;
  v_daily_cap constant bigint := 50000;
  v_played timestamptz;
  progress_written boolean;
begin
  if p_account_id is null or length(btrim(p_account_id)) = 0 or length(p_account_id) > 64 then
    raise exception 'account_id is missing or longer than 64 characters';
  end if;
  if p_match_id is null or length(btrim(p_match_id)) = 0 or length(p_match_id) > 80 then
    raise exception 'match_id is missing or longer than 80 characters';
  end if;
  if p_mode is null or length(btrim(p_mode)) = 0 or length(p_mode) > 32 then
    raise exception 'mode is missing or longer than 32 characters';
  end if;
  if p_map is not null and length(p_map) > 64 then
    raise exception 'map is longer than 64 characters';
  end if;
  if p_result is null or p_result not in ('win', 'loss', 'draw', 'abandoned') then
    raise exception 'result must be win, loss, draw, or abandoned';
  end if;
  if p_kills is not null and (p_kills < 0 or p_kills > 500) then
    raise exception 'kills must be from 0 to 500';
  end if;
  if p_deaths is not null and (p_deaths < 0 or p_deaths > 500) then
    raise exception 'deaths must be from 0 to 500';
  end if;
  if p_assists is not null and (p_assists < 0 or p_assists > 500) then
    raise exception 'assists must be from 0 to 500';
  end if;
  if p_headshots is not null and (p_headshots < 0 or p_headshots > 500) then
    raise exception 'headshots must be from 0 to 500';
  end if;
  if v_headshots > v_kills then
    raise exception 'headshots cannot exceed kills';
  end if;
  if p_objectives is not null and (p_objectives < 0 or p_objectives > 200) then
    raise exception 'objectives must be from 0 to 200';
  end if;
  if p_rounds is not null and (p_rounds < 0 or p_rounds > 1000) then
    raise exception 'rounds must be from 0 to 1000';
  end if;
  if p_killstreak_xp is not null and (p_killstreak_xp < 0 or p_killstreak_xp > 5000) then
    raise exception 'killstreak_xp must be from 0 to 5000';
  end if;
  if p_xp is not null and (p_xp < 0 or p_xp > 10000) then
    raise exception 'xp must be from 0 to 10000';
  end if;
  if p_score is not null and (p_score < 0 or p_score > 1000000000) then
    raise exception 'score must be from 0 to 1000000000';
  end if;
  if p_duration_seconds is not null and (p_duration_seconds < 0 or p_duration_seconds > 86400) then
    raise exception 'duration_seconds must be from 0 to 86400';
  end if;
  if p_played_at is not null and (p_played_at < now() - interval '24 hours' or p_played_at > now() + interval '5 minutes') then
    raise exception 'played_at must be within the last 24 hours and no more than 5 minutes in the future';
  end if;
  if jsonb_typeof(v_weapon) is distinct from 'object' or pg_column_size(v_weapon) >= 8192
     or jsonb_path_exists(v_weapon, 'strict $.* ? (@.type() != "number" || @ < 0 || @ > 10000 || @.floor() != @)') then
    raise exception 'weapon_kills must be an object under 8192 bytes whose values are whole numbers from 0 to 10000';
  end if;

  -- One account at a time, so two matches cannot both read the same remainder.
  perform pg_advisory_xact_lock(hashtextextended(p_account_id, 4815162342));
  select coalesce(sum(match.xp), 0)::bigint into v_earned
  from codcity_matches as match
  where match.account_id = p_account_id
    and match.recorded_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc')
    and match.recorded_at < (date_trunc('day', now() at time zone 'utc') at time zone 'utc') + interval '1 day';
  if v_earned >= v_daily_cap then
    v_xp := 0;
  elsif v_xp > v_daily_cap - v_earned then
    v_xp := v_daily_cap - v_earned;
  end if;
  v_played := least(coalesce(p_played_at, now()), now());

  insert into codcity_matches (
    account_id, match_id, mode, map, result, score, kills, deaths, assists,
    headshots, objectives, rounds, killstreak_xp, xp, duration_seconds, played_at,
    recorded_at, training, weapon_kills
  ) values (
    p_account_id, p_match_id, p_mode, coalesce(p_map, ''), p_result,
    v_score, v_kills, v_deaths, v_assists, v_headshots, v_objectives, v_rounds, v_streak,
    v_xp, v_duration, v_played, now(), coalesce(p_training, false), v_weapon
  )
  on conflict (account_id, match_id) do nothing
  returning true into inserted;

  if inserted is not true then
    return false;
  end if;

  v_round := case when p_mode in ('zombies', 'survival') then v_rounds else 0 end;
  v_win := case when p_result = 'win' then 1 else 0 end;

  insert into codcity_progress (
    account_id, matches, kills, deaths, assists, wins, headshots, objectives, best_zombie_round, xp
  ) values (
    p_account_id, 1, v_kills, v_deaths, v_assists, v_win, v_headshots, v_objectives, v_round, v_xp
  )
  on conflict (account_id) do update
  set matches = codcity_progress.matches + 1,
      kills = codcity_progress.kills + excluded.kills,
      deaths = codcity_progress.deaths + excluded.deaths,
      assists = codcity_progress.assists + excluded.assists,
      wins = codcity_progress.wins + excluded.wins,
      headshots = codcity_progress.headshots + excluded.headshots,
      objectives = codcity_progress.objectives + excluded.objectives,
      best_zombie_round = greatest(codcity_progress.best_zombie_round, excluded.best_zombie_round),
      xp = codcity_progress.xp + excluded.xp,
      updated_at = now()
  where codcity_progress.matches < 2147483647
    and codcity_progress.kills <= 2147483647 - excluded.kills
    and codcity_progress.deaths <= 2147483647 - excluded.deaths
    and codcity_progress.assists <= 2147483647 - excluded.assists
    and codcity_progress.wins <= 2147483647 - excluded.wins
    and codcity_progress.headshots <= 2147483647 - excluded.headshots
    and codcity_progress.objectives <= 2147483647 - excluded.objectives
    and codcity_progress.xp <= 9223372036854775807 - excluded.xp
  returning true into progress_written;

  if progress_written is not true then
    raise exception 'codcity_progress counter would overflow';
  end if;

  return true;
end;
$$;

revoke all on function record_codcity_match(
  text, text, text, text, text, bigint, integer, integer, integer, integer, integer, integer, integer, bigint, integer, timestamptz, boolean, jsonb
) from public;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role']
  loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'revoke all on function record_codcity_match(text, text, text, text, text, bigint, integer, integer, integer, integer, integer, integer, integer, bigint, integer, timestamptz, boolean, jsonb) from %I',
        role_name
      );
    end if;
  end loop;
end $$;

grant execute on function record_codcity_match(
  text, text, text, text, text, bigint, integer, integer, integer, integer, integer, integer, integer, bigint, integer, timestamptz, boolean, jsonb
) to omerta_app;

create table if not exists codcity_pills (
  id text primary key
);

-- Omerta PR #167 removed six pill ids. PR #34's cleanup migration
-- (20261018043000_codcity_pill_cleanup.sql) is the list: mint-condition,
-- quick-fix, overtime, pocket-reserve, board-certified, second-wind.
-- They stay out of this seed, and any offer rows that still name them are
-- deleted below, so this file is valid before or after #34.
insert into codcity_pills (id) values
  ('alchemical-antithesis'),
  ('always-done-swiftly'),
  ('armamental-accomplishment'),
  ('arms-grace'),
  ('anywhere-but-here'),
  ('arsenal-accelerator'),
  ('coagulant'),
  ('danger-closest'),
  ('firing-on-all-cylinders'),
  ('in-plain-sight'),
  ('impatient'),
  ('lucky-crit'),
  ('now-you-see-me'),
  ('stock-option'),
  ('sword-flay'),
  ('aftertaste'),
  ('disorderly-combat'),
  ('board-games'),
  ('burned-out'),
  ('cache-back'),
  ('crawl-space'),
  ('crate-power'),
  ('dead-of-nuclear-winter'),
  ('ephemeral-enhancement'),
  ('extra-pockets'),
  ('fatal-contraption'),
  ('fear-in-headlights'),
  ('flavor-hex'),
  ('head-drama'),
  ('im-feeling-lucky'),
  ('idle-eyes'),
  ('immolation-liquidation'),
  ('killing-time'),
  ('kill-joy'),
  ('licensed-contractor'),
  ('mind-blown'),
  ('near-death-experience'),
  ('on-the-house'),
  ('perkaholic'),
  ('phoenix-up'),
  ('pop-shocks'),
  ('profit-sharing'),
  ('power-vacuum'),
  ('respin-cycle'),
  ('reign-drops'),
  ('round-robbin'),
  ('self-medication'),
  ('shopping-free'),
  ('slaughter-slide'),
  ('soda-fountain'),
  ('temporal-gift'),
  ('undead-man-walking'),
  ('wall-power'),
  ('whos-keeping-score'),
  ('accelerator'),
  ('power-keg'),
  ('shields-up'),
  ('dead-drop'),
  ('exit-strategy'),
  ('free-fire'),
  ('nowhere-but-there'),
  ('modified-chaos'),
  ('wall-to-wall-clearance'),
  ('hidden-power'),
  ('time-out'),
  ('wonderbar'),
  ('holiday-cheer'),
  ('indiegestion'),
  ('newtonian-negation'),
  ('quacknarok'),
  ('elemental-exposure'),
  ('tactical-diffusion')
on conflict (id) do nothing;

insert into codcity_pills (id)
select distinct offer.pill_id
from codcity_pill_offers as offer
where offer.pill_id is not null
  and offer.pill_id not in (
    'mint-condition', 'quick-fix', 'overtime', 'pocket-reserve', 'board-certified', 'second-wind'
  )
on conflict (id) do nothing;

-- Offer rows for those six ids cannot reference codcity_pills after the seed
-- omits them. Drop only those rows so the foreign key can validate.
delete from codcity_pill_offers as offer
where offer.pill_id in (
  'mint-condition', 'quick-fix', 'overtime', 'pocket-reserve', 'board-certified', 'second-wind'
);

do $$
declare
  check_name text;
  found boolean := false;
begin
  for check_name in
    select con.conname
    from pg_constraint as con
    join pg_class as rel on rel.oid = con.conrelid
    join pg_namespace as namespace on namespace.oid = rel.relnamespace
    where namespace.nspname = current_schema()
      and rel.relname = 'codcity_pill_offers'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%pill_id%'
  loop
    found := true;
    execute format('alter table codcity_pill_offers drop constraint %I', check_name);
  end loop;
  if not found and not exists (
    select 1 from pg_constraint
    where conname = 'codcity_pill_offers_pill_id_fkey' and conrelid = 'codcity_pill_offers'::regclass
  ) then
    raise exception 'no CHECK constraint mentioning pill_id was found on codcity_pill_offers';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_pill_offers_pill_id_fkey' and conrelid = 'codcity_pill_offers'::regclass
  ) then
    alter table codcity_pill_offers
      add constraint codcity_pill_offers_pill_id_fkey
      foreign key (pill_id) references codcity_pills (id) not valid;
  end if;
end $$;

alter table codcity_pill_offers validate constraint codcity_pill_offers_pill_id_fkey;

alter table codcity_pills enable row level security;

drop policy if exists codcity_read on codcity_pills;
create policy codcity_read on codcity_pills for select to omerta_app using (true);

revoke all on codcity_weapon_progress, codcity_challenge_progress, codcity_unlocks, codcity_pills from public, anon, authenticated, service_role;
grant select, insert, update, delete on codcity_weapon_progress, codcity_challenge_progress, codcity_unlocks to omerta_app;
grant select on codcity_pills to omerta_app;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'codcity_app') then
    revoke all on codcity_weapon_progress, codcity_challenge_progress, codcity_unlocks, codcity_pills from codcity_app;
    revoke all on function record_codcity_match(text, text, text, text, text, bigint, integer, integer, integer, integer, integer, integer, integer, bigint, integer, timestamptz, boolean, jsonb) from codcity_app;
  end if;
end $$;
