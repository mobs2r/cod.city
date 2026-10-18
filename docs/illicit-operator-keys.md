# Illicit operator keys

cod.city calls Illicit with a scoped operator key when `CODCITY_OPERATOR_KEY_ID` and `CODCITY_OPERATOR_KEY_SECRET` are set. The operator holds the Ed25519 private key. Illicit stores only the public key under that key id. Until that key exists, the legacy `CODCITY_API_SECRET` header `X-CodCity-Key` keeps working for the routes Omerta already serves. A fork with neither value runs standalone and does not call Illicit.

The private key is never sent.

## Live scopes

The key cod.city will use carries only these scopes:

| Scope | What it may return | Called |
| --- | --- | --- |
| `id:read` | Illicit ID, and a platform id only when the player has shared it | Yes, `GET /api/private/identity/:subject` |
| `trust:read` | `band`, `score_bucket`, `review_status`, `has_active_global_ban` | Yes, `GET /api/private/trust/:steamid64` |

`coins:read` is pending, not part of the key cod.city sends. Omerta will serve the balance route. The existing balance reader, when configured, still uses `ILLICIT_API_KEY`.

`connections:read`, `bans:read`, `bans:write`, `roles:read`, and `age:read` are **proposed and not used**. cod.city does not send them. Bans use Omerta eligibility with the legacy key. Age uses the legacy age route when that key is set. Roles come from `omerta.accessRole` when the named-servers branch adds it, and from `CODCITY_ROOT_ADMIN_IDS`. A proposed scope is not a feature that turns off.

A **403** is "feature off" only when the body is missing that scope:

```json
{ "error": "missing_scope" }
```

`result: "missing_scope"` is the same signal. Any other 403 is an error. It does not disable the scope and it is not an empty success.

Trust is advisory. cod.city shows it on the admin panel and never auto-bans or blocks join because of a band, a bucket, or `has_active_global_ban`. The ban authority at join, in Illicit mode, is Omerta's global ban: `GET /api/integrations/codcity/eligibility/:link_id` (`core.resolve_account('omerta', id)` and `core.is_globally_banned`), or `omerta.eligibility` when that method exists. A player is not treated as unbanned just because the lookup was skipped. The owner is not exempt.

## Not shared

Players can opt out. An opted-out player must be indistinguishable from an unknown player. Illicit returns the **same HTTP status, the same headers, and the same body bytes** for both. cod.city cannot tell them apart, and it does not try.

That response is:

```http
HTTP/1.1 404 Not Found
Content-Type: application/json

{ "result": "not_shared" }
```

cod.city also accepts `200` with that same body, so a proxy cannot turn it into a different account. A 404 without that body is a missing route, not an opt-out. Lookups are `GET` only. They never create a row. Mushrum `not_shared` does not clear an Omerta session and does not block join. It means there is no Mushrum profile.

## Request authentication

Headers on every operator-key request:

| Header | Value |
| --- | --- |
| `X-Illicit-Key-Id` | Key id. Illicit looks up the stored public key |
| `X-Illicit-Timestamp` | Unix seconds |
| `X-Illicit-Nonce` | Fresh value per request, base64url |
| `X-Illicit-Signature` | base64url Ed25519 signature of the canonical string |

`CODCITY_OPERATOR_KEY_SECRET` is a PKCS8 PEM private key, or the raw 32-byte seed as hex, base64, or base64url. A value that is set but is not an Ed25519 private key refuses startup.

Canonical string, UTF-8, six lines joined by `\n`:

```text
METHOD
/path/without/query
canonical-sorted-query
TIMESTAMP
NONCE
BODY_SHA256_HEX
```

`METHOD` is uppercase. The path has no scheme and no host. The query line is the request query rebuilt with parameters sorted by key, then by value (`encodeURIComponent` of each). An empty query is an empty line. The body hash is lowercase hex SHA-256 of the raw body. An empty body is the hash of the empty string. The request URL uses that same sorted query, so the bytes on the wire are the bytes that were signed.

