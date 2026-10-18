# License providers

Owning the required Call of Duty titles is the only hard requirement for play. The titles are `cod3`, `cod4`, `waw`, `black-ops`, and `mw3`. Each provider is off until its environment flag is set. A provider that is off, unconfigured, or unsure returns no titles. It never grants from a local file path or from the in-repo disc reader.

Verified titles are unioned. One provider may cover Steam copies and another may cover discs. A provider that is unsure returns no titles.

## Interface

```js
async verify(account) {
  return { titles: [{ id: 'black-ops', status: 'verified' }], provider: 'steam' };
}
```

`account` may include `accountId`, `illicitId`, `steamId`, `xuid`, and `psnId`. `status` must be the string `verified` or the title is ignored. `provider` is `steam`, `xbox`, `psn`, or `disc`.

## Steam

`CODCITY_PROVIDER_STEAM=1` and `STEAM_WEB_API_KEY`. cod.city calls Steam `IPlayerService/GetOwnedGames` for the signed-in steamid64. A private profile with no game list is not ownership.

Default app ids, overridable with `CODCITY_STEAM_APP_IDS=cod4:7940,waw:10090,black-ops:42700,mw3:42680`:

| Title | App id |
| --- | --- |
| cod4 | 7940 |
| waw | 10090 |
| black-ops | 42700 |
| mw3 | 42680 |

Call of Duty 3 has no Steam app id. PastPort covers that disc.

## Xbox and PlayStation

`CODCITY_PROVIDER_XBOX=1` with `CODCITY_XBOX_LICENSE_URL`, or `CODCITY_PROVIDER_PSN=1` with `CODCITY_PSN_LICENSE_URL`. The URL must be `https` and must not embed a user or password. cod.city `POST`s `{ "accountId", "xuid" }` or `{ "accountId", "psnId" }` and reads the same `titles` array as above. Optional bearer tokens are `CODCITY_XBOX_LICENSE_TOKEN` and `CODCITY_PSN_LICENSE_TOKEN`.

## PastPort

PastPort is a separate Wii homebrew channel. The name is a pun. The `disc` provider gets access **only** from server-to-server PastPort calls. It never reads a disc-build fingerprint, a client-supplied disc list, or the in-repo disc checker. `provider` on the cod.city result is `disc`.

Enable it with `CODCITY_PROVIDER_PASTPORT=1`, `CODCITY_PASTPORT_URL`, `CODCITY_PASTPORT_KEY_ID`, `CODCITY_PASTPORT_KEY`, `CODCITY_PASTPORT_CLIENT_ID`, and `CODCITY_PASTPORT_VERIFY_KEYS`. The request key is an Ed25519 private key (PKCS8 PEM or a 32-byte seed). PastPort stores that public key under the key id. `CODCITY_PASTPORT_CLIENT_ID` must equal `payload.client_id`. The verify keys are a pinned map of kid to `{ "key": "<base64url 32-byte public key>", "not_after": "<rfc3339>" }`. `not_after` must match a strict RFC 3339 UTC timestamp ending in `Z` before it is parsed. Small-order and non-canonical public keys are dropped at load. The published test kids `pastport-test-ed25519-2026` and `codcity-test-ed25519-2026`, those public keys, the published test webhook secret, and the published test `K_ref` are refused unless `NODE_ENV` is `test`. The response verify keys, the operator signing key, and the webhook secrets are three separate stores. The verifier looks the kid up in this map and checks `not_after` before it checks the signature. It does not read `X-PastPort-Response-Signature` or `X-PastPort-Response-Key-Id`. Until the URL, the client id, the request key, and at least one unexpired pinned key are set, `disc` returns not-licensed and makes no network call.

`CODCITY_PASTPORT_URL` must be `https` with no username or password. If it is set but invalid, cod.city logs that and leaves PastPort off. It does not refuse to boot. If the URL is unset, `disc` is not-licensed.

PastPort also publishes keys at `GET /.well-known/pastport-keys.json`, including both kids during a rotation overlap. cod.city does not fetch that document. `CODCITY_PASTPORT_VERIFY_KEYS` is the source of truth.

With an Illicit ID, cod.city calls `GET /v1/licenses?illicit_id=<uuid>`. A fork with no Illicit ID calls `GET /v1/licenses?subject=<pps_…>`. Every request sends a fresh `X-PastPort-Nonce`. The request signature is Ed25519 over seven lines: `METHOD`, path, canonical query, timestamp, nonce, lowercase hex SHA-256 of the body, and the operator key id. That last line is cod.city's key id, not PastPort's response kid.

Wii title ids map to the required set:

| Wii title id | cod.city id |
| --- | --- |
| RCDE52 | cod3 |
| RJAE52 | cod4 |
| RVYE52 | waw |
| SC7E52 | black-ops |
| SM8E52 | mw3 |

