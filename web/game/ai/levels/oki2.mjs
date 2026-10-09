// Okinawa "Breaking Point" (oki2) level script lite: the objective chain of maps/oki2.gsc
// on foot, with timed stand-ins where the level uses a vehicle or a weapon the game owns.
//   OBJ_1  reach the first bunker            (player near the bunker, 620 700 -192)
//   OBJ_2  satchel the artillery gun_1/2/4   ('use_complete' {target: 'gun_N'} from the game,
//                                             else standing at the gun for PLANT_SECONDS)
//   OBJ_3  move_to_hill (trigger_radius)     -> e3_hill_friendlies join
//   OBJ_4  the tunnel: Polonsky's route opens after the friendly tank is destroyed
//          (e3_tank_destroyed: vehicle -> APPROXIMATED as TANK_SECONDS after OBJ_3),
//          then e3_player_enters_tunnel
//   OBJ_5  secure the last bunker: fewer than 3 Japanese inside for a while (e3 countdown)
//          -> 'mission_complete'
const GUNS = { gun_1: [-1475.4, 1498, -198], gun_2: [-3370.4, 1675, -157], gun_4: [-4081.2, -1202.7, 56] };
const FIRST_BUNKER = [620, 700, -192], LAST_BUNKER = [-4866, -4595, 393];
export function createOki2Script() { return {
  level: 'oki2',
  PLANT_SECONDS: 1.5, // APPROXIMATED: satchel plant at a gun, used only when the game sends no 'use_complete'
  TANK_SECONDS: 20, // APPROXIMATED: e3 tank fight until e3_tank_destroyed (vehicle on the game side)
  SECURE_SECONDS: 5, // APPROXIMATED: e3 countdown_to_kill with < 3 guys inside
  init(api) {
    this.obj = 1; this.guns = new Set(); this.planting = {}; this.secure = 0; this.useEvents = false;
    api.spawnGroup('friends');
    api.emit('script', { level: 'oki2', beat: 'squad_in' });
    api.onWorldEvent('use_complete', d => { this.useEvents = true; if (GUNS[d?.target]) this.destroyGun(api, d.target); });
    api.onWorldEvent('use_hold', () => { this.useEvents = true; });
  },
  destroyGun(api, name) {
    if (this.guns.has(name)) return; this.guns.add(name);
    api.emit('script', { level: 'oki2', beat: 'gun_destroyed', gun: name });
    if (this.guns.size === Object.keys(GUNS).length && this.obj === 2) { this.obj = 3; api.emit('objective', { level: 'oki2', done: 2 }); }
  },
  step(api, dt) {
    const near = (o, r) => api.playersNear(o, r);
    if (this.obj === 1 && near(FIRST_BUNKER, 500)) { this.obj = 2; api.emit('objective', { level: 'oki2', done: 1 }); }
    if (this.obj <= 2) for (const [name, o] of Object.entries(GUNS)) {
      if (this.guns.has(name) || this.useEvents) continue; // with real use events the game decides
      this.planting[name] = near(o, 110) ? (this.planting[name] ?? 0) + dt : 0;
      if (this.planting[name] >= this.PLANT_SECONDS) this.destroyGun(api, name);
    }
    if (this.obj === 3 && api.playerIn(2192)) {
      this.obj = 4; api.spawnGroup('e3_hill_friendlies'); api.emit('objective', { level: 'oki2', done: 3 });
      api.after(this.TANK_SECONDS, () => { this.tunnelOpen = true; api.emit('script', { level: 'oki2', beat: 'tank_destroyed' }); });
    }
    if (this.obj === 4 && this.tunnelOpen && api.playerIn(1622)) { this.obj = 5; api.emit('objective', { level: 'oki2', done: 4 }); }
    if (this.obj === 5) {
      this.secure = near(LAST_BUNKER, 600) && api.axisNear(LAST_BUNKER, 700) < 3 ? this.secure + dt : 0;
      if (this.secure >= this.SECURE_SECONDS) { this.obj = 6; this.complete = true; api.emit('objective', { level: 'oki2', done: 5 }); api.emit('mission_complete', { level: 'oki2', time: api.time() }); }
    }
  },
}; }
export default createOki2Script;
