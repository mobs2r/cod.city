-- cod.city match progression for the Omerta Chat database.
-- Do not apply to production from this repository. Run it on a Supabase branch,
-- or after a snapshot, and confirm the live column names first.
--
-- Confirmed against Omerta Chat before this file was written:
--   codcity_links primary key is account_id (text), which references players(steam_id).
--   link_id (uuid) is only UNIQUE (codcity_links_link_id_key). It is not the key.
--   codcity_matches primary key is already (account_id, match_id). match_id is text.
--   codcity_progress primary key is account_id.
--   codcity_pill_offers.pill_id is text. The old check allows six ids.
-- The review text said link_id because that is the JSON cod.city posts. Omerta
-- resolves that uuid through codcity_links and stores account_id.
--
-- Names below are unqualified on purpose. This migration sets search_path to
-- public, and record_codcity_match pins the same search_path. That pin is the
-- one schema name that has to stay put: when these tables move into the codcity
-- schema, change the two search_path settings instead of rewriting the objects.
-- anon, authenticated, and service_role are not granted anything.

set search_path = public;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'omerta_app')
     or not exists (select 1 from pg_roles where rolname = 'codcity_app') then
    raise exception 'omerta_app and codcity_app must exist before this migration';
  end if;
  if current_schema() is distinct from 'public' then
    raise exception 'search_path did not resolve to public';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'codcity_links' and column_name = 'account_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'codcity_matches' and column_name = 'account_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'codcity_matches' and column_name = 'match_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'codcity_progress' and column_name = 'account_id'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'codcity_pill_offers' and column_name = 'pill_id'
  ) then
    raise exception 'expected codcity_links.account_id, codcity_matches(account_id, match_id), codcity_progress.account_id, and codcity_pill_offers.pill_id';
  end if;
end $$;

-- One row per account and match. The live primary key already enforces this.
-- Delete extras first so adding the constraint still works where that key is absent.
delete from codcity_matches as match
where match.ctid in (
  select ranked.ctid from (
    select ctid, row_number() over (partition by account_id, match_id order by created_at, ctid) as n
    from codcity_matches
  ) as ranked
  where ranked.n > 1
);

do $$
declare
  rel oid := 'codcity_matches'::regclass;
  account_att int2;
  match_att int2;
begin
  select attnum into account_att from pg_attribute
  where attrelid = rel and attname = 'account_id' and not attisdropped;
  select attnum into match_att from pg_attribute
  where attrelid = rel and attname = 'match_id' and not attisdropped;
  if exists (
    select 1 from pg_constraint
    where conrelid = rel and contype in ('p', 'u') and conkey = array[account_att, match_att]::int2[]
  ) then
    return;
  end if;
  alter table codcity_matches
    add constraint codcity_matches_account_id_match_id_key unique (account_id, match_id);
end $$;

alter table codcity_matches
  add column if not exists headshots integer not null default 0,
  add column if not exists objectives integer not null default 0,
  add column if not exists rounds integer not null default 0,
  add column if not exists killstreak_xp integer not null default 0,
  add column if not exists training boolean not null default false,
  add column if not exists weapon_kills jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_matches_weapon_kills_check' and conrelid = 'codcity_matches'::regclass
  ) then
    -- Shape and size only. Omerta checks each weapon id against the catalog.
    alter table codcity_matches
      add constraint codcity_matches_weapon_kills_check
      check (jsonb_typeof(weapon_kills) = 'object' and pg_column_size(weapon_kills) < 8192);
  end if;
end $$;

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
  xp integer not null default 0 check (xp >= 0),
  kills integer not null default 0 check (kills >= 0),
  updated_at timestamptz not null default now(),
  primary key (account_id, weapon_id)
);

create table if not exists codcity_challenge_progress (
  account_id text not null,
  challenge_id text not null,
  progress integer not null default 0 check (progress >= 0),
  updated_at timestamptz not null default now(),
  primary key (account_id, challenge_id)
);

create table if not exists codcity_unlocks (
  account_id text not null,
  kind text not null check (kind in ('card', 'emblem', 'camo', 'attachment')),
  item_id text not null,
  source text not null default '',
  unlocked_at timestamptz not null default now(),
  primary key (account_id, kind, item_id)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'codcity_weapon_progress_account_id_fkey') then
    alter table codcity_weapon_progress
      add constraint codcity_weapon_progress_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_challenge_progress_account_id_fkey') then
    alter table codcity_challenge_progress
      add constraint codcity_challenge_progress_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'codcity_unlocks_account_id_fkey') then
    alter table codcity_unlocks
      add constraint codcity_unlocks_account_id_fkey
      foreign key (account_id) references codcity_links (account_id) on delete cascade;
  end if;
