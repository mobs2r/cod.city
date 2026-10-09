// New cod.city props: readable power hubs, wall-mounted PA speakers and defense
// silhouettes. Perk machines use original bundles when available, never hidden
// success/invisible installations. Geometry is shared and disposed on exit.
import { gateIntersection } from './sector-collision.mjs';
export function createSectorWorld({ THREE, scene, trace, bundles = null }) {
  const hubs = new Map(), installations = new Map(), speakers = [], resources = [], gates = new Map(), graphs = new Map(), traps = new Map();
  const box = (x, y, z, color) => { const g = new THREE.BoxGeometry(x, y, z), m = new THREE.MeshLambertMaterial({ color }); resources.push(g, m); return new THREE.Mesh(g, m); };
  const machineModels = { juggernog: 'zombie_vending_jugg', quickrevive: 'zombie_vending_revive', speedcola: 'zombie_vending_sleight', doubletap: 'zombie_vending_doubletap' };
  function wallSpeaker(origin) {
    let best = null;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const start = [origin[0], origin[1], origin[2] + 90], end = [origin[0] + dx * 400, origin[1] + dy * 400, start[2]], t = trace({ start, end, mask: 1 });
      if (!t || t.startSolid || t.fraction >= 1 || t.fraction < .05 || best && t.fraction >= best.fraction) continue;
      best = { fraction: t.fraction, pos: [start[0] + dx * (400 * t.fraction - 5), start[1] + dy * (400 * t.fraction - 5), start[2]], yaw: Math.atan2(dy, dx) };
    }
    if (!best) return null; // no imaginary wall placement in open terrain
    const speaker = new THREE.Group(), shell = box(6, 24, 32, 0x353d38), face = box(7, 20, 26, 0x111714); speaker.add(shell, face); speaker.position.set(...best.pos); speaker.rotation.z = best.yaw; scene.add(speaker); resources.push({ dispose: () => scene.remove(speaker) }); return best.pos;
  }
  return {
    get speakers() { return speakers.map(p => p.slice()); },
    trace(request, original) { let best = original; for (const gate of gates.values()) if (gate.closed) { const hit = gateIntersection(request, gate.bounds); if (hit && (hit.startSolid || hit.fraction < best.fraction)) best = { ...hit, startSolid: hit.startSolid || best.startSolid }; } return best; },
    syncNavigation(graph) {
      let crossings = graphs.get(graph); if (!crossings) { crossings = new Map(); graphs.set(graph, crossings); }
      for (const gate of gates.values()) {
        if (!crossings.has(gate.id)) { const links = []; for (const from of graph.nodes) for (const link of from.links) { const start = [...from.origin], end = [...graph.nodes[link.to].origin]; start[2] += 30; end[2] += 30; if (gateIntersection({ start, end, mins: [-15,-15,0], maxs: [15,15,40] }, gate.bounds)) links.push([from.index, link.to]); } crossings.set(gate.id, links); }
        for (const [from, to] of crossings.get(gate.id)) graph.setBlocked(from, to, gate.id, gate.closed);
      }
    },
    update(campaign) {
      if (!campaign?.sectors) return;
      const seen = new Set(); let gateChanged = false;
      for (const sector of campaign.sectors) {
        let hub = hubs.get(sector.id);
        if (!hub) {
          const root = new THREE.Group(), base = box(34, 28, 42, 0x404d42), screen = box(28, 3, 18, 0x94cc9d); base.position.z = 21; screen.position.set(0, -15, 35); root.add(base, screen); root.position.set(...sector.origin); scene.add(root);
          hub = { root, screen }; hubs.set(sector.id, hub); const speaker = wallSpeaker(sector.origin); if (speaker) speakers.push(speaker);
          if (sector.id !== 'sector_0') {
            const base = campaign.sectors[0].origin, direction = [base[0] - sector.origin[0], base[1] - sector.origin[1]], alongX = Math.abs(direction[0]) > Math.abs(direction[1]), sign = Math.sign(direction[alongX ? 0 : 1]) || 1;
            const pos = sector.origin.slice(); pos[alongX ? 0 : 1] += sign * 90; pos[2] += 42;
            const size = alongX ? [8, 120, 84] : [120, 8, 84], mesh = box(...size, 0x687364); mesh.position.set(...pos); scene.add(mesh);
            gates.set(sector.id, { id: sector.id, mesh, closed: !sector.opened, bounds: { mins: pos.map((n, i) => n - size[i] / 2), maxs: pos.map((n, i) => n + size[i] / 2) } }); gateChanged = true;
          }
        }
        const gate = gates.get(sector.id); if (gate) { if (gate.closed !== !sector.opened) gateChanged = true; gate.closed = !sector.opened; gate.mesh.visible = gate.closed; }
        hub.screen.material.color.setHex(sector.powered ? 0x94cc9d : sector.opened ? 0xbc9d62 : 0x815952);
        for (const [i, item] of sector.installations.entries()) {
          seen.add(item.id); if (installations.has(item.id)) continue; if (item.kind === 'squad') continue;
          let mesh = bundles?.instance(machineModels[item.kind]);
          if (!mesh) {
            mesh = new THREE.Group();
            if (item.kind === 'sentry') { const base = box(24, 24, 6, 0x414b40), stem = box(7, 7, 44, 0x697263), gun = box(32, 12, 12, 0x333d32); stem.position.z = 25; gun.position.z = 50; mesh.add(base, stem, gun); }
            else { const body = box(28, 28, 55, item.kind === 'medic' ? 0xbdc8bd : 0x4b6651), panel = box(20, 3, 24, item.kind === 'medic' ? 0xac675d : 0xb7d4a2); body.position.z = 28; panel.position.set(0, -15, 35); mesh.add(body, panel); }
          }
          // A trace finds the local floor instead of floating in the nav-node air.
          const angle = i * 2.4, pos = [sector.origin[0] + Math.cos(angle) * 64, sector.origin[1] + Math.sin(angle) * 64, sector.origin[2]], t = trace({ start: [pos[0], pos[1], pos[2] + 24], end: [pos[0], pos[1], pos[2] - 80], mask: 1 });
          if (t && !t.startSolid && t.fraction < 1) pos[2] += 24 - 104 * t.fraction;
          mesh.position.set(...pos); scene.add(mesh); installations.set(item.id, mesh);
        }
      }
      for (const [id, mesh] of installations) if (!seen.has(id)) { scene.remove(mesh); installations.delete(id); }
      if (gateChanged) for (const graph of graphs.keys()) this.syncNavigation(graph);
      const armed = new Set(); for (const t of campaign.traps ?? []) { armed.add(t.id); if (!traps.has(t.id)) { const mesh = box(18, 9, 5, 0x55664b); mesh.position.set(t.pos[0], t.pos[1], t.pos[2] + 3); mesh.rotation.z = t.yaw * Math.PI / 180; scene.add(mesh); traps.set(t.id, mesh); } }
      for (const [id, mesh] of traps) if (!armed.has(id)) { scene.remove(mesh); traps.delete(id); }
    },
    bottle(kind) { const name = { juggernog: 'jugg', speedcola: 'sleight', doubletap: 'doubletap', quickrevive: 'revive' }[kind]; const original = bundles?.instance(`zombie_3rd_perk_bottle_${name}`); if (original) return original; const g = new THREE.Group(), color = { juggernog: 0x984b48, speedcola: 0x469672, doubletap: 0xa78536, quickrevive: 0x6299b6 }[kind] ?? 0x86aa6d; const body = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.3, 6, 14), new THREE.MeshLambertMaterial({ color })), neck = box(1, 1, 2, 0xc0c5aa); body.rotation.x = Math.PI / 2; neck.position.z = 4; g.add(body, neck); resources.push(body.geometry, body.material); return g; },
    dispose() { for (const h of hubs.values()) scene.remove(h.root); for (const m of installations.values()) scene.remove(m); for (const m of traps.values()) scene.remove(m); for (const g of gates.values()) scene.remove(g.mesh); for (const r of resources) r.dispose(); hubs.clear(); installations.clear(); gates.clear(); traps.clear(); graphs.clear(); },
  };
}
