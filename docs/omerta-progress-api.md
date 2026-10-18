# Omerta match progress

cod.city does not write account XP. A match server signs one roster report.
Omerta verifies the signature and `awardCodcityMatchProgress` computes XP.
The report has no `xp` field.

`codcity_match_awards` already exists (migration `20261009070000`:
`account_id`, `match_id`, `awarded_at`). The daily cap windows on
`awarded_at`. Do not window on `codcity_matches.recorded_at`: Omerta trims
`codcity_matches` to 200 rows. Omerta will `ALTER` the ledger to add
`xp int` and `training bool`. This pull request does not create that ledger
and does not define `record_codcity_match`.

`supabase/migrations/20261018044000_codcity_match_progression.sql` is the
career tables, the pill seed, and `recorded_at` on `codcity_matches`. Apply
it from crabcoin-api, not from a cod.city deploy, as one transaction:

```
psql -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261018044000_codcity_match_progression.sql
```

This branch contains #34's commits, including
`supabase/migrations/20261018043000_codcity_pill_cleanup.sql`. Merging #35
also merges that work.

Omerta does not yet serve
`GET /api/integrations/codcity/eligibility/:link`,
`GET /api/integrations/codcity/progress/:link`, or
`GET /api/integrations/codcity/access-role/:link`. cod.city treats only HTTP
404 on those routes as "not deployed". A 404 on eligibility still issues the
ticket. That lets everyone through, including a banned account, until the
route exists. Public match servers stay off until Omerta ships eligibility.
Any other error stays fail-closed. Match admin never calls `/api/private/*`.

## Award time

The daily window is the UTC day of `codcity_match_awards.awarded_at`. Do not
sum `played_at` and do not sum `codcity_matches.recorded_at`. A backdated
`played_at` must not open another 50,000.

`played_at` older than 1 hour is rejected. `played_at` more than 5 minutes
in the future is rejected. A value inside that window is stored as
`least(played_at, now())`. Null `played_at` is stored as `now()`.

## Caps

cod.city submits one signed roster when the match worker's own simulation
measured the match. The browser does not send stats that award XP. Local
play, Combat Training, bot lobbies, and progression tickets are not
submitted. Training, local, and bot matches award 0 XP. A row with
`training` true awards 0 XP. It does not select another cap. Two linked
accounts in a future team match can farm each other; the 50,000 cap is the
bound until a roster check requires distinct Steam ids.

| Source | Per-kill rate | Daily account XP |
| --- | --- | --- |
| Match-worker simulation, TDM or FFA | 50 | 50,000 |
| Match-worker simulation, any other mode | 10 | 50,000 |
| Browser, local, bot, or Combat Training | not submitted | 0 |

The 50,000 cap is defense in depth on top of the simulation. Sum it over the
UTC day of `codcity_match_awards.awarded_at`, not `played_at` and not
`codcity_matches.recorded_at`. The match is still stored when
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

The ledger already exists (`20261009070000`) with `account_id`, `match_id`,
and `awarded_at`. The cap window is `awarded_at`. Omerta alters it to add
`xp` and `training`. This file does not create the table.

| Column | Use |
| --- | --- |
| `account_id` | `codcity_links.account_id` |
| `match_id` | match id |
| `awarded_at` | `now()` when the award row is inserted. The cap window is this column |
| `xp` | added by Omerta. Clamped award. Not sent by cod.city |
| `training` | added by Omerta. Awards 0 XP. Training, local, and bot matches award 0 |

Primary key `(account_id, match_id)`. Insert `on conflict do nothing` and
do not add XP again. The daily sum reads `awarded_at`, not a 5,000 training
cap and not `codcity_matches.recorded_at`.

## Match report v1

The worker signs one JSON body per match with Ed25519
(`CODCITY_MATCH_SIGNING_KEY`, PKCS8 base64, and
`CODCITY_MATCH_SIGNING_KEY_ID` like `alpha:2026-10`). The canonical string
binds the method, the path `/api/integrations/codcity/match-reports`, the
timestamp, the nonce, the key id, and the lowercase hex SHA-256 of the raw
body bytes. Replay protection is Omerta's nonce table. The body has no `xp`
field. The web service relays those bytes and the four headers
(`X-Codcity-Key-Id`, `X-Codcity-Timestamp`, `X-Codcity-Nonce`,
`X-Codcity-Signature`) unchanged. It accepts a report only when every
`link_id` spent a match ticket for that server during that match. The
signing key is never a header. The HMAC proxy key is only for worker-to-web
admin, presence, and ticket consume.

`POST /api/matches/complete` from the browser sends a match id and does not
carry awarding stats. Development coverage (`eligible` false) is not an
account-XP match. In-game bans are posted to
`POST /api/integrations/codcity/bans` and also kept in memory for 15 minutes,
including at ticket issue. Admin audit rows are posted to
`POST /api/integrations/codcity/audit` (Omerta calls `core.audit('codcity', ...)`)
and still written to the console. Match admin is granted only when
`GET /api/integrations/codcity/access-role/:link` returns `allowed: true`
and `role` is `owner` or `admin`. Owner outranks admin. Anything else denies.
