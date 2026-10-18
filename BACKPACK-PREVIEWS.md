# Backpack previews

`/api/backpack-preview/catalog` is a read-only projection of the existing Bunny
release. It supplies original camo metadata, selected player models and armory
preview entries. `/api/backpack-preview/file?route=...` serves only assets allowed
by that projection, with exact byte-count and SHA-256 checks. It never returns a
Bunny token, signed URL, pack index, map, sound or arbitrary requested path.

The service reuses `CODCITY_ASSET_CDN_ORIGIN`, `CODCITY_ASSET_RELEASE` and the
server-only `BUNNY_TOKEN_AUTH_KEY`. The configured release must contain
`cod-city-pack.json` and its referenced `data/` files. Missing files fail closed;
safe logs identify the source stage and HTTP status without exposing credentials.
The ordinary playable-pack and title entitlement gates remain unchanged.
`GET /api/backpack-preview/catalog` and `GET /api/backpack-preview/file` require a
signed-in account with verified title entitlements or a cod.city developer grant.
They do not send `Access-Control-Allow-Origin`. Responses are `private, no-store`.

`/web/backpack-preview.html` renders actual hashed player geometry and textures,
with drag/keyboard rotation, zoom, selected gloves, optional weapon finishes and
cape geometry. Hash parameters contain renderable cosmetic IDs, never account IDs,
sessions or ownership claims. It does not write inventory, unlocks or progression.
Missing models are labeled unavailable rather than replaced with a false preview.
Optional idle animation may fail independently of the static model and artwork.

The default operator is the hooded CIA body. Canonical armory IDs resolve to the
same original weapon variants used by the game, with equipped original or
procedural finishes and retargeted glove meshes. Capes hang behind the shoulders
and follow the equipped style. Equipping a cape removes only disconnected
upper-back backpack components from the supported outfits; the collar follows
the neck and upper-spine pose. Removing the cape restores the original backpack.
The cloth uses a rounded hem, broad fitted folds, restrained layered movement,
and a generated woven surface with subtle bump, roughness and fabric sheen.
Preview weapon changes do not equip items, mint
ownership, or write progression; unavailable assets are identified explicitly.
