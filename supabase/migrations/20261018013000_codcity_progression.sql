-- Database changes for review. Do not apply until the web/business team approves.
-- This is the Omerta Chat Supabase project, not a database cod.city connects to.
-- Omerta's server writes with the service role after it checks X-CodCity-Key.
-- Players are Omerta link ids. There is no auth.uid() policy on purpose: these
-- rows are not owned by a Supabase Auth user.

alter table public.codcity_progress
  add column if not exists matches integer not null default 0,
  add column if not exists kills integer not null default 0,
  add column if not exists deaths integer not null default 0,
  add column if not exists assists integer not null default 0,
  add column if not exists wins integer not null default 0,
  add column if not exists headshots integer not null default 0,
  add column if not exists objectives integer not null default 0,
  add column if not exists best_zombie_round integer not null default 0;

alter table public.codcity_matches
  add column if not exists headshots integer not null default 0,
  add column if not exists objectives integer not null default 0,
  add column if not exists killstreak_xp integer not null default 0,
  add column if not exists training boolean not null default false,
  add column if not exists weapon_kills jsonb not null default '{}'::jsonb;

create table if not exists public.codcity_weapon_progress (
  link_id uuid not null,
  weapon_id text not null,
  xp integer not null default 0 check (xp >= 0),
  kills integer not null default 0 check (kills >= 0),
  updated_at timestamptz not null default now(),
  primary key (link_id, weapon_id)
);

create table if not exists public.codcity_challenge_progress (
  link_id uuid not null,
  challenge_id text not null,
  progress integer not null default 0 check (progress >= 0),
  completed_at timestamptz,
  primary key (link_id, challenge_id)
);

create table if not exists public.codcity_unlocks (
  link_id uuid not null,
  kind text not null check (kind in ('card', 'emblem', 'camo', 'attachment')),
  item_id text not null,
  source text not null default '',
  unlocked_at timestamptz not null default now(),
  primary key (link_id, kind, item_id)
);

alter table public.codcity_weapon_progress enable row level security;
alter table public.codcity_challenge_progress enable row level security;
alter table public.codcity_unlocks enable row level security;

revoke all on table public.codcity_weapon_progress from anon, authenticated;
revoke all on table public.codcity_challenge_progress from anon, authenticated;
revoke all on table public.codcity_unlocks from anon, authenticated;
grant select, insert, update, delete on table public.codcity_weapon_progress to service_role;
grant select, insert, update, delete on table public.codcity_challenge_progress to service_role;
grant select, insert, update, delete on table public.codcity_unlocks to service_role;

-- No policies. anon and authenticated see nothing. service_role bypasses RLS.
-- Confirm link_id / match_id column names on the live tables before applying.
-- Omerta should treat (link_id, match_id) as idempotent when it stores a match.
