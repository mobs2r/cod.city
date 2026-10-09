// Original AI path graph from the resolved Kino GameWorldSp (asset type 14):
// PathData at +4: nodeCount, nodes (128-byte pathnode_t), basenodes, chain
// tables, pathVis and the node tree. pathnode_t: origin at +20, angle at +32,
// forward at +36, u16 totalLinkCount at +62, pathlink_t* at +64. pathlink_t
// (12 bytes): float fDist, u16 nodeNum, u8 disconnectCount,
// u8 negotiationLink, u8 badPlaceCount[4]. These links are the compiled
// graph the engine's A* uses; nothing here derives links from geometry.
const NODE_BYTES = 128, LINK_BYTES = 12;

export function readNativePathData(memory, gameWorldAddress) {
  const dv = (a, n) => { const b = memory.view(a, n); return new DataView(b.buffer, b.byteOffset, n); };
  const header = dv(gameWorldAddress, 48), count = header.getUint32(4), nodesAddress = header.getUint32(8);
  if (!count || count > 8192 || !nodesAddress) throw new Error('Invalid native path data.');
  const nodes = dv(nodesAddress, count * NODE_BYTES), out = [];
  for (let i = 0; i < count; i++) {
    const o = i * NODE_BYTES, linkCount = nodes.getUint16(o + 62), linksAddress = nodes.getUint32(o + 64);
    if (linkCount > 64 || (linkCount && !linksAddress)) throw new Error(`Invalid native path links at node ${i}.`);
    const lv = linkCount ? dv(linksAddress, linkCount * LINK_BYTES) : null, links = [];
    for (let k = 0; k < linkCount; k++) {
      const to = lv.getUint16(k * LINK_BYTES + 4), dist = lv.getFloat32(k * LINK_BYTES);
      if (to >= count || !Number.isFinite(dist) || dist < 0) throw new Error(`Invalid native path link ${i}->${to}.`);
      links.push({ to, dist, disconnectCount: lv.getUint8(k * LINK_BYTES + 6), negotiation: lv.getUint8(k * LINK_BYTES + 7) !== 0 });
    }
    out.push({ index: i, origin: [nodes.getFloat32(o + 20), nodes.getFloat32(o + 24), nodes.getFloat32(o + 28)], angle: nodes.getFloat32(o + 32), links });
  }
  return { count, nodes: out, visBytes: header.getUint32(28), nodeTreeCount: header.getUint32(36), gameplayReady: false };
}
