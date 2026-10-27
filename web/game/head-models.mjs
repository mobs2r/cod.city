// Head xmodels the player can wear. The id is the retail asset name when it
// matches the known head grammar. Hats and hair stay on the cosmetic list.
export const CREW = Object.freeze([
  Object.freeze({ id: 'takeo', name: 'Takeo', patterns: Object.freeze(['c_jap_takeo', 'takeo']) }),
  Object.freeze({ id: 'nikolai', name: 'Nikolai', patterns: Object.freeze(['c_rus_nikolai', 'nikolai']) }),
  Object.freeze({ id: 'dempsey', name: 'Dempsey', patterns: Object.freeze(['c_usa_dempsey', 'dempsey']) }),
  Object.freeze({ id: 'richtofen', name: 'Richtofen', patterns: Object.freeze(['c_ger_richtofen', 'richtofen']) }),
]);

const HEAD_ID = /^[a-z][a-z0-9_]{0,31}$/;
const XMODEL = /^(?:c|char|charw|view)_[a-z0-9_]+$/;
const NOT_HEAD = /behead|gib|viewhand|weapon|corpse|headlight|headset|headshot|helmet|headgear|head_icon/;
const HEADISH = /(?:^|_)head(?:$|[_\d])|headalias/;
const CREW_WORD = /(?:^|_)(?:takeo|nikolai|dempsey|richtofen)(?:$|_)/;
const BO_DONOR = /^c_(?:usa_cia|rus_spet)_mp_body_standard$/;
const ZOMBIE = /zombie|zom_|_zt(?:_|$)|_zm(?:_|$)/;
const BAKED = /takeo|nikolai|dempsey|richtofen|zombie|zom_|mason|woods|hudson|reznov|price|soap|ghost/;

export function classifyHeadModel(asset) {
  const id = String(asset?.id ?? asset?.name ?? '').trim().toLowerCase();
  if (!HEAD_ID.test(id) || NOT_HEAD.test(id) || !XMODEL.test(id)) return { ok: false, id };
  const crew = CREW_WORD.test(id);
  if (!HEADISH.test(id) && !BO_DONOR.test(id) && !crew) return { ok: false, id };
  const group = crew || ZOMBIE.test(id) || asset?.game === 'zombies' ? 'Zombies'
    : asset?.game === 'waw' || /^char(?:w)?_/.test(id) ? 'World at War'
    : 'Black Ops';
  return {
    ok: true,
    id,
    name: displayName(id, asset?.name),
    group,
    tintSkin: asset?.tintSkin === false ? false : asset?.tintSkin === true ? true : !BAKED.test(id),
    game: group === 'World at War' ? 'waw' : group === 'Zombies' ? 'zombies' : 'bo',
    file: typeof asset?.file === 'string' ? asset.file : '',
  };
}

function displayName(id, given) {
  if (typeof given === 'string' && given && given !== id && !given.includes('_') && given.length <= 40) return given;
  if (id === 'c_usa_cia_mp_body_standard') return 'CIA';
  if (id === 'c_rus_spet_mp_body_standard') return 'Spetsnaz';
  const zombie = id.match(/^c_ger_zombie_head(\d+)$/);
  if (zombie) return `Zombie head ${zombie[1]}`;
  if (id === 'c_zom_quad_head') return 'Quad head';
  for (const member of CREW) {
    if (!id.includes(member.id)) continue;
    if (/_head(?:$|[_\d])/.test(id)) return `${member.name} (head)`;
    if (/_body|_fb$/.test(id)) return `${member.name} (body)`;
    return member.name;
  }
  return id.replace(/^c_/, '').replace(/^charw_/, '').replace(/^char_/, '').replace(/_/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
}

// outfit and default clear the choice. Anything else must classify.
export function acceptHeadId(value) {
  const id = String(value ?? '').trim().toLowerCase();
  if (!id) return null;
  if (id === 'outfit' || id === 'default') return 'outfit';
  const row = classifyHeadModel({ id });
  return row.ok ? row.id : null;
}

export function headAllowsSkinTone(id, flag) {
  if (flag === false) return false;
  if (flag === true) return true;
  const row = classifyHeadModel({ id });
  if (!row.ok) return true;
  return row.tintSkin;
}

export function characterHeadOptions(rows) {
  const groups = { 'Black Ops': [], 'World at War': [], Zombies: [] };
  const seen = new Set();
  for (const row of rows ?? []) {
    const classified = classifyHeadModel(row);
    if (!classified.ok || seen.has(classified.id)) continue;
    seen.add(classified.id);
    groups[classified.group].push({
      id: classified.id,
      name: classified.name,
      group: classified.group,
      tintSkin: classified.tintSkin,
      file: classified.file,
      route: row.route,
      sha256: row.sha256,
      textures: row.textures,
    });
  }
  return groups;
}

export function enumerateHeads(assets) {
  const heads = [];
  const seen = new Set();
  for (const asset of assets ?? []) {
    const classified = classifyHeadModel(asset);
    if (!classified.ok || seen.has(classified.id)) continue;
    seen.add(classified.id);
    heads.push(classified);
  }
  const byGame = { 'Black Ops': 0, 'World at War': 0, Zombies: 0 };
  for (const head of heads) byGame[head.group] += 1;
  const crew = {};
  for (const member of CREW) crew[member.id] = heads.filter(head => head.id.includes(member.id));
  return { heads, byGame, crew };
}
