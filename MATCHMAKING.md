# Matchmaking, lobby and match relay protocol

Server: `server.mjs` + `runtime/matchmaking.mjs` + `runtime/websocket.mjs`.
Endpoint: WebSocket at `/api/matchmaking`, JSON text messages.

## Connection rules

- The browser opens `/api/matchmaking` on the site it loaded (`cod.city` or
  `www.cod.city`). When `CODCITY_MATCH_URL` or `CODCITY_MATCH_INTERNAL_URL` is
  set on the web service, that process proxies the socket to one match worker
  and sends the match ticket itself. Prefer the private address
  `http://cod-city-match.railway.internal:<PORT>` so the hop stays on Railway's
  network. The worker sets `CODCITY_MATCH_SERVICE=1` and the same
  `CODCITY_MATCH_TICKET_KEY`. It accepts the proxy via `X-CodCity-Key`
  using `CODCITY_MATCH_PROXY_KEY` (or `CODCITY_MATCH_SERVER_KEY` for this
  server). The ticket key is not that header. The worker must not have
  `CODCITY_API_SECRET`.
- Named servers (`CODCITY_MATCH_SERVERS`) are joined from the console with
  `connect <name or host>`. `servers` prints the configured list. The browser
  then opens that server's own `/api/matchmaking` socket. The worker checks
  `Origin` against `CODCITY_MATCH_ORIGINS`. For the public five, set
  `https://cod.city`, `https://www.cod.city`, and
  `https://alpha.cod.city` through `https://echo.cod.city`. The list is
  configuration, not a hardcoded allow set. Loopback still requires a
  loopback origin. Anything else gets `403` with a short reason.
- Set the same `CODCITY_SERVER_NAME` on a proxied worker and on the web
  service. If the web service leaves it unset, tickets for that single proxy
  are named `match`, so the worker's name must be `match`. A direct `connect`
  uses the directory name (`alpha`, and so on).
- Client frames must be masked text frames; at most 4096 bytes per message and
  240 messages per second, otherwise the socket closes (1009/1008). Every
  message is validated; unknown types are ignored.
- Online play needs a verified Illicit identity (Steam, Xbox, PSN). Until the
  trusted session exchange exists, non-loopback clients receive one `state`
  with `signInRequired: true` and the note to sign in, then close `4401`.
- The loopback developer (dev unlock) can play locally; searching alone for
  6 s fills a lobby with bots (`test: true`).
- The socket only carries JSON; it never carries or serves asset data.

## Client to server

| Message | Meaning |
| --- | --- |
| `{type:"search", playlist:{id, teams}, profile:{name, clan, level}}` | Join the queue. `id`: `tdm`, `ffa`, `director`. Names are sanitized (24 chars), clan 6 chars, level 0..1000. |
| `{type:"cancel"}` | Leave the queue while searching. |
| `{type:"leave"}` | Leave the lobby or match. |
| `{type:"authenticate", ticket}` | First message on a match worker. The ticket is single-use. |
| `{type:"relay", kind, data}` | In-match message (only once the phase is `starting`), see below. |
| `{type:"complete", match_id}` | Does not award account XP. The worker answers `{type:"recorded", ok:false}`. The simulation files its own signed report. |

## Server to client

`{type:"state", ...state}` with

```
{ phase: "idle"|"searching"|"lobby"|"starting",
  playlist: {id, teams} | null,
  players: [{id, name, clan, level, team: "a"|"b"|null, you, host, role}],
  need, max, elapsed, countdown, map: {id, name} | null, note, test,
  matchId?, signInRequired?, thirdPersonAllowed? }
```

- `elapsed`: search seconds; `countdown`: lobby seconds or `null`. Both tick
  once per second.
