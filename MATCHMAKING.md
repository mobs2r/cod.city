# Matchmaking, lobby and match relay protocol

Server: `server.mjs` + `runtime/matchmaking.mjs` + `runtime/websocket.mjs`.
Endpoint: WebSocket at `/api/matchmaking`, JSON text messages.

## Connection rules

- The browser opens `/api/matchmaking` on the site it loaded (`cod.city` or
  `www.cod.city`). When `CODCITY_MATCH_URL` or `CODCITY_MATCH_INTERNAL_URL` is
  set on the web service, that process proxies the socket to Cod City Match
  and sends the match ticket itself. Prefer the private address
  `http://cod-city-match.railway.internal:<PORT>` so the hop stays on Railway's
  network. The match process must set `CODCITY_MATCH_SERVICE=1` and the same
  `CODCITY_API_SECRET`; it accepts the proxy via `X-CodCity-Key`.
- A browser that connects straight to the match host is cross-origin: its
  `Origin` is `https://www.cod.city` and the match `Host` is the Railway
  domain. `PUBLIC_HOSTS` on that service only lists its own domain, so set
  `CODCITY_MATCH_ORIGINS=https://cod.city,https://www.cod.city` if you are not
  proxying. Loopback still requires a loopback origin. Anything else gets
  `403` with a short reason.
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
| `{type:"relay", kind, data}` | In-match message (only once the phase is `starting`), see below. |

## Server to client

`{type:"state", ...state}` with

```
{ phase: "idle"|"searching"|"lobby"|"starting",
  playlist: {id, teams} | null,
  players: [{id, name, clan, level, team: "a"|"b"|null, you, host, role}],
  need, max, elapsed, countdown, map: {id, name} | null, note, test,
  matchId?, signInRequired? }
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

## Extensions (additional optional fields; nothing renamed)

| Field / message | Purpose |
| --- | --- |
| `players[].role` | `"player"`, or `"director"` for the DiRECTOR playlist (the host directs). |
| `state.matchId` | Present from `starting`; identifies the in-match relay. |
| `state.signInRequired` | Online play refused until the player signs in with Illicit. |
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
enabled **loopback development test**, not a public ranked queue. Existing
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