end $$;

alter table codcity_weapon_progress enable row level security;
alter table codcity_challenge_progress enable row level security;
alter table codcity_unlocks enable row level security;

grant select, insert, update, delete on codcity_weapon_progress to omerta_app, codcity_app;
grant select, insert, update, delete on codcity_challenge_progress to omerta_app, codcity_app;
grant select, insert, update, delete on codcity_unlocks to omerta_app, codcity_app;

-- Returns true only when this call inserted the match. A retry inserts nothing
-- and leaves the lifetime counters unchanged. best_zombie_round moves only upward.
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
set search_path = public
as $$
declare
  inserted boolean;
begin
  insert into codcity_matches (
    account_id, match_id, mode, map, result, score, kills, deaths, assists,
    headshots, objectives, rounds, killstreak_xp, xp, duration_seconds, played_at,
    training, weapon_kills
  ) values (
    p_account_id, p_match_id, p_mode, coalesce(p_map, ''), p_result,
    coalesce(p_score, 0), coalesce(p_kills, 0), coalesce(p_deaths, 0), coalesce(p_assists, 0),
    coalesce(p_headshots, 0), coalesce(p_objectives, 0), coalesce(p_rounds, 0), coalesce(p_killstreak_xp, 0),
    coalesce(p_xp, 0), coalesce(p_duration_seconds, 0), coalesce(p_played_at, now()),
    coalesce(p_training, false), coalesce(p_weapon_kills, '{}'::jsonb)
  )
  on conflict (account_id, match_id) do nothing
  returning true into inserted;

  if inserted is not true then
    return false;
  end if;

  insert into codcity_progress as progress (
    account_id, matches, kills, deaths, assists, wins, headshots, objectives, best_zombie_round, xp
  ) values (
    p_account_id,
    1,
    greatest(coalesce(p_kills, 0), 0),
    greatest(coalesce(p_deaths, 0), 0),
    greatest(coalesce(p_assists, 0), 0),
    case when p_result = 'win' then 1 else 0 end,
    greatest(coalesce(p_headshots, 0), 0),
    greatest(coalesce(p_objectives, 0), 0),
    case when p_mode in ('zombies', 'survival') then greatest(coalesce(p_rounds, 0), 0) else 0 end,
    greatest(coalesce(p_xp, 0), 0)
  )
  on conflict (account_id) do update set
    matches = progress.matches + 1,
    kills = progress.kills + excluded.kills,
    deaths = progress.deaths + excluded.deaths,
    assists = progress.assists + excluded.assists,
    wins = progress.wins + excluded.wins,
    headshots = progress.headshots + excluded.headshots,
    objectives = progress.objectives + excluded.objectives,
    best_zombie_round = greatest(progress.best_zombie_round, excluded.best_zombie_round),
    xp = progress.xp + excluded.xp,
    updated_at = now();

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
) to omerta_app, codcity_app;

-- PiLL allowlist. The old pill_id check is replaced by a foreign key.
create table if not exists codcity_pills (
  id text primary key
);

insert into codcity_pills (id) values
  ('mint-condition'),
  ('quick-fix'),
  ('overtime'),
  ('pocket-reserve'),
  ('board-certified'),
  ('second-wind'),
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

-- Any offer already stored has to satisfy the foreign key. The catalog seed is
-- the list Omerta should keep using; rows copied here are only so the key can be added.
insert into codcity_pills (id)
select distinct offer.pill_id
from codcity_pill_offers as offer
where offer.pill_id is not null
on conflict (id) do nothing;

alter table codcity_pill_offers drop constraint if exists codcity_pill_offers_pill_id_check;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'codcity_pill_offers_pill_id_fkey' and conrelid = 'codcity_pill_offers'::regclass
  ) then
    alter table codcity_pill_offers
      add constraint codcity_pill_offers_pill_id_fkey
      foreign key (pill_id) references codcity_pills (id);
  end if;
end $$;

alter table codcity_pills enable row level security;
grant select on codcity_pills to omerta_app, codcity_app;
