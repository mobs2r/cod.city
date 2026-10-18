# Omerta match progress

cod.city does not write account XP. `awardCodcityMatchProgress` in Omerta is
the writer. `supabase/migrations/20261018044000_codcity_match_progression.sql`
does not define `record_codcity_match`. It adds `codcity_matches.recorded_at`
and the index on `(account_id, recorded_at)` so this writer has a column.
Apply and mirror that file from crabcoin-api, not from a cod.city deploy.

Omerta at `4ebd90e` does not yet serve
`GET /api/integrations/codcity/eligibility/:link`,
`GET /api/integrations/codcity/progress/:link`, or
`GET /api/private/access-role/:steamid64`. cod.city treats only HTTP 404 on
those routes as "not deployed" and keeps the previous behaviour (issue the
ticket, leave career on the locker level, use `CODCITY_ADMIN_ACCOUNT_IDS`
for the admin role). Any other error stays fail-closed.

## Award time

The daily window is the UTC day of `recorded_at`, which is `now()` when the
award row is inserted. Do not sum `played_at`. A backdated `played_at` must
not open another 50,000.

`played_at` older than 1 hour is rejected. `played_at` more than 5 minutes
in the future is rejected. A value inside that window is stored as
`least(played_at, now())`. Null `played_at` is stored as `now()`.

## Caps

cod.city submits an award only when the match worker's own simulation
measured the match. The browser does not send stats that award XP. Local
play, Combat Training, bot lobbies, and progression tickets are not
submitted. A row with `training` true awards 0 XP.

| Source | Per-kill rate | Daily account XP |
| --- | --- | --- |
| Match-worker simulation, TDM or FFA | 50 | 50,000 |
| Match-worker simulation, any other mode | 10 | 50,000 |
| Browser, local, bot, or Combat Training | not submitted | 0 |

The 50,000 cap is defense in depth on top of the simulation. Sum it over the
UTC day of `recorded_at`, not `played_at`. The match is still stored when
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

## `codcity_match_awards`

One row per awarded match, written by `awardCodcityMatchProgress`:

| Column | Use |
| --- | --- |
| `account_id` | `codcity_links.account_id` |
| `match_id` | match id cod.city already dedupes |
| `xp` | clamped award |
| `training` | must award 0. cod.city does not send these rows |
| `played_at` | client clock, after the 1 hour / 5 minute check |
| `recorded_at` | `now()` at insert. This is the cap window. |

Primary key `(account_id, match_id)`. Insert `on conflict do nothing` and
do not add XP again. Index `(account_id, recorded_at)` for the daily sum.
The same rules apply if the award is stored on `codcity_matches` instead of
a separate ledger: the cap still reads `recorded_at`, and `training`
selects the 5,000 cap.

The signed worker report is the only account-XP submission. It carries the
simulation's counters. `POST /api/matches/complete` from the browser sends a
match id and does not carry awarding stats. Development coverage
(`eligible` false) is not an account-XP match.
