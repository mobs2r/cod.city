import { loadoutForMode, normalizeProfile, rankForXP } from '../profile.mjs';
import { normalizeCustomization } from '../customization.mjs';
import { normalizeNameStyle } from './match-presentation.mjs';
import { playerUnlocks } from '../player-unlocks.mjs';
import { normalizeBotSettings, BOT_MODES } from './mp-bot-settings.mjs';

export const PLAYLISTS = Object.freeze([
  { id: 'tdm', name: 'Team Deathmatch', description: 'Two teams. Every elimination counts.', teams: true, limit: 75, seconds: 600 },
  { id: 'ffa', name: 'Free For All', description: 'Every player for themselves.', teams: false, limit: 30, seconds: 600 },
  { id: 'dom', name: 'Domination', description: 'Capture and hold A, B and C.', teams: true, limit: 200, seconds: 1200 },
  { id: 'ctf', name: 'Capture the Flag', description: 'Bring their flag home. Protect yours.', teams: true, limit: 3, seconds: 600 },
  { id: 'sd', name: "Search N’ Destroy", description: 'One life. Plant or defuse the bomb.', teams: true, limit: 4, seconds: 120 },
  { id: 'hq', name: 'Headquarters', description: 'Capture the HQ and hold it. Holders do not respawn.', teams: true, limit: 250, seconds: 600 },
  { id: 'infected', name: 'Infected', description: 'Killed survivors join the infected. Infected fight with melee only.', teams: false, limit: null, seconds: 300 },
  { id: 'director', name: 'DiRECTOR', description: 'One player directs the enemies and traps. Everyone else survives.', teams: false, limit: null, seconds: 900 },
]);

// bots: the lobby's multiplayer bot option ({enabled, lobbySize, difficulty}; mp-bot-match.mjs).
export function createMatchConfig({ mode, mapId, source, playlist = 'tdm', profile, appearance, players = 1, account, progress, bots }) {
  if (!['multiplayer', 'zombies', 'survival', 'coop'].includes(mode)) throw new Error('Unknown game mode.');
  if (typeof mapId !== 'string' || !/^[a-z0-9_:-]+$/.test(mapId) || typeof source !== 'string' || !/^[A-Z0-9]{6}$/.test(source)) throw new Error('Invalid map selection.');
  if (!Number.isInteger(players) || players < 1 || players > (mode === 'multiplayer' ? 24 : 8)) throw new Error('Invalid player count.');
  if (mode === 'multiplayer' && !PLAYLISTS.some(entry => entry.id === playlist)) throw new Error('Unknown multiplayer playlist.');
  const playerProfile = normalizeProfile(profile);
  const unlocks = playerUnlocks({ account, progress, localLevel: rankForXP(playerProfile.xp).level });
  return { schema: 1, mode, mapId, source, playlist: mode === 'multiplayer' ? playlist : null,
    player: { name: playerProfile.name, clan: playerProfile.clan, nameStyle: playerProfile.nameStyle, loadout: loadoutForMode(playerProfile, mode, unlocks.level), appearance: normalizeCustomization(unlocks.customization ? appearance : undefined) }, players,
    progressionWeapons: mode === 'zombies' || mode === 'survival', network: players > 1 ? mode === 'multiplayer' ? 'multiplayer-required' : 'cooperative-required' : 'local',
    ...(mode === 'multiplayer' && BOT_MODES.includes(playlist) ? { bots: normalizeBotSettings(bots) } : {}) };
}