- `need`: players still needed to start (playlist minimum minus members).
- Lobby countdown is 15 s once the minimum is reached and a map is chosen.
  `map` comes from the rotation of **ready** multiplayer maps
  (`build/multiplayer-maps.json`, entries with `ready: true`). With no ready
  map the lobby waits (`countdown: null`, note "Waiting for a ready
  multiplayer map").
- At `starting`, every member gets the same `matchId`; the menu then calls
  `launchMode('multiplayer')` if `launchAvailability` allows it.
- The earliest searcher hosts. Teams alternate `a`/`b` for team playlists.
- `thirdPersonAllowed` is `false` for every public queue and every ranked
  search, including when the client sends `thirdPerson`, `camera`, or `eye`
  on a relay. Those fields are removed before the message is forwarded.
  A process that is not a public queue (`publicQueue` false) and has the
  admin cvar `sv_thirdperson 1` sends `true`. That flag only permits the
  local over-the-shoulder camera. It does not add entities, and shots stay
  on the player's eye.

## Extensions (additional optional fields; nothing renamed)

| Field / message | Purpose |
| --- | --- |
| `players[].role` | `"player"`, or `"director"` for the DiRECTOR playlist (the host directs). |
| `state.matchId` | Present from `starting`; identifies the in-match relay. |
| `state.signInRequired` | Online play refused until the player signs in with Illicit. |
| `state.thirdPersonAllowed` | Whether this server permits the third-person camera. Always `false` on ranked and public matchmaking. A private or custom server sends `true` only after `sv_thirdperson 1`. |
| `playlist: {id: "director"}` | DiRECTOR: 2..5 players, one director. |
| `{type:"relay"}` both ways | In-match relay on the same socket. |

## In-match relay

Client: `{type:"relay", kind, data}` with `kind` one of `state`, `shot`, `hit`,
`damage`, `kill`, `respawn`, `chat`, or the DiRECTOR kinds below. `data` is a
small JSON object; non-finite numbers become 0 and strings are cut to 64 chars.

Server to the other members of the same match:
`{type:"relay", matchId, from, kind, data, t}`.

Suggested payloads (the game owns their meaning):

| kind | data |
| --- | --- |
| `state` | `{pos:[x,y,z], vel:[x,y,z], yaw, pitch, stance, weapon, ads, firing, health}` at ~20 Hz |
| `shot` | `{weapon, origin:[...], dir:[...]}` |
| `hit` | `{target, weapon, damage, location}` (target = player id) |
| `kill` / `respawn` | `{victim, killer, weapon}` / `{spawn}` |

Game side: the menu's matchmaking client hands the link to the game with
`setMatchNet({matchId, you, players, relay(kind, data), onRelay(fn)})`
(`web/game/match-net.mjs`) when the lobby reaches `starting`, and
`setMatchNet(null)` when the match ends. The multiplayer adapter sends `state`
at 20 Hz and reports `hit`/`kill`/`respawn` (`web/game/mp-net-match.mjs`).

The relay is not authoritative yet: hits are reported by the shooter. A
server-side damage/score authority (and server-owned XP and stats tied to the
Illicit identity) replaces that before public play.

## Dedicated authority work in progress

`runtime/dedicated/` is a headless authority with an input-only browser adapter
and an isolated worker behind `/api/matchmaking`. It is available as an explicitly
enabled **loopback development test**. There is no ranked queue and no skill-based fill. Existing
personal records are not global records.

- `host.mjs` binds a server-selected roster to verified Omerta accounts and
  connection objects. All members must finish loading before the server clock
  starts. The wire accepts only ready/input messages for the assigned match;
  clients cannot choose their player identity, team, weapon stats or outcomes.
- `match.mjs` advances shared Pmove, weapon timing/ammunition, hits, health,
  deaths, respawns and TDM/FFA rules at 60 Hz. The Zombies adapter runs the actual
  existing AI, including its internal round-completion events. Input sequences,
  stale commands, extra packet volume, disconnects and simulation faults are
  handled without turning client reports into scores.
- `native-arena.mjs` mounts local, private Wii inputs for Nuketown and Kino.
  Executables, WASM, zones and entity ranges are checked against the existing
  verification manifests. Resident brush bounds avoid loading graphics and
  avoid tracing every door/board on every movement step. No retail bytes are
  exposed through this interface or added to the repository.
- `standings.mjs` accepts only in-process completed-simulation receipts, never
  JSON posted by a client. It keeps separate TDM/FFA ratings and highest completed
  Zombies rounds grouped by map, party size and party membership. Tied Zombies
  records prefer shorter runs. Results are appended and flushed before becoming
  visible; duplicate receipts do not award twice, including after restart.

`zombies-systems.mjs` composes the existing doors, boards, power, wall buys,
Mystery Box, Pack-a-Punch, perks, cooking/throwing grenades, round refills,
traps, teleporter, self-revive and co-op revive systems on the server. Shared
jobs retain their purchasing/repairing player. Trap exposure is per survivor;
one world tick is not multiplied by party size. Input packets cannot select an
interactable or submit a purchase result. Completed rounds are internal AI events.

`dedicated-adapter.mjs` renders original native world/actor/weapon assets and
server snapshots without instantiating another gameplay inventory, AI or score
recorder. Keyboard, controller and Wii controls use the shared FPS input layer.
The existing match runtime supplies chat and the persistent logo. Dedicated chat
checks the signed account's Omerta emote ownership and server-assigned team.

The native arenas deliberately advertise `competitiveReady: false`. The current
slice still needs prediction/reconciliation, animated player hitboxes, safer MP
respawns, full presentation/cosmetic parity and longer co-op/end-of-match browser
acceptance. Do not flip that flag to publish a ladder. Server-owned inputs alone
are not proof of complete gameplay parity. The dev host's `allowDevelopment`
option permits testing but does not make those results eligible for standings.

Checks (use a D: checkout and D: TEMP/TMP on the development Windows host):

```sh
npm run test:dedicated
npm run check:dedicated
npm run check:dedicated-browser
```

The first runs authority/transport/persistence tests plus Zombies tests using
existing private generated map/weapon metadata. The
second loads the existing private extracts and runs 20 simulated seconds on each
map, checking native collision placement, firing and Zombies spawning without a
browser. It does not open a network listener or publish any records. The browser
check requires Playwright (`PLAYWRIGHT_MODULE` can name an installed module) and
optional `BROWSER_EXECUTABLE`; it starts a disposable loopback server on 4187,
uses synthetic signed QA identities and never submits records. Set
`DEDICATED_MODE=tdm` for a two-browser Nuketown test, otherwise it tests Kino.
`DEDICATED_MENU=1` drives two actual channel menus, captures mouse controls and
checks the shared chat/wordmark; `DEDICATED_UNTIL_END=1` waits for defeat rather
than stopping after ten seconds. `node tools/check-dedicated-survival.mjs`
tests an unattended native defeat and the resulting process-local receipt;
`DEDICATED_FIGHT=1` instead uses a controls-only test bot to clear one wave,
then verifies round two, defeat and the completed-round count in that receipt.
`DEDICATED_SCREENSHOT` optionally names a screenshot path. Keep TEMP/TMP on D:.

To manually test with a real Omerta session, set `CODCITY_DEDICATED_TEST=1` on a
loopback bind, visit `/?dedicated=1`, then Find Match or Zombies Co-op. No display
name/dev-account bypass grants a dedicated identity. Only Nuketown TDM/FFA and
Kino are mounted. The preview supports one running match per instance; it does
not silently fall back to the browser-hosted relay or bots. Zombies Co-op waits
for two verified players by default. Protocol tests can request `partySize=1..4`;
the queue waits for exactly that many players and groups party sizes separately.
An invite-only party reservation UI remains to be added.

`GET /api/competitive` reports readiness without secrets. `GET /api/leaderboards`
accepts `mode=tdm|ffa|zombies`, `map=zombie_theater`, `partySize=1..4`, `limit=1..100`.
It reads the worker's persisted standings, never browser saves. The Ranked and
Verified Zombies overlays display these boards, or an explicit unavailable
message. `CODCITY_STANDINGS_DIRECTORY` must point outside the public web root to
an absolute persistent volume. Dev runs remain ineligible even with that set.

Deployment work remaining: mount private game data and
a persistent standings volume, and validate complete matches end to end before
unlocking competitive queues. The journal is single-writer, not multi-replica
storage; a second writer is rejected by an exclusive `standings.lock`. After a
crash, preserve/inspect the journal and confirm the old process is dead before
manually removing that lock. Truncated/corrupt journals fail closed, never reset
silently. Horizontal scaling needs a transactional shared store instead.

## DiRECTOR placement channel (host-authoritative)

Same socket (`/api/matchmaking`), same `{type:"relay"}` envelope, only inside a
started match of the `director` playlist (dropped in any other playlist).
Implementation: `runtime/matchmaking.mjs` (`DIRECTOR_KINDS`,
`validateDirectorMessage`). The director's client only *requests*; the host
runs the AI module (`createAI(world)`), decides, spawns and answers. In the
current lobby assignment the earliest searcher is both host and director, so
requests loop back to the director's own client; the routing stays correct if
the roles are ever split.

| kind | sender (server-enforced) | delivered to | data |
| --- | --- | --- | --- |
| `director_place` | role `director` | host only | `{req, kind, classname, origin:[x,y,z], yaw, cost}` |
| `director_cancel` | role `director` | host only | `{req}` |
| `director_result` | host | every other member | `{req, ok:true, handle, cost?, budget?:{points}}` or `{req, ok:false, reason}` |
| `director_budget` | host | every other member | `{points, income, max}` |

Field rules (anything else is dropped; unknown fields are stripped):

- `req`: request id chosen by the director, `^[A-Za-z0-9_-]{1,16}$`; the result echoes it.
- `kind`: `zombie`, `soldier`, `juggernaut`, `dog`, `chopper`, `trap`, `mysterybox`.
- `classname`: spawner/script classname, `^[a-z0-9_]{1,48}$` (e.g. `actor_zombie`).
- `origin`: three finite numbers, each within ±65536. `yaw`: finite degrees, normalized to [0, 360).
- `cost`: integer 0..100000 (what the director's UI expects to pay; the host decides).
- `handle`: the spawned actor handle id (integer ≥ 1) on success.
- `reason`: `budget`, `invalid_position`, `cooldown`, `limit`, `unknown_kind`, `not_ready`, `cancelled`, `invalid`.
- Budget: the host owns the director's points. `director_budget {points, income, max}`
  (points now, points per second, cap) is broadcast whenever it changes; every
  `director_result` may carry `budget:{points}` after the spend.

A malformed `director_place` from the director is answered by the server to the
director alone: `{type:"relay", from:"server", kind:"director_result",
data:{req, ok:false, reason:"invalid"}}`.

## Playlists

| id | name | teams | min | max |
| --- | --- | --- | --- | --- |
| `tdm` | Team Deathmatch | yes | 2 | 10 |
| `ffa` | Free-for-All | no | 2 | 10 |
| `director` | DiRECTOR | no | 2 | 5 (1 director) |
| `zombies` | Zombies Co-op (Kino der Toten; map fixed to `zombie_theater`) | no | 2 | 4 |
| `survival_coop` | Survival Co-op (map from the ready rotation) | no | 2 | 2 |

Co-op playlists never fill with bots (a test lobby needs a second real client).

## Co-op channel (host-authoritative AI)

Same `{type:"relay"}` envelope, only inside a started match of a co-op playlist
(dropped elsewhere). Implementation: `runtime/matchmaking.mjs` (`COOP_KINDS`),
game side `web/game/coop-session.mjs` (shared by Kino and Survival) and
`web/game/kino-coop.mjs`.

| kind | sender (server-enforced) | delivered to | data |
| --- | --- | --- | --- |
| `zsnap` | host | every other member | one part of `ai.snapshot()`: `{seq, part, parts, t, round, phase, actors:[…]}` (parts stay under 4 KB), ~10 Hz |
| `points` | host | every other member | `{to, points, reason}`: points a client's hits earned (the client adds them to its own score) |
| `zhit` | any client | host only | `{request, handle, amount, weapon, hitLocation, mod, point}`: a client's bullet on host actor `handle`, applied with the shooter's `playerId`; `request` increases per client |
| `zresult` | host | every other member | `{to, request, accepted, killed}`: hit confirmation for the requesting client; duplicates, unknown requests and previous-match requests are ignored |
| `coop` | anyone | every other member | `{e, …}` world events: `damage` (the host AI hit a client), `revive`, `use` (door/power/trap/teleporter replay), `box_spin` / `box_take` / `box_order`, `board` (window tear/rebuild), `restart` (host) |

Player state rides on `state` at 20 Hz with the co-op fields `downed`, `out`
(bled out, spectating) and `points`. Strings are cut to 64 characters.

Hit receipts drive local hit markers and the local preview after-action report.
They do not grant Illicit currency or account-authoritative XP. Pending hit
requests are cleared on restart. Completed rounds are taken from host snapshots,
not from merely reaching a round or dying in it.

### After-action appearance

`appearance` relays only between members of a started match, in numbered chunks
of at most 900 characters / 40 parts. The receiver keeps the roster identity,
normalizes cosmetics, and ignores strangers and older snapshots. Packets contain
presentation only, never permissions, account verification, XP or currency.
The favorite weapon is the longest-carried weapon (remote time is observed from
player-state packets); missing peer appearances are shown as unavailable rather
than invented. The report pages the full roster four models at a time.

Name style accepts bounded font names and hex colors, but Omerta authenticated
profile exchange, custom font loading and avatar publishing are not connected.
Local style metadata must not be represented as an authenticated Omerta profile.

The emblem editor saves a versioned `cod.city.emblem` JSON project including layer
order, transforms, names, locks, color, opacity and playercard. Native artwork is
referenced by catalog ID and needs the corresponding asset pack when reopening.
PNG and SVG exports embed any artwork and are portable images, not project files.

## In-match text chat

`Y` opens all-chat; `U` opens team-chat. Enter sends, Escape closes and returns
control. Combat continues while typing. The shared match runtime mounts the same
mint chat and persistent pearl/mint wordmark in every engine adapter.

The `chat` relay accepts only `{channel: 'all'|'team', text}` (240 characters).
The server supplies the sender name, filters recipients by the actual team or
Director/survivor role, echoes accepted messages to the sender and rate-limits
sends. Free-for-all team chat is private to the sender; co-op teammates share it.

`GET /api/account/emotes` resolves the signed Omerta account through
`/api/integrations/codcity/emotes/:linkId`. Omerta checks the active link and
linked Steam identity, refreshes stale backpack data and returns its full Steam
library. Cod.City caches that result for 60 seconds and verifies each token
before relaying it. Client-supplied entitlement lists and image URLs are ignored.
The picker pages rendered images without truncating search results. Local dev
identity alone never grants Steam emotes. Ownership follows Omerta's last
successful inventory sync, including its retained-cache behavior on Steam errors.

## Named match servers, tickets, and reports

Nothing in this section creates Railway services, DNS records, or database
rows. Operators set the variables and apply the migration from crabcoin-api.

The web service holds `CODCITY_API_SECRET` (Omerta and the session cookie),
`CODCITY_MATCH_TICKET_KEY` (the ticket token only), and `CODCITY_MATCH_PROXY_KEY`
(the `X-CodCity-Key` proxy bearer, and the HMAC for admin, presence, and
ticket consume). Match reports are not signed with that key. Each worker
holds `CODCITY_MATCH_SIGNING_KEY` (Ed25519 PKCS8, base64) and
`CODCITY_MATCH_SIGNING_KEY_ID` (`alpha:2026-10`). That private key is never
sent as a header. `CODCITY_PROGRESSION_SECRET` is unused and is not required.
A match worker gets the ticket key and either the proxy key or
`CODCITY_MATCH_SERVER_KEY`. Missing match keys, a missing signing key, or
`CODCITY_API_SECRET` on a worker do not stop the process. Startup logs
`MATCH SERVERS DISABLED` and turns match servers, tickets, and reporting
off. The rest of the site keeps running. When `CODCITY_MATCH_SERVERS` lists
more than one server, every name needs its own entry in
`CODCITY_MATCH_SERVER_KEYS`, or those servers stay off. None of these
values are set by this repository.

`CODCITY_MATCH_SERVER_KEYS` on the web service is a comma list of
`name=secret`. A listed server accepts only that secret, not the shared
proxy key. The worker for that name sets the same secret as
`CODCITY_MATCH_SERVER_KEY`.

Issuing a match ticket calls
`GET /api/integrations/codcity/eligibility/:link_id` on Omerta. That handler
must use `core.resolve_account('omerta', account_id)` and
`core.is_globally_banned`. `{linked:true, banned:false}` is the only pass.
Omerta at `4ebd90e` does not serve this route, or
`GET /api/integrations/codcity/progress/:link`, or
`GET /api/integrations/codcity/access-role/:link`. Only an HTTP 404 means
the route is not deployed yet: career stays on the locker level. A 404,
error, or timeout from access-role denies admin for everyone, including the
owner. Public match tickets are a
separate switch. `CODCITY_PUBLIC_MATCH` unset refuses them. Set to `1`, an
eligibility 404 denies that account, and the server still refuses public
match tickets until a probe of the eligibility route answers 200 or 403.
Any other error keeps the current failure.
The session cookie lasts 30 days
and cannot be revoked on its own. The in-memory ban set is still checked
at ticket issue.

Match tickets last 60 seconds. One open ticket per account lives in an
in-process Map on the web process; a new ticket replaces the previous one,
and the worker spends it by posting the raw body to
`POST /api/internal/tickets/consume`. The HMAC uses the proxy key and binds
the method, the path, and the SHA-256 of the raw body bytes.
A restart drops every open ticket, and the player has to ask for a new one.
A second web instance does not share that Map, so single-use and the
one-open-ticket rule both break. Move ticket state into the database before
running more than one web process. The daily XP cap is not a substitute for
that.

Account XP comes only from the match worker's simulation. The browser's
`complete` message and `POST /api/matches/complete` do not carry stats that
award XP. Local, Combat Training, and bot matches award none, because this
relay does not simulate them. The progression-ticket functions return null.
The dedicated simulation sends one v1 roster report (kills, deaths,
headshots, duration, and zombie rounds) with no `xp` field. One to ten
players. The worker signs it with Ed25519. The nonce is 22 to 43 characters.
Zombies, co-op, and a match with no winner use result `completed`. An FFA
`winner` is that player's `link_id`, not the sim's internal player id. The
web verifies the Ed25519 signature with `CODCITY_MATCH_SIGNING_PUBKEYS`
and a worker HMAC on `x-codcity-relay-ts`, `x-codcity-relay-nonce`, and
`x-codcity-relay-signature` before it touches ticket rows. It then relays
the exact bytes and the four `X-Codcity-*` headers to
`/api/integrations/codcity/match-reports`. The spend's match id is committed
only after Omerta returns 2xx. A definite 400, 401, or 422 releases that
server's reservation. A timeout, a 5xx, or any other non-2xx leaves the rows
pending, so the same match id can be retried. Objectives and assists are not on that
simulation, so they are omitted. Development coverage (`eligible` false),
training, and bot matches are not reported. A signing key without
`CODCITY_SERVER_NAME` disables reporting. The key must be Ed25519.
The daily cap in `docs/omerta-progress-api.md` is defense in depth.
`awardCodcityMatchProgress` in Omerta is the writer and computes XP. This
repository does not define `record_codcity_match`. Replay protection for
reports is Omerta's nonce table. Two linked accounts can farm a future team
match; the daily cap is the bound until rosters require distinct Steam ids.

`/api/internal/admin`, `/api/internal/presence`, and
`/api/internal/tickets/consume` sign the method, the path, `{ts, nonce, server}`,
and the SHA-256 of the raw body bytes, using the proxy key (or that
server's key only, when one is set). The headers are `x-codcity-ts`,
`x-codcity-nonce`, `x-codcity-server`, and `x-codcity-signature`. The window
is 60 seconds. The nonce is remembered for that server until the window
ends. The header server must match `body.server`. Match reports do not use
this HMAC. Every 15 seconds the worker posts presence. The web heartbeat
sums reports from the last 30 seconds.

## Match admin hook

Console commands `players`, `kick <name or id>`, `ban <name or id>`, `end`,
and `announce <text>` post to `POST /api/match/admin`. There is no admin
panel and no ban table in this repo. A client frame is not an admin command.

`server.mjs` installs the default handler with `installMatchAdmin`. That
handler is the integration point: another module replaces it by calling
`installMatchAdmin` with its own object whose `handle(account, input)`
returns `{status, body}`. The default handler asks `omerta.adminRole(account)`
and then `apply`. Role lookup and the access-role request stay inside that
one adapter method. A build that does not call
Illicit replaces the handler; it does not need the access-role route.

`adminRole` reads eligibility, then
`GET /api/integrations/codcity/access-role/:link` with `X-CodCity-Key`.
Omerta implements that with `core.has_role('cod.city', account_id, 'admin')`
and returns `{allowed, role}`. cod.city grants only when `allowed === true`
and `role` is `owner` or `admin`. That role is the rank: owner outranks
admin. Any other body denies. Match admin never calls `/api/private/*`. An
allow is cached for at most 60 seconds. A denial drops the cache immediately
and is not stored. A 404, an error, a timeout, or any other non-200 denies
everyone, including the owner. There is no steamid64 fallback. A moderator
role, a missing role, and `{allowed:true}` without `owner` or `admin` all
deny. Eligibility should include
`account_id` as the steamid64 (`codcity_links.account_id`). A 404 from
eligibility continues on to connections, because that route is not deployed
yet, and it also lets unmatched players through. Public servers stay off
until eligibility ships. Any other eligibility error refuses the role.
The handler keeps an in-memory audit of
actor, action, target, server, result, and time, writes the same row to the
console, and posts it to `POST /api/integrations/codcity/audit` so Omerta can
call `core.audit('codcity', ...)`. `POST /api/match/admin` requires a
same-origin `application/json` request and returns `{"error":"Rejected."}`
for every failure.

The default `apply` sends a signed body to the named worker's
`POST /api/internal/admin`, or calls `matchmaking.commands.apply` when this
process holds the lobby. The worker route trusts the signature and calls
`matchCommand()`. Replace that effect with `installMatchCommand` when the
live action must change. A kick or ban by name on a remote worker is resolved
there first (`action: "resolve"`). The web then runs the owner and rank lock
and forwards the link id with that check already done. The client cannot set
that flag. `ban` resolves the target first. The owner, an equal or higher rank, and a
failed lookup are refused before the player is dropped and before the
15-minute local ban. A ban that passes that check drops the player and
refuses that account on this process for 15 minutes, including at the next
ticket issue. The same ban is posted to `POST /api/integrations/codcity/bans`.
That local ban is lifted only when the post is a 403 with code `owner_target`
or `protected_target`. The match is on that code, not the error text.
`protected_target` is a staff target when the actor is not the owner, and it
lifts. Any other code or status keeps the 15-minute ban, including 403
`permanent_requires_staff`, 403 `all_scope_requires_staff`, 422 `stale_target`,
and 503 `target_lookup_failed`. The admin sees Omerta's error and is not told
the ban succeeded. When that 15-minute ban stays because Omerta did not
record it, the message is `Banned <name> here for 15 minutes. <Omerta error>. Omerta did not record this ban.`
Omerta is sent two audit rows for that case, both with the target link:
`kick` with result `ok`, and `ban` with result `refused`. The same pair is
sent when a lifted owner or protected target already dropped the player.
Omerta accepts only `ok`, `refused`, and `denied`, and only the actions
`players`, `kick`, `ban`, `end`, and `announce`. `say` is sent as `announce`,
`restart` as `end`, and `banall` or `banid` as `ban`. Any other action is
kept in the local audit and is not posted; that miss is logged with
`console.error`. A local log line may say `partial`. A rejected audit post
is logged with `console.warn`.
Denied attempts are paced before the role check: one per 10 seconds for a
link id, or for the client address when the attempt has no link id. A bad
command from someone who is already an admin counts toward 8 refusals a
minute. One client address is also capped at 30 denied attempts a minute.
That cap counts completed denials only, not a role check that is still
running and not a bad command from an admin. A link id that was authorized
within the last hour is not gated by the address cap, so other accounts on
the same address cannot lock that admin out. Over the limit the route
returns 429 and does not look up the role, write an audit row, or call
Omerta. A second attempt from the same link that arrives while that check
is still running is refused the same way. An allowed admin's own commands
stay on the one-second pace. That 429 does not write an audit row either.
On Railway (`RAILWAY_ENVIRONMENT` is set) the address is the first value of
`X-Real-IP` when that value is an IP, and the socket address otherwise.
Railway's edge must overwrite a client-supplied `X-Real-IP`. This process
trusts that header only when `RAILWAY_ENVIRONMENT` is set. Any other host
ignores it.
The audit server is the server the command resolved to, not the client's
`server` field. A denied row with no resolved server is posted with server
`''`. Any other empty server is not posted. `/api/match/admin` returns
that admin body when `admin` is true, including the 15-minute ban message,
Omerta's lift text, and an owner refusal. An unauthenticated or unauthorized
caller still gets `{"error":"Rejected."}`.
cod.city requires crabcoin-api #193 at `54afddf` or later for these
ban codes. A 503 is retried once. A 403 and a 422 are not
retried. The body is `event_id`,
`actor_link_id`, `target_link_id`, `server`, `scope` (`server` or `all`),
`reason_id`, `reason`, and `duration_seconds`. Audit posts `event_id`,
`actor_link_id`, `target_link_id`, `action`, `target`, `server`, and
`result`. Omerta ignores client time, so the body has no `time`. The same
`event_id` is retried once. A 409 is success. Failures are logged. The local
set is in memory and a restart clears it. `end` closes the match the admin is in on that
server. `announce` is the server message. Groups, a stored ban, and the
panel belong to the module that replaces this hook.

There is no boot-time DDL. This branch contains #34's commits, including
`supabase/migrations/20261018043000_codcity_pill_cleanup.sql`, so merging
#35 also merges #34. The schema file added here is
`supabase/migrations/20261018044000_codcity_match_progression.sql`, which is
timestamped after `20261018043000`. Apply it as one transaction with
`psql -1 -v ON_ERROR_STOP=1 -f`. Do not apply it from cod.city. Other
codcity migrations live in crabcoin-api. Vlad decides the canonical home;
this file may be mirrored there. It does not define `record_codcity_match`.
It adds `recorded_at` and the `(account_id, recorded_at)` index, and it
`FORCE`s row level security on `codcity_pills`. Objects stay in `public`.
On Omerta Chat the match primary key already exists and the duplicate-row
count was 0, so the delete does not run; the abort threshold is 0 if a
later database has duplicates. `codcity_progress` is not rewritten. Any
duplicate rows copied by that file stay in
`codcity_match_dedupe_backup_20261018` until someone runs
`docs/runbooks/codcity-match-dedupe-backup-drop.sql` by hand on or after
2027-01-16. That runbook is not a migration. The six pill ids removed in
Omerta #167 are omitted from this seed, so order versus #34 does not matter.

### Railway services and DNS to create by hand

| Service | Public name | Worker variables |
| --- | --- | --- |
| `cod-city-match-alpha` | `alpha.cod.city` | `CODCITY_MATCH_SERVICE=1`, `CODCITY_SERVER_NAME=alpha`, `PUBLIC_HOSTS=alpha.cod.city` |
| `cod-city-match-bravo` | `bravo.cod.city` | same, with `bravo` |
| `cod-city-match-charlie` | `charlie.cod.city` | same, with `charlie` |
| `cod-city-match-delta` | `delta.cod.city` | same, with `delta` |
| `cod-city-match-echo` | `echo.cod.city` | same, with `echo` |

Each worker also needs `CODCITY_MATCH_TICKET_KEY` and either
`CODCITY_MATCH_PROXY_KEY` or `CODCITY_MATCH_SERVER_KEY`, plus
`CODCITY_MATCH_SIGNING_KEY` and `CODCITY_MATCH_SIGNING_KEY_ID`.
`CODCITY_WEB_URL` points at the web origin. `CODCITY_MATCH_ORIGINS` lists
`https://cod.city`, `https://www.cod.city`, and the five match origins.
`PORT` comes from Railway. Do not set `CODCITY_API_SECRET` on a worker.
Do not put secret values in git.

DNS: CNAME `alpha.cod.city`, `bravo.cod.city`, `charlie.cod.city`,
`delta.cod.city`, and `echo.cod.city` at each service's Railway domain.

On the web service, set `CODCITY_MATCH_SERVERS` to
`alpha=https://alpha.cod.city,bravo=https://bravo.cod.city,charlie=https://charlie.cod.city,delta=https://delta.cod.city,echo=https://echo.cod.city`,
plus `CODCITY_MATCH_TICKET_KEY`, `CODCITY_MATCH_PROXY_KEY`, and
`CODCITY_MATCH_SERVER_KEYS` with one secret per named server. Those secrets
are distinct from `CODCITY_API_SECRET`. Do not put secret values in git.
Leave `CODCITY_PUBLIC_MATCH` unset until Omerta's eligibility route answers
200 or 403. A ticket consume whose `server` is not the ticket's server is
rejected. Do not set values in git.

## Community browser and casual lobbies

There is no ranked queue. A search with `ranked: true` or a playlist id of
`ranked_tdm` / `ranked_ffa` joins that casual playlist. Fill prefers the
searcher's `region` (`na`, `eu`, `apac`, or another short tag) and then the
fullest open lobby. Level is display only.

`GET /api/community/servers` lists official match servers plus fresh
heartbeats. `POST /api/community/heartbeat` is public metadata only (name,
origin, map, mode, players, max, tags, region). A fork lists itself on
cod.city by setting the admin cvar `sv_community_directory` to
`https://www.cod.city`. No new environment variable is required. The list is
in memory and expires. Joining an official server uses the existing ticket.
Joining a fork opens that fork's own site with `?community=1`.

Casual servers can run an end-of-match map vote, a kick vote (staff immune),
and `rtd`. `sv_24_7 1` with `map <id>` keeps one map. See the server cvars
`sv_chaos`, `sv_maxplayers`, `sv_mapvote`, `sv_vote_kick`, and `sv_rtd`.