Illicit checks:

- The timestamp is within **±60 seconds**.
- The nonce has not been seen in the last **120 seconds**.
- The key id matches a stored public key and a scope list.
- The signature verifies with that public key.
- The scope required by that path is on the key. Otherwise **403** `{ "error": "missing_scope", "scope": "trust:read" }`.
- The subject exists and has not opted out. Otherwise the not-shared result above, byte for byte the same as an unknown subject.

## Paths cod.city calls

| Scope | Method and path | Success body |
| --- | --- | --- |
| `id:read` | `GET /api/private/identity/:subject` | `{ "result": "ok", "illicit_id": "...", "steamid64": "7656...", "platform_verified": true }` |
| `trust:read` | `GET /api/private/trust/:steamid64` | `{ "result": "ok", "trust": { "band": "unknown", "score_bucket": 0, "review_status": "none", "has_active_global_ban": false } }` |

`:subject` is a steamid64 or an Omerta link id.

`band` is `low`, `medium`, `high`, or `unknown`. `score_bucket` is an integer 0–4. `review_status` is `none`, `pending`, `cleared`, or `confirmed`. Any other value is `unknown`. cod.city does not coerce an unknown review status to `none`.

`coins:read` will be `GET /api/private/balance/:account_id` once Alyx ships it. Until then it is not called.

## Legacy key, still honored

When `CODCITY_API_SECRET` is set, cod.city keeps sending `X-CodCity-Key` to the existing integration routes:

- `GET /api/integrations/codcity/eligibility/:link_id` for the global ban
- `GET /api/integrations/codcity/age/:link_id` for the 18+ check
- `POST /api/integrations/codcity/bans` for a global ban filed in-game
- `POST /api/private/audit` when `omerta.audit` exists

That ban body is:

```json
{
  "steamid64": "7656119XXXXXXXXXX",
  "account_id": "link-uuid",
  "reason_id": "cheating",
  "reason": "speedhack on the bridge",
  "detail": "speedhack on the bridge",
  "source": "cod.city",
  "notes": "speedhack on the bridge",
  "appeal": "",
  "expires_at": null,
  "scope": "global",
  "server": "alpha",
  "actor_steamid64": "76561198000000000"
}
```

`reason_id` is one of the ids in [ban-reasons.md](ban-reasons.md). `reason` is the free-text detail, at most 160 characters, so a reader that only knows gKnuckle's `reason` string still works. `expires_at` is an ISO timestamp or `null` for permanent. Omerta should insert the global ban from this body. cod.city does not write the Illicit database itself. A 404 on this route is logged once; the local ban still stands.

`CODCITY_SESSION_SECRET` signs the platform session cookie. It is not a fallback for `CODCITY_API_SECRET`, and the API secret is not a fallback for the session secret.

## Roles and the owner

`roles:read` is not called. When the named-servers branch adds `omerta.accessRole`, cod.city caches a successful owner or admin answer for five minutes. The answer can only **add** access. A denial, a thrown error, or a missing method adds nothing and does not remove a local group.

`CODCITY_ROOT_ADMIN_IDS` adds the owner rank for those steamid64 values. The owner rank counts only after the platform id is verified. The owner does **not** skip the fresh 18+ check and does **not** skip Omerta's global ban. `checked_at` older than `CODCITY_AGE_MAX_AGE_SECONDS` (default 86400) is stale and denies everyone, including the owner.

`CODCITY_AGE_CHECK=auto` runs the check in Illicit mode only when `CODCITY_OMERTA_GATES=1`, through `GET /api/integrations/codcity/age/:link`. The feature is disabled only when the startup probe sees `route_missing` or HTTP 404 on `/api/integrations/codcity/age/probe`. A request-time 404 does not turn it off. `CODCITY_AGE_CHECK=on` denies everyone while the route is missing. `adult: false` and a stale `checked_at` deny everyone, including the owner.
