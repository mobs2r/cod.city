# Self-hosting cod.city

A fork runs its own Node process. It does not need the Illicit API, Omerta, or a Supabase database. Copy `.env.example` to `.env` and set only the values this host should use. Leave every secret blank in the example file.

Standalone SQLite needs **Node >= 22.13** (`node:sqlite`) for a file that survives restart. That module is imported only when a SQLite file is opened. On Node 20, where `node:sqlite` is missing, the process logs an error and keeps the standalone admin store in memory for that process. Illicit mode never imports it. Use Postgres there.

## Standalone and Illicit mode

`ILLICIT_API_URL` chooses the mode.

- Unset: **standalone**. Admins, bans, the audit log, and player progression/loadouts stay on this host. Nothing calls Illicit or Omerta at boot.
- Set to your Illicit origin: **Illicit mode**. Omerta Chat stays behind the existing adapter. Progression stays on Omerta. The local store still holds per-server bans, groups, and the audit log.

There is no baked-in `illicit.up.railway.app`, `illicit.page`, or `omerta.chat` origin. Set `ILLICIT_SITE_URL` and `OMERTA_URL` only when this instance should link to those sites. A fork that leaves both blank hides those footer links.

Hosted mode is any process with `PORT` set.

- Hosted standalone requires `CODCITY_SESSION_SECRET` (at least 24 characters). It signs the platform session cookie. It does not fall back to `CODCITY_API_SECRET`. Illicit mode uses the Omerta session and does not serve Steam OpenID, so it boots without that secret.
- Hosted Illicit mode also requires `CODCITY_API_SECRET` (at least 24 characters) **or** both `CODCITY_OPERATOR_KEY_ID` and `CODCITY_OPERATOR_KEY_SECRET`. The operator key is Ed25519. The contract is in [illicit-operator-keys.md](./illicit-operator-keys.md). Operator keys alone do not sign players in. If those keys are set and `CODCITY_API_SECRET` is not, boot logs `ILLICIT SIGN-IN MISSING`. `id:read` can still resolve an account. The Omerta session cookie, match join, and the admin panel have no sign-in path until the API secret is set.
- Illicit mode boots when `CODCITY_DATABASE_URL` is unset. Reads and gameplay keep working. Every admin write (ban, unban, group or member edit) returns HTTP 503 `{"error":"admin_store_not_configured"}`. `GET /api/health` reports `adminStore: "not_configured"`, and the admin panel keeps a banner. In-match kick and slay still work. `memory` is refused in Illicit mode.
- A local process with no `PORT` starts without the session secret. The platform cookie then uses an ephemeral in-memory secret, so sign-in does not survive a restart.

`CODCITY_API_SECRET` is still the `X-CodCity-Key` header. An operator key never sends its private key. HTTP 403 turns a feature off only when the body is `missing_scope`. Any other 403 is an error.

Steam OpenID builds its return URL from `CODCITY_PUBLIC_ORIGIN`. It does not trust `X-Forwarded-Host`. The return must match `{origin}/api/auth/steam/return` exactly.

## Database

Default standalone store: `sqlite:data/codcity.sqlite` (gitignored). Override with `CODCITY_DATABASE_URL`:

| Value | Store |
| --- | --- |
| unset, in standalone | `data/codcity.sqlite` next to the server (Node >= 22.13) |
| unset, in Illicit mode | not configured. The process boots. Admin writes return 503 |
| `memory` | standalone only. Process memory, lost on restart. Refused in Illicit mode |
| `sqlite:/absolute/path.sqlite` | that file (Node >= 22.13). Standalone only |
| `postgres://` or `postgresql://` | the operator's own Postgres. Use this on Node 20, or a volume for SQLite on Node >= 22.13 |

Postgres uses the `pg` dependency. An unrecognized URL scheme is refused. It is not treated as a SQLite path.

The host check follows the same fields `pg` uses: the URL hostname and every `?host=` value, including comma-separated hosts. A trailing dot is stripped, so `db.supabase.co.` is still refused. Refused suffixes are `supabase.co`, `supabase.com`, and `supabase.in` (this includes `pooler.supabase.com`). After connect, and before any `CREATE TABLE`, Postgres is refused when `pg_namespace` contains an `auth` or `storage` schema or `pg_roles` contains `supabase_admin`. If that inspection fails, startup fails closed and no DDL runs. SQLite skips the catalog check. Boot does not run DDL against the Illicit database.

Tables: `admin_groups`, `admin_members`, `bans`, `audit_log`, `local_profiles`, `server_config`, `schema_migrations`. The migration id is `admin-v1` and it is idempotent. `local_profiles` is written only in standalone (`GET`/`PUT /api/local/profile`).

## License providers

Owning `cod3`, `cod4`, `waw`, `black-ops`, and `mw3` is the only hard play requirement. Each provider stays off until its flag is `1`.

