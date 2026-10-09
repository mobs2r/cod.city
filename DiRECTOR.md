# DiRECTOR

cod.city's asymmetric, ZombiU-inspired RTS versus FPS mode. This is new
cod.city gameplay, not an extracted ZombiU implementation or retail CoD balance.
The channel is locked by default under the shared verified-access policy.
The existing server-attested loopback development account can test it locally.

## Play

Two to five real clients join **DiRECTOR → Find match**. The first searcher
hosts the simulation and becomes the Director; the others are FPS survivors.
There is no bot-filled Director lobby and no Director player body to shoot.
Open a second local browser tab to test both roles. Survivors click the canvas
to start FPS controls. Preparation waits until a survivor has loaded and sent
their first state. If the Director or last survivor disconnects, the match
closes rather than pretending to migrate its AI simulation.

The Director has an orthographic view of the original map, pan/zoom, a roof
cutaway slider, survivor markers and friendly/hostile unit markers. Drag or
WASD/arrows pan, wheel zooms, Q/E changes facing. Select a unit and click a
nearby walkable floor node. Units need 400 units of separation from survivors;
traps need 128. Costs, cooldowns, positions and caps are checked on the host.
**Show deployment sites** reveals the original walkable navigation points;
use it to place accurately on narrow or multi-storey maps.
Higher cutaway heights allow placements on upper floors.

Current map support: Nuketown, Firing Range, Summit, Array and Launch. The
existing original MP collision, navigation, infantry skeletons and movement
are reused. Original Kino zombie/crawler/hellhound models and clips are
portable across these maps. Available units include the supported infantry
tiers, demolition/chemical/mine-layer soldiers, attack/explosive dogs,
juggernauts, a helicopter, zombies, crawlers, hellhounds, claymores and Betty
traps. Missing native models reject a purchase; they do not become invisible
units. The Mystery Box can be moved when its existing prop system is available.

## Rounds and resources

- Ten rounds; 20-second preparation, 75-second deployment window, cleanup
  until enemies are dead, then 15-second recovery. Survivors win by clearing
  all ten rounds; the Director wins when all survivors are eliminated.
- Director starts with 1,000 credits. Each round's grant increases by 350;
  at most 500 unused credits carry, and the balance caps at 6,000. No passive
  infinite income. Three upgrade levels per unit type are purchasable between
  rounds. New enemies gain 8% health per round and 25% per unit upgrade;
  infantry damage scales more conservatively. Live enemies cap at 10 in round
  one, rising by two each round, up to 32.
- Survivors start with 1,500 match points, earn combat rewards and receive
  500 + 100 × round on a clear. Eliminated survivors return next round with
  ammunition restored. Quick Revive provides an eight-second self-revival,
  consumes the survivor's perks, and delays the team-wipe verdict during it.
- These currencies are **match resources**, not spendable Illicit balances.
  The existing local after-action XP and verified Omerta completion path remain
  separate. Host simulation authority is not a production anti-cheat server;
  survivor bullet hits still originate on clients, with bounded host checks.

## Sectors

Up to four hub sites are selected from reachable native navigation nodes.
Each site's nearest territory is its sector. Base camp starts accessible;
other hubs require an unlock. Generic access barriers have matching player,
bullet and AI-link collision and disappear after purchase. They are new hub
barriers, not a complete retail-authored door conversion of each map.

Near a hub, **E** opens the power terminal. Initial power costs 1,000 points;
it can subsequently be shut down and restored for free. Each sector starts
with eight power, with three capacity upgrades adding four each. Installations
reserve capacity and retain it while offline. Sentries and medics stop while
power is off; friendly soldiers stop attacking/moving. Powered upgraded sectors
regenerate lost purchased soldiers after a cooldown, with stronger replacement
units. Sentries also have a per-sector cap, so increasing power cannot create
an unlimited turret stack. Dismantling only your installations releases power
and grants no refund.

| Installation | Cost | Power | Sector limit |
| --- | ---: | ---: | ---: |
| Sentry | 1,500 | 4 | 2 |
| Medical station | 1,000 | 2 | 1 |
| Friendly soldier | 2,000 | 3 | 2 |
| Jugger-Nog machine | 2,500 | 2 | 1 |
| Speed Cola machine | 2,000 | 2 | 1 |
| Double Tap machine | 2,000 | 2 | 1 |
| Quick Revive machine | 1,500 | 1 | 1 |

Drinks are separate purchases from installed powered machines. Jugger-Nog
sets 160 maximum health, Speed Cola halves reload times, Double Tap scales
fire time, and Quick Revive enables self-revival. Original machine/bottle
geometry is used when prepared, with readable coded fallback props. Bottle
presentation is currently procedural, not a claim of a retail first-person
drinking animation. The same hub purchases and power limits are available in
**solo Survival**; Survival co-op hub replication is not implemented yet.

## Wall PA and hosting

Each hub searches nearby original collision for a real wall and mounts a PA
speaker when it finds one. No floating speaker is invented in open terrain.
Director broadcasting and survivor listening are opt-in; only the Director
requests a microphone. Gain follows the nearest speaker: full within 80 units,
smoothly falling to silence at 650. Overlapping speakers never amplify it.
Leaving or muting stops tracks and closes the audio connections.

Audio is peer-to-peer WebRTC; the existing authenticated match socket carries
only bounded, role-checked negotiation messages. `/api/voice-config` requires
an authenticated shared session or the loopback developer. Configure your own
STUN/TURN servers through `CODCITY_VOICE_ICE_SERVERS` (JSON array of WebRTC
ICE server objects; see `.env.example`). Microphones require HTTPS or localhost.
No hosted TURN service or live microphone test is implied by this implementation.
Without ICE configuration, direct/LAN peers may connect but internet NAT
traversal is not guaranteed. For production, prefer short-lived TURN credentials.

Prepare your own local assets, without committing or uploading them:

```powershell
node tools/build-director-actors.mjs
node tools/build-kino-prop-bundles.mjs
node tools/build-local-pack.mjs
node server.mjs --port 4173
```

The actor builder verifies original executable/zone hashes, then writes a
hashed model bundle. The local-pack exporter includes it. A code deployment
does not ship retail assets or manufacture verified game ownership. The
existing hosted entitlement gate stays in force; loopback testing is not an
internet access grant.

Focused verification:

```powershell
node --test tests/director-campaign.test.mjs tests/director-assets.test.mjs
node --test --test-concurrency=1 "tests/**/*.test.mjs"
```

Use serial native tests when browser map instances are running: each original
database/Wasm probe has a substantial memory footprint.
