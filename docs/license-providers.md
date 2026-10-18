# License providers

Owning the required Call of Duty titles is the only hard requirement for play. The titles are `cod3`, `cod4`, `waw`, `black-ops`, and `mw3`. Each provider is off until its environment flag is set. A provider that is off, unconfigured, or unsure returns no titles. It never grants from a local file path or from the in-repo disc reader.

Verified titles are unioned. One provider may cover Steam copies and another may cover discs. `GET /api/licenses/verify` returns `200` with `{ "licensed": true }` only when every required title is verified. A ban or a failed age check returns `200` `{ "licensed": false, "reason": "banned" }` or `"age"`. `401` is only for a missing sign-in.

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

Enable it with `CODCITY_PROVIDER_PASTPORT=1`, `CODCITY_PASTPORT_URL`, `CODCITY_PASTPORT_KEY_ID`, `CODCITY_PASTPORT_KEY`, and `CODCITY_PASTPORT_VERIFY_KEYS`. The request key is an Ed25519 private key (PKCS8 PEM or a 32-byte seed). PastPort stores that public key under the key id. The verify keys are a pinned JWKS (`{"keys":[{"kid","kty":"OKP","crv":"Ed25519","x"}]}`). Until the URL, the request key, and at least one pinned verify key are set, `disc` returns not-licensed and makes no network call.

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

The response verifier is a draft behind `verifyLicenseResponse` in `runtime/providers/pastport.mjs`. It awaits PastPort spec pass 5. The expected replacement is a JCS envelope `{payload, sig, kid}` signed over `pastport/license-response/v1\0` plus JCS(payload). That payload adds `license_ref` and `req_sha256` and lists every requested title. Nonces are at least 128 bits. The cache will cap at the signed `expires_at` plus 10 minutes, then fail closed. Unsigned 401 and 403 mean unavailable. Pinned keys get a per-kid `not_after`, and verification follows strict RFC 8032. Until that spec lands, a failed or unsigned license response is unavailable, never a grant, and an unsigned 503 keeps a cache entry only until the draft expiry.

PastPort adds disc titles. It does not replace Steam, Xbox, PlayStation, or developer access, and it does not gate thumbnails, backpack previews, or pack routes.

PastPort can bust the cache with an HMAC webhook. That webhook is not a grant. cod.city accepts `POST /api/pastport/webhook` when `CODCITY_PASTPORT_WEBHOOK_SECRET` is set (at least 24 characters). Canonical string, UTF-8, joined by `\n`:

```text
timestamp
nonce
event id
lowercase hex sha256 of the raw body
```

Headers: `X-PastPort-Timestamp`, `X-PastPort-Nonce`, `X-PastPort-Event-Id`, `X-PastPort-Signature` (base64url HMAC-SHA256). The timestamp must be within ±60 seconds. A reused nonce is rejected. The same event id is acknowledged again and is not applied twice. `type` is `released` or `revoked`, and the body names `illicit_id` and/or `subject` so the matching cache row is dropped. The next license check calls PastPort again.
