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

Enable it with `CODCITY_PROVIDER_PASTPORT=1`, `CODCITY_PASTPORT_URL`, `CODCITY_PASTPORT_KEY_ID`, `CODCITY_PASTPORT_KEY`, `CODCITY_PASTPORT_CLIENT_ID`, and `CODCITY_PASTPORT_VERIFY_KEYS`. The request key is an Ed25519 private key (PKCS8 PEM or a 32-byte seed). PastPort stores that public key under the key id. `CODCITY_PASTPORT_CLIENT_ID` must equal `payload.client_id`. The verify keys are a pinned map of kid to `{ "key": "<base64url 32-byte public key>", "not_after": "<rfc3339>" }`. Small-order and non-canonical public keys are dropped at load. Until the URL, the client id, the request key, and at least one unexpired pinned key are set, `disc` returns not-licensed and makes no network call.

`CODCITY_PASTPORT_URL` must be `https` with no username or password. If it is set but invalid, cod.city logs that and leaves PastPort off. It does not refuse to boot. If the URL is unset, `disc` is not-licensed.

PastPort also publishes keys at `GET /.well-known/pastport-keys.json`, including both kids during a rotation overlap. cod.city does not fetch that document. `CODCITY_PASTPORT_VERIFY_KEYS` is the source of truth.

With an Illicit ID, cod.city calls `GET /v1/licenses?illicit_id=<uuid>`. A fork with no Illicit ID calls `GET /v1/licenses?subject=<pps_…>`. Every request sends a fresh `X-PastPort-Nonce`. The request signature is Ed25519 over seven lines: `METHOD`, path, canonical query, timestamp, nonce, lowercase hex SHA-256 of the body, and the key id.

Wii title ids map to the required set:

| Wii title id | cod.city id |
| --- | --- |
| RCDE52 | cod3 |
| RJAE52 | cod4 |
| RVYE52 | waw |
| SC7E52 | black-ops |
| SM8E52 | mw3 |

`verifyLicenseResponse` checks the response body, which is the envelope `{payload, sig, kid}`. `envelope.kid` must equal `payload.kid`. `sig` is base64url Ed25519 over the bytes `pastport/license-response/v1\0` followed by JCS of the payload object as received (RFC 8785). The signed payload is not rebuilt from a subset. `payload.licenses` has exactly the five Wii title ids. Each row is `{licensed, revision, expires_at, license_ref}`. `revision` is an integer from 0 through 2^31−1. A licensed row needs a strict RFC 3339 UTC `expires_at` (`Z`, not an offset) and a `license_ref` matching `^[0-9a-f]{64}$`. An unlicensed row needs `expires_at` and `license_ref` both `null`. The regex is checked before `Date.parse`. A missing or extra title is unavailable. `license_ref` is an HMAC, never a raw claim id.

`req_sha256` is the hex SHA-256 of the same seven-line canonical string the request signature covers: `METHOD`, path, canonical query, timestamp, nonce, lowercase hex SHA-256 of the body, and the key id. `payload.client_id` must equal `CODCITY_PASTPORT_CLIENT_ID`.

Each request sends a nonce of at least 128 bits (16 random bytes, base64url). cod.city remembers that nonce for 2 minutes. Verification order: the transport is https; the body parses as an envelope; the signature passes strict RFC 8032 under the pinned kid (canonical S, and small-order or non-canonical points are rejected); that kid is inside its `not_after`; `req_sha256` matches; the nonce matches; `issued_at` is within ±60 seconds. Only then is the body a verdict.

An unsigned body, a failed check, a rate limit, a throw, and HTTP 401, 403, and 503 are unavailable. They are never a denial and never a grant. A verified result is cached until the earlier of 60 seconds or the earliest licensed `expires_at`. While PastPort is unavailable, cod.city serves that last verified 200 only while `now` is before the earlier of 15 minutes after `verifiedAt` and the earliest licensed `expires_at`, and it drops any title whose `expires_at` has passed. There is no extra grace past `expires_at`.

PastPort adds disc titles. It does not replace Steam, Xbox, PlayStation, or developer access, and it does not gate thumbnails, backpack previews, or pack routes.

`illicit_id` on a lookup is the core.accounts uuid. Forks send `subject` instead. cod.city does not take either value from client input.

PastPort can bust the cache with an HMAC webhook. That webhook is not a grant. cod.city accepts `POST /api/pastport/webhook` when `CODCITY_PASTPORT_WEBHOOK_SECRET` is set. A single secret is bound to `CODCITY_PASTPORT_KEY_ID`. A JSON object is selected by `X-PastPort-Key-Id`. Canonical string, UTF-8, joined by `\n`:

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

Headers: `X-PastPort-Key-Id`, `X-PastPort-Timestamp`, `X-PastPort-Nonce`, `X-PastPort-Event-Id`, `X-PastPort-Signature` (hex HMAC-SHA256). The timestamp must be within ±120 seconds. The same event id is acknowledged again and is not applied twice. `type` is `license.released`, `license.revoked`, `license.transferred`, `license.disputed`, or `license.verified`. A transfer tells the seller `license.released`. Every type deletes that subject's cache entry, including the outage hold, and never grants. A later lookup whose `issued_at` is older than that clear is not cached.
