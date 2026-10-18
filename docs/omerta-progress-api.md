# Omerta match progress

cod.city does not write account XP. `awardCodcityMatchProgress` in Omerta is
the writer.

The per-match record and the daily cap window are `codcity_matches.recorded_at`.
`supabase/migrations/20261018044000_codcity_match_progression.sql` adds that
column and the index on `(account_id, recorded_at)`. It does not define
`record_codcity_match`. Apply and mirror that file from crabcoin-api, not
from a cod.city deploy.

`codcity_match_awards` is a dependency, not a table this pull request
creates. Vlad owns it and creates it in crabcoin-api's migrations, alongside
`awardCodcityMatchProgress`.

Omerta at `4ebd90e` does not yet serve
`GET /api/integrations/codcity/eligibility/:link`,
`GET /api/integrations/codcity/progress/:link`, or
`GET /api/private/access-role/:steamid64`. cod.city treats only HTTP 404 on
those routes as "not deployed" and keeps the previous behaviour (issue the
ticket, leave career on the locker level, use `CODCITY_ADMIN_ACCOUNT_IDS`
for the admin role). Any other error stays fail-closed.

## Award time

The daily window is the UTC day of `codcity_matches.recorded_at`, which is
`now()` when that match row is inserted. Do not sum `played_at`. A backdated
`played_at` must not open another 50,000.

`played_at` older than 1 hour is rejected. `played_at` more than 5 minutes
in the future is rejected. A value inside that window is stored as
`least(played_at, now())`. Null `played_at` is stored as `now()`.

## Caps

cod.city submits an award only when the match worker's own simulation
measured the match. The browser does not send stats that award XP. Local
play, Combat Training, bot lobbies, and progression tickets are not
submitted. Training, local, and bot matches award 0 XP, pending Alyx's
confirmation via Vlad. A row with `training` true awards 0 XP. It does not
select another cap.

| Source | Per-kill rate | Daily account XP |
| --- | --- | --- |
| Match-worker simulation, TDM or FFA | 50 | 50,000 |
| Match-worker simulation, any other mode | 10 | 50,000 |
| Browser, local, bot, or Combat Training | not submitted | 0 |

The 50,000 cap is defense in depth on top of the simulation. Sum it over the
UTC day of `codcity_matches.recorded_at`, not `played_at`. The match is still stored when
the cap is already spent; `xp` on that row is clamped to the remainder,
including 0. Clamp under an advisory lock on the account so two awards
cannot both read the same remainder.

Kills, deaths, headshots, assists, objectives, and rounds award XP only when
the simulation measured that counter. A counter it does not track is omitted
and adds nothing. The current dedicated simulation measures kills, deaths,
headshots, duration, and (zombies only) completed rounds. It does not
measure objectives or assists, so those add nothing. Duration caps the
match total at 8 XP per second, up to 2,500, and is not itself an XP grant.
Killstreak XP and weapon-kill maps are not simulation counters and stay 0.

## `codcity_match_awards` (dependency)

This repository does not create `codcity_match_awards`. Vlad owns that
ledger and creates it in crabcoin-api's migrations, alongside
`awardCodcityMatchProgress`. The per-match record and the cap window added
here are `codcity_matches.recorded_at`.

Expected shape of Vlad's ledger, one row per awarded match:

| Column | Use |
| --- | --- |
| `account_id` | `codcity_links.account_id` |
| `match_id` | match id cod.city already dedupes |
| `xp` | clamped award |
| `training` | awards 0 XP. Training, local, and bot matches award 0, pending Alyx's confirmation via Vlad |
| `played_at` | client clock, after the 1 hour / 5 minute check |
| `recorded_at` | `now()` at insert on the match row. The cap window is `codcity_matches.recorded_at` |

Primary key `(account_id, match_id)`. Insert `on conflict do nothing` and
do not add XP again. The daily sum reads `codcity_matches.recorded_at`, the
column this migration adds, not a 5,000 training cap.

The signed worker report is the only account-XP submission. It carries the
simulation's counters. `POST /api/matches/complete` from the browser sends a
match id and does not carry awarding stats. Development coverage
(`eligible` false) is not an account-XP match.
