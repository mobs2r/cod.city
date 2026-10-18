# Omerta disc bindings

cod.city does not write Supabase itself. Handlers belong in crabcoin-api, branch `omerta`, under the existing `/api/integrations/codcity/*` key (`X-CodCity-Key`). Apply `migrations/omerta/v1_codcity_disc_bindings.sql` by hand after review. cod.city never runs that file.

The session cookie carries `link_id` (uuid). The ownership key is `codcity_links.account_id` (text). Look the account up from `link_id` in Omerta's own `codcity_links` row. Do not trust an `account_id` sent by cod.city.

## Core calls

Do not read `core` tables. Use:

- `core.resolve_account('codcity', account_id) returns uuid` — the shared Illicit id. Disc rows do not store it.
- `core.is_globally_banned(illicit_id) returns boolean`
- `core.effective_trust(illicit_id) returns table(score, band, review_status, overridden)` — soft friction only. `band = 'review'` lowers the bind rate. It is not a block.
- `core.audit(p_product, p_actor, p_action, p_target, p_detail)` with product `codcity`, actor the illicit id when resolve succeeded, otherwise the account_id, action `disc_bind` or `disc_unbind` or `disc_rejected`, target the internal id, and detail one of the reason codes below. No free text.

If `resolve_account` or `is_globally_banned` errors:

- New bind: fail closed (`standing: "unavailable"`, HTTP 503).
- Status used for downloads: fail open when a live binding already exists (`standing: "unavailable"`, `complete` still true). Do not invent bindings.
- Unlink: still allowed. A banned seller must be able to hand the disc to a buyer. Do not require a successful ban check.

If the player is globally banned:

- Reject new binds (`standing: "banned"`, HTTP 403). Leave the ownership row in place.
- Status returns `standing: "banned"` and the existing rows. cod.city will not mint new asset fetches.
- Unlink still succeeds.

Trust `review` is returned on status and does not change `standing`.

## Reason codes

`bound`, `unlinked`, `banned`, `standing-unavailable`, `cooldown`, `conflict`, `rate-limit`, `trust-review`, `not-owner`, `malformed`.

Write one `codcity_disc_events` row for every attempt, including rejections. Also call `core.audit`. Do not write progression, locker, or pill tables from these handlers.

## Limits

Authoritative limits live here. cod.city also throttles per process so a loop cannot hammer Omerta.

- 8 successful-or-attempted binds per account per hour. 4 when `effective_trust.band` is `review` (still insert a `trust-review` event, then continue the bind if the other checks pass).
- 6 unlinks per account per 24 hours.
- After unlink, set `cooldown_until` to 24 hours later. That account cannot bind the same `internal_id` until then. A different account can bind it immediately.
- Live uniqueness is the partial unique indexes: one owner per `internal_id`, one live disc per `(account_id, disc_code)`. A conflict is HTTP 409 `conflict`.

## `GET /api/integrations/codcity/discs/:linkId`

```json
{
  "schema": 1,
  "standing": "clear",
  "banned": false,
  "trust": { "score": 0, "band": "neutral", "review_status": "none", "overridden": false },
  "discs": [
    { "disc_code": "RVYE52", "title_id": "waw", "internal_id": "<64 hex>", "bound_at": "2026-10-18T00:00:00.000Z" }
  ]
}
```

`standing` is `clear`, `banned`, or `unavailable`. `discs` lists live rows only (`unlinked_at` is null). `complete` is not trusted from this payload; cod.city recomputes it.

## `POST /api/integrations/codcity/discs/bind`

```json
{
  "link_id": "<uuid>",
  "disc_code": "RVYE52",
  "title_id": "waw",
  "internal_id": "<64 hex>",
  "recipe": "codcity-disc-id/v1",
  "container": "folder"
}
```

cod.city has already derived `internal_id` from the read witness. Store the row. Do not accept a second live row for that fingerprint. Return `{ "bound": true }` or an error string in `{ "error": "..." }` with 403, 409, 429, or 503 as above.

## `POST /api/integrations/codcity/discs/unlink`

```json
{ "link_id": "<uuid>", "internal_id": "<64 hex>" }
```

The live row must belong to this account. Set `unlinked_at` and `cooldown_until`. Do not delete the row. Do not update any progress table. Return `{ "unlinked": true }`. Another account's disc is 404 `not-owner`.

## What is read, and how the id is derived

Recipe `codcity-disc-id/v1`, extracted folder only (`sys/` + `files/`). ISO, WBFS, and RVZ are recognised by the existing header check and refused: the partition is encrypted, or RVZ decoding is not wired.

| Region | Bytes read | Sent to cod.city |
| --- | --- | --- |
| `sys/boot.bin` | first 0x440 | those bytes |
| `sys/bi2.bin` | first 8192, file must be 512–65536 bytes | sha256 and size |
| `sys/fst.bin` | first 4096, file must look like a Wii FST root | sha256, size, first 12 bytes |
| `sys/main.dol` | first 65536, DOL header must describe a MEM1 text section inside the file | sha256, size, first 256 bytes |
| Title probe | first 65536 | sha256, size, path, first 16 bytes |

Probes:

- `RCDE52` / cod3 — lexicographically first `files/<name>.cod` starting with `KAPF`
- `RJAE52` / cod4 (Modern Warfare: Reflex) — `files/english/common_mp.ff` or `files/common_mp.ff`
- `RVYE52` / waw — `files/common.ff` or `files/mak.ff`
- `SC7E52` / black-ops — `files/common_mp.ff` starting with `IWffu100`
- `SM8E52` / mw3 — `files/common_survival.ff`, `files/mp_underground.ff`, or `files/common_mp.ff`

cod.city hashes the header and the small heads itself, checks structure, and sets the internal id to sha256 of those hashes plus the client window hashes. The window hashes are not recomputed from disc bytes, because the disc is not uploaded.

## Realistic limits

- This is a revision fingerprint. Two retail extracts of the same build share an id, so only one account can hold that build until unlink. It is not a per-plastic serial. The drive's BCA is not in an extracted folder.
- A modified client can invent window hashes. That creates a new id; it does not collide with a real disc unless the attacker also has that disc's header, DOL head, FST root, probe prefix, and window hashes.
- Copying the witness, or the extracted folder, copies the id. Unlink plus the 24 hour seller cooldown is what makes lending and resale explicit. The buyer is not cooled down.
- Filename tricks and header-only ISO/RVZ claims do not bind.
- Signed Bunny URLs are minted on the server and proxied same-origin. The browser does not receive them on the disc path. The older developer redirect still returns a 302 and needs `Cross-Origin-Resource-Policy: cross-origin` on the Pull Zone if a COEP page follows it.

No new environment variables. Hosted delivery still uses `CODCITY_ASSET_CDN_ORIGIN`, `CODCITY_ASSET_RELEASE`, and `BUNNY_TOKEN_AUTH_KEY`. Disc calls use the existing `CODCITY_API_SECRET` / `X-CodCity-Key` and `ILLICIT_API_URL`.
