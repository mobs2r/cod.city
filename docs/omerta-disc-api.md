# Omerta disc bindings

cod.city does not write Supabase itself. Handlers belong in crabcoin-api, branch `omerta`. Apply `supabase/migrations/20261018030000_codcity_disc_bindings.sql` by hand after review, after PR #22's `20261018023000_codcity_match_progression.sql`. Do not apply it from cod.city. cod.city never runs that file.

The session cookie carries `link_id` (uuid). The ownership key is `codcity_links.account_id` (text). That value is `players.steam_id`, an Omerta account. Do not trust an `account_id` sent by cod.city, and do not look `account_id` up from the handler. `omerta_app` cannot read `codcity_links` under RLS. `codcity_bind_disc`, `codcity_unlink_disc`, and `codcity_disc_status` take `link_id` and resolve the account themselves.

Writes call the bind and unlink functions. Status calls `codcity_disc_status`. Do not insert, update, or delete these tables from the handler, and do not select `codcity_links` or the disc tables to answer status. `omerta_app` has `SELECT` on the disc tables and `EXECUTE` on `codcity_bind_disc`, `codcity_unlink_disc`, `codcity_disc_status`, and `codcity_purge_disc_events()`. It has no direct DML. `codcity_app` has no privileges on these tables. No new grants on `core` are required. The functions are owned by `postgres` so they can write under `FORCE ROW LEVEL SECURITY`.

## Core calls

Do not read `core` tables. Use the live signatures:

- `core.resolve_account(p_product text, p_account_id text) returns uuid`
  Call `core.resolve_account('omerta', account_id)`. `account_id` is the Omerta player. `core.resolve_account('codcity', account_id)` would mint a fresh unbanned id. Disc rows do not store the uuid.
- `core.is_globally_banned(p_illicit_id uuid) returns boolean`
- `core.effective_trust(p_illicit_id uuid) returns table(score, band, review_status, overridden)`
  Soft friction only. `band = 'review'` lowers the bind rate inside `codcity_bind_disc`. It is not a block. Never put `score`, `band`, `review_status`, or `overridden` in a response cod.city can forward to the browser.
- `core.audit(p_product text, p_actor uuid, p_action text, p_target uuid, p_detail jsonb)`
  `p_actor` is the illicit uuid, or NULL when resolve did not return one. `p_target` is the binding row's `id` uuid, or NULL when there is no row. `p_detail` is `jsonb_build_object('reason', …, 'internal_id', …, 'account_id', …)`. Product is `codcity`. Actions are `disc_bind`, `disc_unbind`, and `disc_rejected`. The fingerprint is not a uuid, so it goes in `p_detail`, not in `p_target`.
  The function calls `core.audit` after the bind or unlink row is written, inside an exception handler. An audit error must not roll back the bind or the unlink.

`core.record_signal` is not called. See the uniqueness hold below. The roles already have `EXECUTE` on it.

If `resolve_account` or `is_globally_banned` errors, or resolve returns NULL:

- New bind: the function returns `standing-unavailable` (HTTP 503). Fail closed. Do not insert a binding.
- Status: `codcity_disc_status` returns `standing: "unavailable"` and `banned: false`, and still includes the live disc rows. cod.city fails open for downloads when a live binding already exists, until a ban is actually returned. A returned ban clears that fail-open cache.
- Unlink: still allowed. Resolve is only used to fill `core.audit`'s actor. A resolve error leaves the actor NULL and the unlink still commits.

If the player is globally banned:

- The function rejects a new bind (`reason` `banned`, HTTP 403). It leaves existing rows in place.
- Status returns `standing: "banned"` and the existing rows, with no trust object.
- Unlink still succeeds.

## Account deletion and retention

`codcity_disc_bindings.account_id` references `codcity_links(account_id)` `ON DELETE CASCADE`, so deleting the account is not blocked and the ownership rows go with it.

`codcity_disc_events` has no foreign key. Deleting the account leaves the event rows in place (the history survives). `account_id` is nullable so a malformed attempt can be recorded when there is no account. It is not cleared on delete.

Unlinking the Cod City account is different from deleting it. When `codcity_links.unlinked_at` changes from null to a timestamp, `codcity_links_release_discs` sets `unlinked_at = now()` and `cooldown_until = now() + interval '24 hours'` on that account's live bindings and writes an `unlinked` event for each. Discs do not stay bound to a link that has been disconnected. Relinking the account, setting `unlinked_at` back to null, does not restore those discs. The 24 hour cooldown applies to that account's own discs too: it cannot bind the same `internal_id` until `cooldown_until`. A different account is not cooled down.

Retention is 12 months from `created_at`. Schedule this as `omerta_app`, monthly is enough. It also deletes idempotency replies older than 24 hours:

```sql
select codcity_purge_disc_events();
```

## Uniqueness hold

