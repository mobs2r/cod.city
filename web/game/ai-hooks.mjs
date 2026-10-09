// AI plug-in contract between the game (main thread owns this file and the
// adapters) and AI modules under web/game/ai/ (owned by the AI thread:
// zombies first, then Survival, campaign and DiRECTOR actors). The AI never
// edits game files; the game never reaches into AI internals. Additions stay
// backward compatible within a version; breaking changes bump the version.
//
// The game calls   createAI(world)   exported by web/game/ai/<mode>-ai.mjs
// (Kino: mode 'zombies') and gets back an AI instance. A missing module means
// no AI (no zombies), never a crash.
//
// world (game -> AI):
//   version               AI_HOOK_VERSION
//   THREE                 three.js module
//   scene                 THREE.Scene for any extra AI visuals
//   makeTexture(image, samplerState)  original image {rgba,width,height,id} -> THREE.Texture (cached)
//   actors                actor service (web/game/kino-actors.mjs):
//                           spawn({ model, attachments: [model...], origin, yaw }) -> Promise<handle>
//                           handle: { id, skeleton: {names, parents, bind}, origin, yaw,
//                                     setTransform(origin, yawDegrees),
//                                     setPose(Float32Array bones*8: model-space qx,qy,qz,qw,tx,ty,tz,scale),
//                                     setVisible(bool), setAttachmentVisible(model, bool),
//                                     boneWorld(name) -> [x,y,z], remove() }
//                           Bullets are tested by the game against each visible actor's
//                           original per-bone hit boxes (XBoneInfo) and hit-location
//                           classes, then reported through ai.damageActor.
//   actorData             build/kino-actors.json actors (bones, parents, bind, hitBoxes, parts)
//   session               native Kino session: loadCharacter(name), loadProp(name),
//                         materialImage(name), stringTable(name)
//   trace(request)        world + brush-entity trace (original CM_BoxTrace /
//                         CM_TransformedBoxTrace): {start,end,mins?,maxs?,mask?}
//   traceWorld(request)   world only (original CM_BoxTrace)
//   map                   build/kino-map.json (windows, doors, chests, perks, power...)
//   paths                 build/kino-paths.json (original GameWorldSp node graph) or null
//   entities              parsed MapEnts entity list (spawners, structs, zones, nodes)
//   barriers              { windows, tear(windowIndex, count) }  (_zombiemode_blockers)
//   zoneFlags()           Set of script_flag tokens opened by doors / power
//   power                 { on }
//   player                { state(): {position, eyeHeight, health, maxHealth, stance, velocity, downed},
//                           damage(amount, {attacker, mod, point}) -> {health, downed} }
//   perks                 { has(perk), playerDowned() }
//   economy               { add(points, reason), get points() }
//   on(event, fn)         game events: 'door_open' {target, flags}, 'zone_flag' {flag},
//                         'power_on', 'barrier_chunk' {window, model, state},
//                         'player_damage' {amount, health}, 'player_downed', 'player_revived'
//   emit(event, data)     AI -> game HUD: 'round_start' {round}, 'round_end' {round},
//                         'game_over' {round}, 'notice' {text}
//   random()              game RNG
//
// AI instance (AI -> game):
//   step(dt)              fixed 60 Hz tick (after player movement)
//   render(dt)            per frame, before the scene is drawn
//   damageActor(actorId, {amount, weapon, hitLocation, bone, point, mod, distance})
//                         -> { killed, points }  (the AI awards points through economy)
//   onPlayerDowned()      the player's health reached zero
//   hitTest({start,end})  optional: only for AI that draws its own actors instead of
//                         using world.actors -> null | { actorId, fraction, point, hitLocation }
//   state                 debug snapshot (round, actors...)
//   dispose()
export const AI_HOOK_VERSION = 1;

// AI modules live in web/game/ai/ (this file's sibling folder).
export function aiModuleUrl(mode) {
  if (!/^[a-z0-9_-]+$/.test(mode)) throw new Error('Invalid AI mode name.');
  return new URL(`./ai/${mode}-ai.mjs`, import.meta.url).href;
}

export async function loadAIModule(mode) {
  try { return await import(aiModuleUrl(mode)); }
  catch (error) { if (/Failed to fetch|Cannot find module|ERR_MODULE_NOT_FOUND|404|error loading dynamically imported module|Importing a module script failed/i.test(String(error?.message ?? error))) return null; throw error; }
}

export function validateAIInstance(ai) {
  for (const key of ['step', 'render', 'damageActor', 'onPlayerDowned', 'dispose']) if (typeof ai?.[key] !== 'function') throw new Error(`AI instance is missing ${key}().`);
  if (ai.hitTest !== undefined && typeof ai.hitTest !== 'function') throw new Error('AI hitTest must be a function when present.');
  return ai;
}
