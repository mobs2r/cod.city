# Campaign implementation order

Prioritize World War II: **CoD 3 and World at War**, then Black Ops (Cold War),
then Modern Warfare Reflex and MW3. Keep one shared cod.city progression and
inventory, not separate products or economies for donor games.

## Current verified scope — 2026-10-09

- World at War: Makin is a **local campaign preview**, with original world,
  collision, entities, trigger volumes and soldier bodies. Its script adapter
  is partial; movement, soldier animations and first-person weapons still use
  Black Ops implementations/stand-ins. It is not a complete faithful campaign.
  Browser inspection still shows missing materials and soldier ground/pose
  alignment defects; these need fixing before calling the scene polished.
- The Makin preview now has trigger-driven objective guidance, an uninterrupted
  1.5-second Use hold at the real demolition trigger, a bayonet counter prompt,
  damage feedback, gradual health recovery, hit markers, and mission
  failure/completion results with full mission restart. AI initialization
  failure stops launch instead of silently starting an empty world.
- CoD 3: the local Wii disc contains 14 mission bundles. Saint-Lo uses a KAPF
  directory (version about 2.06), not a WaW fastfile. The new bounded directory
  reader validates sections/chunks/file names; it does **not** decode geometry,
  collision, animations or scripts and cannot launch a campaign.
- Saint-Lo's inspected bundle contains BUILD (117 file entries), ANIM (16),
  AUDIO (1), FLI (1), STRING (1). Unknown payload/address words are preserved,
  not interpreted as pointers or guessed offsets.

Inspect a locally prepared bundle without committing game content:

```powershell
node tools/inspect-cod3-bundle.mjs .runtime/analysis/cod3-campaign/DATA/files/sp/saint_lo/saint_lo.cod
```

## Remaining acceptance gates

1. CoD 3 payload/world/collision decoding, then Saint-Lo's actual mission
   script, objectives, actors, weapons, audio, checkpoints and ending.
2. WaW first-person rigs/weapons/audio, scripted cinematics and interactions,
   real checkpoint restore, mission selection/unlocks and transitions. Verify
   Makin from start to extraction using ordinary player inputs before adding
   the remaining missions to the playable selector.
3. Validate every WWII mission end-to-end. Headless script tests and debug
   traversal are diagnostic evidence, not proof of retail campaign parity.
4. Only then proceed through the later eras above.

No disc images, extracted retail payloads or secrets belong in Git. Keep
unfinished campaigns disabled; do not change gameplayReady just to expose them.

## Account progression

Create-a-class and player customization require level 4. Verified accounts use
Omerta's server-returned progress; offline development uses clearly separate
local XP. Match setup rejects saved custom selections below the threshold.
Omerta also rejects equip mutations below level 4 and returns the default
loadout for old equipped records until that account reaches level 4. Inventory
ownership is preserved.

`CODCITY_API_SECRET` is the Omerta integration key and session cookie secret.
It stays on the web service. Match workers use `CODCITY_MATCH_TICKET_KEY`
for tickets and `CODCITY_MATCH_PROXY_KEY` (or `CODCITY_MATCH_SERVER_KEY`)
for the proxy and for signed admin, presence, and report calls. Those
values must differ. Never place any of them in browser assets, localStorage,
or an asset pack.

Before a match ticket is issued, cod.city asks Omerta
`GET /api/integrations/codcity/eligibility/:link_id`. Omerta at `4ebd90e`
does not serve that route yet. Only an HTTP 404 keeps the previous
behaviour. Any other error refuses the ticket. Account XP is not awarded
from Combat Training or from a browser result. Omerta's
`awardCodcityMatchProgress` is the writer, and the rules are in
`docs/omerta-progress-api.md`. A missing career row should be a 404 so the
menu keeps the locker level.