| Flag | Also set |
| --- | --- |
| `CODCITY_PROVIDER_STEAM` | `STEAM_WEB_API_KEY`. Optional `CODCITY_STEAM_APP_IDS`. |
| `CODCITY_PROVIDER_XBOX` | `CODCITY_XBOX_LICENSE_URL`. Optional `CODCITY_XBOX_LICENSE_TOKEN`. |
| `CODCITY_PROVIDER_PSN` | `CODCITY_PSN_LICENSE_URL`. Optional `CODCITY_PSN_LICENSE_TOKEN`. |
| `CODCITY_PROVIDER_PASTPORT` | `CODCITY_PASTPORT_URL`, `CODCITY_PASTPORT_KEY_ID`, `CODCITY_PASTPORT_KEY`, `CODCITY_PASTPORT_CLIENT_ID`, and `CODCITY_PASTPORT_VERIFY_KEYS`. Optional `CODCITY_PASTPORT_WEBHOOK_KEY_ID` and `CODCITY_PASTPORT_WEBHOOK_SECRET`. The webhook key id does not fall back to the request key id. |

PastPort is a separate Wii homebrew channel. Disc access comes only from `license_for_illicit` or `license_for_subject`, signed with the PastPort key. It does not read client disc data. Until the URL, client id, and key are set, `disc` is not-licensed. A 503 keeps the last verified response for at most 15 minutes and never past `expires_at`. See [license-providers.md](./license-providers.md).

`illicit_id` is the core.accounts uuid. Illicit mode asks Omerta `GET /api/integrations/codcity/illicit-id/:link` with the verified session link and `X-CodCity-Key` (`CODCITY_API_SECRET`). The route returns 200 `{ "illicit_id": "<lowercase uuid>" | null }`, 401, or 503. A 200 uuid that is not the link id is what PastPort receives. `{ "illicit_id": null }`, an answer equal to the link id, HTTP 404, 401, 503, a malformed body, or any error sends no `illicit_id` and leaves PastPort unavailable for that player. 404 stays unavailable too. That is not a not-licensed denial, and it does not remove Steam, Xbox, PlayStation, or developer titles. The answer is cached for about 60 seconds. The route is Omerta draft crabcoin-api#192, security-cleared at `c8652a7` and not merged, so a host that does not have it yet keeps PastPort unavailable. That uuid is only a label for the licence lookup. It is not proof of who the player is, and a PastPort answer does not grant a rank or a session. Ranks, bans, and age checks still come from the verified Illicit session. Client `illicit_id` and, in Illicit mode, a client `subject` are ignored. Forks send `subject`.

`GET /api/licenses/verify` returns `200` with `{ "licensed": true }` only when every required title is verified. A ban or a failed age check returns `200` `{ "licensed": false, "reason": "banned" }` or `"age"`. `401` is only for a missing sign-in. PastPort adds disc titles. It does not take a title away from Steam, Xbox, or PSN.

## Admin

Open `/admin` after starting the server. The page is the same city style as the channel menu.

Sign-in:

- Standalone: Steam OpenID at `GET /api/auth/steam/start`. Set `CODCITY_PUBLIC_ORIGIN` to the exact public origin. The return URL must match `{origin}/api/auth/steam/return`. `claimed_id` must be `https://steamcommunity.com/openid/id/` plus 17 digits, `op_endpoint` must be `https://steamcommunity.com/openid/login`, `openid.signed` must cover the required fields, and a reused `response_nonce` is rejected. Steam's `check_authentication` still has to return `is_valid:true`. The cookie is `codcity_platform`.
- Illicit mode: the existing Omerta session cookie still counts. The Steam platform cookie is an additional path.

`CODCITY_ROOT_ADMIN_IDS` is a comma-separated steamid64 list. Use your own ids. A placeholder looks like `7656119XXXXXXXXXX`. Do not commit a real value. In standalone mode the owner rank counts only after Steam (or another platform provider) has verified the id. In Illicit mode that list and `CODCITY_ADMIN_ACCOUNT_IDS` grant no rank. Admin there comes only from Omerta access-role. The root steamid is kept as an immunity marker so another admin still cannot kick or ban that account. Neither the rank nor the marker skips the 18+ check, and neither skips Omerta's global ban.

`CODCITY_ADMIN_ACCOUNT_IDS` adds the admin rank for those verified steamid64 values in standalone mode only. It never removes a local group. In Illicit mode a local group cannot grant admin or owner, and the panel refuses those member assignments. Moderator and operator rows still apply on this server.

`CODCITY_SERVER_NAME` is this process's server (`local` by default, or `alpha`, `bravo`, `charlie`, `delta`, `echo` on the named-server hosts). Per-server bans and group scope use that name. A group with scope `*` applies on every server that shares the database.

Ranks are owner, admin, moderator, and operator (a custom group under moderator). Lower ranks cannot act on an equal or higher immunity. Nobody can kick or ban the owner.

In-game console and chat commands (`!kick`, `!ban`, and the rest) are authorized on the server. Kick, ban, gag, mute, and end round close or drop the socket here. Slay, slap, freeze, teleport, god, noclip, and team changes are server-authorized orders the match client applies. The relay simulation itself still runs in the browser.