Still waiting on Alyx. Do not switch this in the handler.

Current behavior: partial unique index `codcity_disc_bindings_live_fingerprint` on `(internal_id) WHERE unlinked_at IS NULL`. One live row per build fingerprint, so one account holds that build. A second account gets HTTP 409 `conflict` from the unique violation inside `codcity_bind_disc`. There is no second check in the function, so dropping the index is the whole switch:

```sql
drop index if exists codcity_disc_bindings_live_fingerprint;
```

What stays either way: `codcity_disc_bindings_live_title` on `(account_id, disc_code) WHERE unlinked_at IS NULL`. One live disc of each title per account.

Alternative, not enabled: after that drop, many accounts may bind the same build fingerprint. `codcity_bind_disc` should then count live rows for that `internal_id` and pass the count to `core.record_signal` as a soft signal. No block, and no new grant. Do not add that call while the index is still there.

A repeated bind for the same account and `internal_id` while the row is still live returns HTTP 200 `{ "bound": true }`. A repeated unlink returns HTTP 200 `{ "unlinked": true }` when that account already unlinked it.

## Service auth

Disc handlers do not accept `X-CodCity-Key`. That header is the shared secret, and sending it next to the HMAC makes the signature pointless. If `X-CodCity-Key` is present on a disc route, reject the request and do not read the header as a credential.

Disc routes send two authentication headers. Compare in constant time (`crypto.timingSafeEqual` on equal-length buffers; different lengths fail without calling it).

1. `X-CodCity-Key-Id` is the public key id, `CODCITY_API_KEY_ID`. It is not a secret. Look up `CODCITY_API_SECRET` by that id. An unknown or missing id is rejected.
2. `X-CodCity-Signature` is HMAC-SHA256, base64url, over this canonical string, using `CODCITY_API_SECRET` for that key id:

```text
METHOD || "\n" || PATH || "\n" || TIMESTAMP || "\n" || KEY_ID || "\n" || hex(sha256(raw body))
```

`PATH` is the path only, with the query string removed before signing (`path.split('?')[0]`). No origin. `TIMESTAMP` is `X-CodCity-Timestamp`, unix seconds. `KEY_ID` is the `X-CodCity-Key-Id` value. Reject the request when the timestamp is missing or more than 60 seconds from the server clock. The raw body is the exact bytes hashed; an empty body hashes as the empty string. cod.city sends the same bytes it signs. The verifier strips the query the same way before recomputing the HMAC.

After the signature matches, treat that signature as a nonce. Remember it for 60 seconds. A second request that presents the same signature inside that window is a replay and is rejected, even though the timestamp is still fresh. Drop cache entries older than 60 seconds.

`link_id` is not a path segment on any disc route. Status is a POST so the id sits in the signed body.

Older Omerta routes (loadout, emotes, pills, connections, licenses, developer, Xbox-licenses) still send `X-CodCity-Key`. Disc routes do not. Those older routes are unchanged.

## Idempotency

Accept an optional `Idempotency-Key` (cod.city copies it into `idempotency_key` on the JSON body, 8–128 characters from `[A-Za-z0-9_-]`). Pass it as the last argument:

```sql
select codcity_bind_disc(link_id, disc_code, title_id, internal_id, recipe, container, idempotency_key);
select codcity_unlink_disc(link_id, internal_id, idempotency_key);
```

The stored key is `(account_id, idempotency_key, action)`. A bind key reused on unlink does not replay the bind reply. The function stores `md5` of the disc fields (bind) or of `internal_id` (unlink). The same key and action with a different hash returns HTTP 422. Replies are stored only when `status < 500` and `reason` is not `rate-limit` or `cooldown`, so those failures can be retried inside the 24 hour purge window. A missing key still uses the natural replay above (same account + fingerprint).

## Reason codes

`bound`, `unlinked`, `banned`, `standing-unavailable`, `cooldown`, `conflict`, `rate-limit`, `trust-review`, `not-owner`, `malformed`.

The functions write `codcity_disc_events`. `trust-review` is an extra event when the band is `review`; the bind continues. Do not write progression, locker, or pill tables from these handlers.

A `BEFORE UPDATE` trigger rejects any change once `unlinked_at` is set, and any change to `account_id` or `internal_id`. Unlink is the one allowed update: it sets `unlinked_at` and `cooldown_until` while the row is still live.

## Limits

Authoritative limits are inside the functions, under `pg_advisory_xact_lock(hashtext('disc:' || account_id))`, and only when `codcity_links.unlinked_at` is null for that account and link.

- 8 bind attempts per account per hour. 4 when `effective_trust.band` is `review`.
- 6 unlinks per account per 24 hours.
- After unlink, `cooldown_until` is 24 hours later. That cooldown applies to this account's own discs too, not only a disc that was sold. That account cannot bind the same `internal_id` until then. A different account is not cooled down. Relinking the Cod City account does not restore the released rows.
- cod.city also throttles per process so a loop cannot hammer Omerta. A replay of the same Idempotency-Key does not take a second local slot.