// Renderer-independent authoritative rules. Only the game runtime should call
// these after collision/damage/objective validation; menus never grant kills/XP.
// Timing/scoring are cod.city rules, not recompiled retail gameplay.
export class MultiplayerRules {
  constructor(playlist, players, { initialInfected = players?.[0]?.id } = {}) {
    this.definition = PLAYLISTS.find(entry => entry.id === playlist);
    if (!this.definition || !Array.isArray(players) || players.length < 2 || players.length > 24) throw new Error('A valid playlist and 2–24 players are required.');
    const seen = new Set();
    this.players = new Map(players.map((player, index) => {
      if (typeof player.id !== 'string' || !player.id || seen.has(player.id)) throw new Error('Player IDs must be unique.');
      seen.add(player.id);
      const team = this.definition.teams ? player.team ?? index % 2 : player.id;
      if (this.definition.teams && ![0, 1].includes(team)) throw new Error('Invalid team.');
      return [player.id, { id: player.id, team, alive: true, kills: 0, deaths: 0, score: 0, infected: false, loadout: player.loadout ? structuredClone(player.loadout) : null, equipment: player.loadout ? structuredClone(player.loadout) : null }];
    }));
    if (this.definition.teams && new Set([...this.players.values()].map(player => player.team)).size !== 2) throw new Error('Both teams need players.');
    this.scores = [0, 0]; this.remaining = this.definition.seconds; this.phase = 'active'; this.winner = null;
    this.points = { A: null, B: null, C: null }; this.flags = [{ carrier: null, home: true }, { carrier: null, home: true }];
    this.bomb = null; this.domAccumulator = 0; this.round = 1; this.attackers = 0;
    if (playlist === 'infected') {
      if (!this.players.has(initialInfected)) throw new Error('Initial infected player is absent.');
      this.infect(this.players.get(initialInfected));
    }
  }
  player(id) { const player = this.players.get(id); if (!player) throw new Error('Unknown player.'); return player; }
  infect(player) {
    player.infected = true; player.team = 'infected'; player.alive = true;
    player.equipment = { meleeOnly: true, primary: null, secondary: null, grenades: 0, appearance: 'source-zombie', voice: 'source-zombie' };
  }
  canAttack(id, kind) {
    const player = this.player(id);
    return this.phase === 'active' && player.alive && (!player.infected || kind === 'melee');
  }
  kill(attackerId, victimId, kind = 'bullet') {
    if (this.phase !== 'active') return false;
    const victim = this.player(victimId), attacker = attackerId == null ? null : this.player(attackerId);
    if (!victim.alive || attacker && !this.canAttack(attackerId, kind)) return false;
    if (attacker && attacker !== victim && this.definition.teams && attacker.team === victim.team) return false;
    if (this.definition.id === 'infected' && attacker && attacker !== victim && attacker.infected === victim.infected) return false;
    victim.alive = false; victim.deaths++;
    for (const flag of this.flags) if (flag.carrier === victimId) { flag.carrier = null; flag.home = false; }
    if (attacker && attacker !== victim) {
      attacker.kills++; attacker.score++;
      if (this.definition.id === 'tdm') this.scores[attacker.team]++;
      if (this.definition.id === 'ffa' && attacker.score >= this.definition.limit) this.finish(attacker.id);
    }
    if (this.definition.id === 'infected') {
      this.infect(victim);
      if ([...this.players.values()].every(player => player.infected)) this.finish('infected');
    } else if (this.definition.id === 'sd') {
      if (![...this.players.values()].some(player => player.team === this.attackers && player.alive) && !this.bomb) this.winRound(1 - this.attackers);
      else if (![...this.players.values()].some(player => player.team !== this.attackers && player.alive)) this.winRound(this.attackers);
    }
    this.checkScore(); return true;
  }
  respawn(id) {
    const player = this.player(id);
    if (this.phase !== 'active' || this.definition.id === 'sd' || player.alive) return false;
    player.alive = true; return true;
  }
  capturePoint(point, id) {
    const player = this.player(id);
    if (this.definition.id !== 'dom' || this.phase !== 'active' || !player.alive || !Object.hasOwn(this.points, point)) return false;
    this.points[point] = player.team; return true;
  }
  takeFlag(owner, id) {
    const player = this.player(id);
    if (this.definition.id !== 'ctf' || this.phase !== 'active' || !player.alive || ![0, 1].includes(owner) || this.flags[owner].carrier) return false;
    if (owner === player.team) { this.flags[owner].home = true; return true; }
    this.flags[owner] = { home: false, carrier: id }; return true;
  }
  captureFlag(id) {
    const player = this.player(id), enemy = this.flags[1 - player.team];
    if (this.definition.id !== 'ctf' || this.phase !== 'active' || !player.alive || enemy?.carrier !== id || !this.flags[player.team].home) return false;
    this.scores[player.team]++; enemy.home = true; enemy.carrier = null; this.checkScore(); return true;
  }
  plantBomb(id, site) {
    const player = this.player(id);
    if (this.definition.id !== 'sd' || this.phase !== 'active' || this.bomb || !player.alive || player.team !== this.attackers || !['A', 'B'].includes(site)) return false;
    this.bomb = { site, remaining: 45 }; return true;
  }
  defuseBomb(id) {
    const player = this.player(id);
    if (this.definition.id !== 'sd' || this.phase !== 'active' || !this.bomb || !player.alive || player.team === this.attackers) return false;
    this.winRound(player.team); return true;
  }
  winRound(team) { this.scores[team]++; this.bomb = null; this.phase = 'round-ended'; this.winner = team; this.checkScore(); }
  nextRound() {
    if (this.phase !== 'round-ended') return false;
    this.round++; this.attackers = 1 - this.attackers; this.remaining = this.definition.seconds; this.phase = 'active'; this.winner = null;
    for (const player of this.players.values()) player.alive = true;
    return true;
  }
  tick(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) throw new Error('Invalid match timestep.');
    if (this.phase !== 'active') return;
    const elapsed = Math.min(seconds, this.definition.id === 'sd' && this.bomb ? this.bomb.remaining : this.remaining);
    this.remaining = Math.max(0, this.remaining - elapsed);
    if (this.definition.id === 'dom') {
      this.domAccumulator += elapsed;
      while (this.domAccumulator >= 5 && this.phase === 'active') {
        this.domAccumulator -= 5;
        for (const team of Object.values(this.points)) if (team !== null) this.scores[team]++;
        this.checkScore();
      }
    }
    if (this.definition.id === 'sd' && this.bomb) {
      this.bomb.remaining = Math.max(0, this.bomb.remaining - elapsed);
      if (!this.bomb.remaining) this.winRound(this.attackers);
    } else if (!this.remaining && this.phase === 'active') {
      if (this.definition.id === 'sd') this.winRound(1 - this.attackers);
      else if (this.definition.id === 'infected') this.finish('survivors');
      else if (this.definition.teams) this.finish(this.scores[0] === this.scores[1] ? 'draw' : this.scores[0] > this.scores[1] ? 0 : 1);
      else {
        const ranking = [...this.players.values()].sort((a, b) => b.score - a.score);
        this.finish(ranking[0].score === ranking[1].score ? 'draw' : ranking[0].id);
      }
    }
  }
  checkScore() { if (this.definition.teams) for (const team of [0, 1]) if (this.scores[team] >= this.definition.limit) this.finish(team); }
  finish(winner) { this.phase = 'ended'; this.winner = winner; }
}