`verifyLicenseResponse` checks an HTTP 200 body, which is exactly the envelope `{payload, sig, kid}`. Any other status, including a signed non-200, is unavailable. `sig` is base64url Ed25519 over the bytes `pastport/license-response/v1\0` followed by JCS of the payload object as received (RFC 8785). The signed payload is not rebuilt from a subset. `payload.type` is `pastport.license.v1` for `GET /v1/licenses` and `pastport.license_check.v1` for `POST /v1/licenses/check`. `payload.licenses` has exactly the requested title ids. The GET set is the five Wii title ids. A licensed row needs a strict RFC 3339 UTC `expires_at` (`Z`, not an offset), a `license_ref` matching `^[0-9a-f]{64}$`, and an integer `revision` from 0 through 2^31−1. An unlicensed row has `revision` 0, `expires_at` null, and `license_ref` null. A non-zero revision or any other value in those fields is unavailable. The regex is checked before `Date.parse`. `status`, `tier`, and `cache_seconds` are not read. Unknown top-level keys and unknown keys inside a row are ignored. A missing or extra title key is unavailable. `license_ref` is an HMAC, never a raw claim id.

`req_sha256` is the lowercase hex SHA-256 of the UTF-8 seven-line canonical string, with no trailing newline. The path is the path as sent. The query line is `encodeURIComponent` names and values, sorted by name then value. The lines are method, path, query, timestamp, nonce, lowercase hex SHA-256 of the body, and `CODCITY_PASTPORT_KEY_ID`. That is the same value sent in `X-PastPort-Key-Id`. `req_sha256` is the hash of that exact signed string. It is not PastPort's response kid. `payload.client_id` must equal `CODCITY_PASTPORT_CLIENT_ID` and be a lowercase UUID. The queried `illicit_id` or `subject` is echoed, and the other field is `null`.

Each request sends a nonce of at least 128 bits (16 random bytes, base64url). cod.city remembers a response nonce for 2 minutes. Verification order: https; HTTP status exactly 200; the body parses as an envelope; the envelope kid is pinned and inside its `not_after`; the signature passes strict RFC 8032 under that key; `payload.kid` equals the envelope kid; `payload.type` matches the endpoint; `client_id` matches; the subject echo matches; `licenses` has the requested titles and each row has the true or false shape; `req_sha256` matches; the nonce matches; `issued_at` is within ±60 seconds. Only then is the body a verdict.

Anything that is not that verified 200 is unavailable: a timeout, a throw, a redirect, a 429, any 5xx, 401, 403, a malformed body, and a failed local check. None of those is a denial or a grant. A verified result is cached until the earlier of 60 seconds or each title's `expires_at`. While PastPort is unavailable, cod.city serves the last verified 200 only while `now` is before 15 minutes after that response was received, and never past that title's `expires_at`. A newer verified deny, including a stale all-false response, replaces a cached grant immediately. The outage hold then serves that deny, not the grant. An older licensed response does not undo it.

PastPort adds disc titles. It does not replace Steam, Xbox, PlayStation, or developer access, and it does not gate thumbnails, backpack previews, or pack routes.

`illicit_id` on a lookup is the core.accounts uuid. It only names whose licence to read. It is not proof of who the player is. Forks send `subject` instead. cod.city does not take either value from client input.

PastPort can bust the cache with an HMAC webhook. That webhook is not a grant. cod.city accepts `POST /api/pastport/webhook` when `CODCITY_PASTPORT_WEBHOOK_KEY_ID` and `CODCITY_PASTPORT_WEBHOOK_SECRET` are set. The published test vector signs `/v1/pastport/webhook`; this server does not serve that path. The route and the canonical string both use `/api/pastport/webhook`. The webhook key id is not `CODCITY_PASTPORT_KEY_ID`, and there is no fallback to it. If either webhook variable is unset, verification fails closed. A JSON secret object is selected by `X-PastPort-Key-Id` and still drops an id that equals the request key id. Canonical string, UTF-8, joined by `\n`:

```text
pastport-webhook-v1
POST
/api/pastport/webhook
timestamp
nonce
event id
key id
lowercase hex sha256 of the raw body
```

Headers: `X-PastPort-Key-Id`, `X-PastPort-Timestamp`, `X-PastPort-Nonce`, `X-PastPort-Event-Id`, `X-PastPort-Signature` (hex HMAC-SHA256). The timestamp must be within ±120 seconds. The same event id is acknowledged again and is not applied twice. A webhook nonce is remembered for at least 4 minutes. `type` is `license.released`, `license.revoked`, `license.transferred`, `license.disputed`, or `license.verified`. A transfer tells the seller `license.released`. Every `license.*` type deletes that subject's cache entry, including the outage hold, and never grants. `license.revoked` (a console ban) and `license.verified` (an unban of a claim that is otherwise still live) only clear that cache. A revoke is not a permanent local denial. The next signed lookup decides, and a later licensed response is cached again. A later lookup whose `issued_at` is older than that clear is not cached and does not restore a grant. `license_ref` is an opaque 64-hex HMAC. cod.city checks the shape and does not recompute it.
