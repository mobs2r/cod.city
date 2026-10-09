import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PRODUCT } from '../web/product.mjs';
import { SOURCES } from '../web/model.mjs';

// Scope/catalog only: detecting a package or declaring a campaign target must
// never promote it to a converted map, working co-op mission or playable mode.
export function buildProductScope(index) {
  if (!Array.isArray(index?.sources) || !index.catalog) throw new Error('A source content index is required.');
  const sourceIds = new Set(SOURCES.map(source => source.discId));
  const maps = new Map();
  for (const [key, mode] of [['multiplayerMapPackages', 'multiplayer'], ['zombieMapPackages', 'zombies'], ['survivalMapPackages', 'survival']]) {
    for (const entry of index.catalog[key] ?? []) {
      if (!sourceIds.has(entry.source) || typeof entry.name !== 'string' || !/^[a-z0-9_]+$/.test(entry.name)) throw new Error('Invalid source map package.');
      const id = `${entry.source}:${entry.name}`;
      const map = maps.get(id) ?? { id, source: entry.source, name: entry.name, sourceModes: [], status: 'indexed-not-converted', gameplayReady: false };
      if (!map.sourceModes.includes(mode)) map.sourceModes.push(mode);
      maps.set(id, map);
    }
  }
  const gates = ['mission-content-converted', 'player-spawn-and-revive', 'per-player-inventory', 'mission-triggers-and-script-ownership', 'checkpoint-save-and-restart', 'cinematics-and-failure-states', 'network-replication', 'eight-player-mission-verification'];
  return {
    schemaVersion: 1,
    product: PRODUCT.name,
    focus: PRODUCT.focus,
    mechanicsBase: PRODUCT.mechanicsBase,
    contentBoundary: PRODUCT.catalogScope,
    armory: { policy: PRODUCT.armoryPolicy, mysteryBox: true, multiplayerLoadouts: true, survivalTerminals: true, wonderWeaponsAcrossModes: true, status: 'target-not-integrated' },
    maps: [...maps.values()],
    mapCounts: { uniqueSourceMapsIndexed: maps.size, convertedAndPlayable: 0 },
    campaigns: SOURCES.map(source => {
      const donor = index.sources.find(entry => entry.discId === source.discId);
      return { source: source.discId, title: source.title, contentFormat: donor?.format ?? 'not-indexed', knownMissionModuleCandidates: donor?.campaignModules ?? [], status: 'planned-mission-adaptation-required', maxPlayersTarget: PRODUCT.cooperativePlayerTarget, gameplayReady: false, pendingGates: [...gates] };
    }),
    gameplayReady: false,
    notes: ['Source map indexing is not playable map conversion.', 'Mission module candidates are not a complete campaign mission inventory.', 'Campaign co-op is new adaptation work, not presumed native donor support.', 'Only user-supplied map/content packages are included; other releases require their corresponding assets.'],
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const index = JSON.parse(await readFile(new URL('../build/content-index.json', import.meta.url), 'utf8'));
  const scope = buildProductScope(index);
  await writeFile(new URL('../build/product-scope.json', import.meta.url), JSON.stringify(scope, null, 2) + '\n');
  console.log(`${scope.product}: ${scope.maps.length} source maps indexed; ${scope.campaigns.length} campaign targets; gameplayReady=false.`);
}