`CODCITY_OMERTA_GATES` stays unset. Set it to `1` only after Omerta ships the ban, age, and access-role routes. While it is off, those routes do not refuse a join, a ticket, a pack, a thumbnail, a licence check, the playable-pack manifest, launch, or the match WebSocket. Local bans and groups still apply. The age route's startup probe can turn the 18+ check off. It does not turn the ban check off. A missing age route leaves bans enforced when the gates are on.

`CODCITY_BAN_FAIL` is `closed` (default) or `open`, and it applies only when `CODCITY_OMERTA_GATES=1`. In Illicit mode the join and ticket issue then ask Omerta's ban list (`GET /api/integrations/codcity/eligibility/:link_id?server=<server>`, or `omerta.eligibility`). The ticket and the socket pass the target server. The `server` query is how a server-scope ban is enforced. A skipped or failed lookup is not treated as "not banned". An eligibility 404 is a failed lookup. Only the age route's startup probe decides that a route is missing, and that probe does not clear this ban error. Closed refuses the join. Open logs the error and allows it. The owner is included. A local or per-server ban is enforced either way. Comms bans mute and gag on attach; they do not block join. Ban reports require crabcoin-api #193 at `54afddf` or later. A ban report uses `reportBan` revision 2 only. `scope: "all"` is sent only for an owner. A duration is `perm` or at most 365 days.

Ban reason ids are shared with gKnuckle. See [ban-reasons.md](./ban-reasons.md).

`CODCITY_AGE_CHECK` is `auto`, `on`, or `off`. Auto runs in Illicit mode only when `CODCITY_OMERTA_GATES=1`, and it is off in standalone. The client calls `GET /api/integrations/codcity/age/:link`, which answers `{ "adult", "checked_at" }`. `CODCITY_AGE_MAX_AGE_SECONDS` defaults to 86400. The age check is turned off for the process only when the startup probe of `/api/integrations/codcity/age/probe` sees `route_missing` or HTTP 404. That is logged as a missing route and is not an owner bypass. A request-time 404, timeout, or malformed body denies that request and does not turn the feature off. An adult answer is cached for about five minutes. A denial is cached briefly. `not_shared`, `adult: false`, and a stale `checked_at` deny every account, including the owner. `CODCITY_AGE_CHECK=on` keeps failing closed even when the probe says the route is missing.

Every admin action is written to `audit_log` (who, what, target, reason, server, time).

## Named match servers

This branch includes the match-server work. `server.mjs` calls `createAdminSuite` and passes `matchmaking.commands.apply` as `getMatchAdmin`. Kick, ban, end, say, and players forward there. There is one admin stack. In Illicit mode `/api/match/admin` allows the actor only through `omerta.adminRole` (verified, linked, not banned, then access-role). Standalone uses the local admin list. Kick and ban resolve the target and run the owner and rank lock before the kick and before the 15-minute local ban. They refuse the owner, an equal or higher rank, or a failed lookup. A name on a remote worker is resolved to a link id on the web first. The web runs that lock, then forwards the link id. The worker does not repeat the rank check. The local ban is lifted only when the ban report is a 403 with code `owner_target` or `protected_target`. The match is on that code, not the error text. `protected_target` is a staff target when the actor is not the owner, and it lifts. Any other code or status, including 403 `permanent_requires_staff`, 403 `all_scope_requires_staff`, 422 `stale_target`, and 503 `target_lookup_failed`, keeps the 15-minute ban. The admin sees Omerta's error and is not told the ban succeeded. `/api/match/admin` returns that body when `admin` is true. An unauthenticated or unauthorized caller still gets `Rejected.` The audit server is the server the command resolved to. A denied row with no resolved server is posted with server `''`. Any other empty server is not posted. When the 15-minute ban stays because Omerta did not record it, the message is `Banned <name> here for 15 minutes. <Omerta error>. Omerta did not record this ban.` Omerta is sent `kick`/`ok` and `ban`/`refused`, both with the target link. A lifted owner or protected target sends that same pair. Omerta accepts only `ok`, `refused`, and `denied`. A rejected audit post is logged with `console.warn`. Member account ids are stored and compared in lowercase, so an older uppercase link still matches. A 503 is retried once. A 403 and a 422 are not retried. A grant is cached for at most 60 seconds and only when `allowed === true` and `role` is `owner` or `admin`. A 404 does not grant anyone. The suite does not register a second `/api/match/admin`. Global bans go through `omerta.reportBan` with `scope: "all"` only when the actor is the owner.

## What boot does not do

- No migration against Illicit or Supabase.
- No env values are set by the server.
- No default call to a public Illicit host.
- A provider that is off, or PastPort without both its URL and its key, returns not-licensed.
- No call to `http://127.0.0.1` as a stand-in Omerta origin. Standalone leaves the Omerta origin unset.