## `POST /api/integrations/codcity/discs/status`

Do not select `codcity_links` or `codcity_disc_bindings` in the handler. `omerta_app` cannot see the link row under RLS, so a direct select returns no account. Pass the session `link_id` straight through and return the jsonb:

```sql
select codcity_disc_status(link_id);
```

A missing or unlinked `link_id` is `{ "schema": 1, "standing": "unavailable", "banned": false, "discs": [] }`. When the link is live and `core.resolve_account` or `core.is_globally_banned` errors, or resolve returns null, `standing` is `unavailable` and `discs` still lists the live rows. The function does not call `core.effective_trust` and does not add trust fields.

```json
{ "link_id": "<uuid>" }
```

```json
{
  "schema": 1,
  "standing": "clear",
  "banned": false,
  "discs": [
    { "disc_code": "RVYE52", "title_id": "waw", "internal_id": "<64 hex>", "bound_at": "2026-10-18T00:00:00.000Z" }
  ]
}
```

Do not include `trust`, `score`, `band`, or `review_status`. `standing` is `clear`, `banned`, or `unavailable`. `discs` lists live rows only (`unlinked_at` is null). cod.city recomputes `complete` and strips anything except standing and the disc list before the browser sees it.

There is no `GET /api/integrations/codcity/discs/:linkId`.

## `POST /api/integrations/codcity/discs/bind`

Do not select `codcity_links` in the handler. Pass the session `link_id` straight through:

```sql
select codcity_bind_disc(link_id, disc_code, title_id, internal_id, recipe, container, idempotency_key);
```

The body cod.city sends:

```json
{
  "link_id": "<uuid>",
  "disc_code": "RVYE52",
  "title_id": "waw",
  "internal_id": "<64 hex>",
  "recipe": "codcity-disc-id/v1",
  "container": "folder",
  "idempotency_key": "optional"
}
```

Map the function's `status` and `reason` to HTTP. Success is 200 `{ "bound": true }`. Do not add trust fields. While the fingerprint index exists, a second live owner is 409 `conflict`.

## `POST /api/integrations/codcity/discs/unlink`

```json
{ "link_id": "<uuid>", "internal_id": "<64 hex>", "idempotency_key": "optional" }
```

```sql
select codcity_unlink_disc(link_id, internal_id, idempotency_key);
```

The function sets `unlinked_at` and `cooldown_until`. It does not delete the row and does not update any progress table. Success is 200 `{ "unlinked": true }`, including when this account already unlinked that fingerprint. Another account's disc is 404 `not-owner`. A ban does not block unlink.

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

- This is a revision fingerprint. Two retail extracts of the same build share an id. With `codcity_disc_bindings_live_fingerprint` in place, only one account can hold that build until unlink. It is not a per-plastic serial. The drive's BCA is not in an extracted folder. Dropping that one index is how shared builds would be allowed later.
- A modified client can invent window hashes. That creates a new id; it does not collide with a real disc unless the attacker also has that disc's header, DOL head, FST root, probe prefix, and window hashes.
- Copying the witness, or the extracted folder, copies the id. Unlink plus the 24 hour cooldown is what makes lending and resale explicit, and that same cooldown applies to the owner's own discs. The buyer is not cooled down. Relinking the Cod City account does not restore the released discs.
- Filename tricks and header-only ISO/RVZ claims do not bind.

## Bunny master files

Pending a legal and business decision. The code that mints a signed Bunny URL and proxies the master file same-origin stays in this tree. It is not an approval to ship that download path.

Signed URLs expire in 60 seconds or less and are hashed over the exact file path. Set `BUNNY_TOKEN_IP` to the egress address Bunny sees when the server fetches, and that IP is mixed into the hash too. Leave it unset to sign the path only. Production (`PORT` is set) does not 302 the browser at Bunny. A loopback developer session still can, and that redirect needs `Cross-Origin-Resource-Policy: cross-origin` on the Pull Zone if a COEP page follows it.

When a status read returns `standing: "banned"`, cod.city calls `invalidate()` on the disc entitlement cache so a previously cached completion cannot fail open.

Hosted delivery uses `CODCITY_ASSET_CDN_ORIGIN`, `CODCITY_ASSET_RELEASE`, and `BUNNY_TOKEN_AUTH_KEY`. `BUNNY_TOKEN_IP` is optional. Disc calls use `ILLICIT_API_URL`, `CODCITY_API_SECRET` as the HMAC key only, and `CODCITY_API_KEY_ID` as `X-CodCity-Key-Id`. They also send `X-CodCity-Timestamp` and `X-CodCity-Signature`. They do not send `X-CodCity-Key`. `CODCITY_API_KEY_ID` is new and is not set by this change.
