import { mapThumbnailUrl } from './map-previews.mjs';
import { readCustomization } from './customization.mjs';
import { loadCustomizationCatalog } from './customization-preview.mjs';
import { mountPlayerPreview } from './player-preview.mjs';
import { mountLoadoutCape } from './loadout-cape.mjs';
import { createEditorAssetFetch } from './editor-assets.mjs';
import { canonicalWeaponId } from './game/armory-catalog.mjs';
import { OPERATOR_EMOTES } from './operator-emotes.mjs';
import { KAYKIT_SKINS } from './cosmetics/kaykit/catalog.mjs';
import { HEAD_COSMETICS } from './cosmetics/heads/catalog.mjs';
import { cosmeticObject } from './cosmetic-glb.mjs';
import { sha256Hex } from './runtime/slice-loader.mjs';
import { resolveCustomizeStage, stageCaption, readCustomizeBudget } from './customize-favorites.mjs';
import { detectCustomizePlugins } from './customize-sections.mjs';
import { headAllowsSkinTone } from './game/head-models.mjs';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function showStill(canvas, url) {
  canvas.hidden = true;
  const host = canvas.closest('.customize-tile-art, .customize-stage') || canvas.parentElement;
  if (!host) return;
  host.classList.add('is-still');
  host.classList.remove('is-live');
  if (!url) return;
  let image = host.querySelector(':scope > .customize-still');
  if (!image) {
    image = host.ownerDocument.createElement('img');
    image.className = 'customize-still';
    image.alt = '';
    image.draggable = false;
    host.append(image);
  }
  image.src = url;
}

function previewAppearance(appearance, plugins) {
  const color = appearance?.playerColor;
  if (!color) return appearance;
  const paint = plugins?.playerColor?.paintPlayerColor;
  if (typeof paint === 'function') return paint({ ...appearance }, color, { teams: false });
  return { ...appearance, tint: color, hue: 110, saturation: 0, lightness: 50 };
}

export function mountCustomizeScene(canvas, { storage = null, profile = null, maps = [], appearance = null, mode = 'menu', plugins = null, onCaption = () => {} } = {}) {
  const noop = { dispose() {}, ready: Promise.resolve(null), stage: null, setLook() {}, playEmote() {}, setPlugins() {} };
  if (!canvas) return noop;
  let disposed = false, running = false, frame = 0, booted = false, queued = null, renderer = null, rig = null, cape = null, skinPiece = null, THREE = null, skinKey = '';
  let scene = null, camera = null, observer = null, classWatch = null, catalog = null;
  const disposables = [];
  let generation = 0, bodyKey = '', emote = null, emoteSeq = 0, time = 0, yaw = -0.65, pitch = 0.18, distance = 118, dragging = false;
  let look = appearance || readCustomization(storage);
  let stage = resolveCustomizeStage({ profile, maps, weapons: [], weaponsKnown: false });
  let pluginSet = plugins;
  let targets = [];
  let skinColor = null;
  const events = new AbortController();
  const { signal } = events;
  const budget = readCustomizeBudget(storage, mode);
  const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  const matchLive = () => {
    const body = canvas.ownerDocument?.body;
    return !!body && (body.classList.contains('in-match') || body.classList.contains('in-game') || body.classList.contains('match-loading'));
  };
  const ready = new Promise(resolve => { signal.addEventListener('abort', () => resolve(stage), { once: true }); canvas.addEventListener('codcity-customize-ready', () => resolve(stage), { once: true }); });
  const handle = {
    get stage() { return stage; },
    ready,
    dispose() { teardown(); },
    setLook(next) {
      if (next?.appearance) look = next.appearance;
      const weaponId = next?.weaponId || stage?.weapon?.id || look.weapon;
      queued = { appearance: look, weaponId };
      if (booted) void applyLook(queued);
    },
    playEmote(id) { armEmote(id); },
    setPlugins(next) { pluginSet = next || pluginSet; },
  };

  function caption() {
    const text = stageCaption(stage);
    onCaption(budget.reason ? text + ' ' + budget.reason : text);
  }

  function armEmote(id) {
    const meta = OPERATOR_EMOTES.find(item => item.id === id);
    if (!meta) { emote = null; return; }
    emote = { id, t0: performance.now(), seconds: meta.seconds, seq: ++emoteSeq };
  }

  function weaponEntry(catalog, id) {
    const weapons = catalog?.weapons ?? [];
    const wanted = id || look.weapon;
    return weapons.find(entry => entry.id === wanted) || weapons.find(entry => canonicalWeaponId(entry) === canonicalWeaponId({ id: wanted })) || null;
  }

  function finishEntry(catalog, weapon) {
    if (!weapon) return null;
    const id = look.weaponSkins?.[weapon.id] ?? look.skin;
    return catalog?.finishes?.find(entry => entry.id === id) ?? null;
  }

  function applySkin() {
    if (!rig?.root || !THREE) return;
    const plugin = pluginSet?.skinTone;
    const tone = headAllowsSkinTone(look.head) ? (look.skinTone || null) : null;
    const key = `${tone || ''}|${plugin?.configureSkinTone ? 1 : 0}|${plugin?.applySkinTone ? 1 : 0}`;
    if (key === skinKey) return;
    skinKey = key;
    if (plugin?.configureSkinTone && plugin?.applySkinTone) {
      let hooked = false;
      rig.root.traverse(node => {
        if (node.userData?.operatorPart !== 'skin' || !node.material) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          try {
            if (!material.userData?.applySkinTone) plugin.configureSkinTone(THREE, material);
            if (material.userData?.applySkinTone) hooked = true;
          } catch { /* A plain colour multiply still tints the face. */ }
        }
      });
      if (hooked) {
        try { plugin.applySkinTone(rig.root, tone || 'original'); return; } catch { /* stand-in below */ }
      }
    } else if (typeof plugin?.applySkinTone === 'function') {
      try { if (plugin.applySkinTone(rig.root, tone || 'original') !== false) return; } catch { /* stand-in below */ }
    }
    if (!tone) return;
    skinColor ??= new THREE.Color();
    skinColor.set(tone);
    rig.root.traverse(node => {
      if (node.userData?.operatorPart === 'skin' && node.material?.color) node.material.color.copy(skinColor);
    });
  }

  function syncCape() {
    cape?.dispose?.();
    cape = null;
    const style = look.cape?.style;
    if (!rig || !style || style === 'none' || !THREE) return;
    const mount = pluginSet?.cape?.mountLoadoutCape || pluginSet?.cape?.mountCape || mountLoadoutCape;
    try {
      const next = mount(THREE, rig, style);
      if (next && typeof next.update === 'function') cape = next;
      else next?.dispose?.();
    } catch {
      try { cape = mountLoadoutCape(THREE, rig, style); } catch { cape = null; }
    }
  }

  function hideBodyForSkin() {
    if (!skinPiece || !rig?.root) return;
    rig.root.traverse(node => { if (node.userData?.operatorPart) node.visible = false; });
  }

  async function mountOperatorSkin(fetchImpl, current) {
    skinPiece?.dispose?.();
    skinPiece = null;
    const skin = KAYKIT_SKINS.find(item => item.id === look.operatorSkin);
    if (!skin || !rig?.root) return;
    const response = await fetchImpl(skin.route, { cache: 'no-store' });
    if (!response.ok || !current()) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (await sha256Hex(bytes) !== skin.sha256 || !current()) return;
    const piece = await cosmeticObject(THREE, bytes, { place: 'skin' });
    if (!current()) { piece.dispose(); return; }
    rig.root.add(piece.object);
    skinPiece = piece;
    hideBodyForSkin();
  }

  async function mountBody(catalog, weaponId) {
    const mine = ++generation;
    const current = () => !disposed && mine === generation;
    skinPiece?.dispose?.();
    skinPiece = null;
    skinKey = '';
    cape?.dispose?.();
    cape = null;
    rig?.dispose?.();
    rig = null;
    const player = catalog?.players?.find(entry => entry.id === look.model) ?? catalog?.players?.[0];
    if (!player) return;
    const heads = [...(catalog.players ?? []), ...(catalog.heads ?? []), ...(catalog.characterHeads ?? []), ...HEAD_COSMETICS];
    const status = canvas.ownerDocument.createElement('p');
    const fetchImpl = createEditorAssetFetch({ preview: () => true });
    const weapon = weaponEntry(catalog, weaponId);
    try {
      const result = await mountPlayerPreview(canvas, player, status, current, previewAppearance(look, pluginSet), {
        weapon, finish: finishEntry(catalog, weapon), worldScene: scene, showcase: false, fetchImpl,
        head: heads.find(entry => entry.id === look.head) ?? null,
        gloves: catalog.players.find(entry => entry.id === look.gloves) ?? null,
        hideBackpack: !!(look.cape?.style && look.cape.style !== 'none'),
      });
      if (!current()) { result.dispose(); return; }
      rig = result;
      bodyKey = [look.model, look.head, look.operatorSkin, look.gloves].join('|');
      try { await mountOperatorSkin(fetchImpl, current); } catch (error) { console.warn('Operator skin unavailable', error?.message || error); }
      if (!current()) return;
      rig.setAppearance?.(previewAppearance(look, pluginSet));
      hideBodyForSkin();
      applySkin();
      syncCape();
      if (status.textContent) onCaption(stageCaption(stage) + ' ' + status.textContent);
    } catch (error) {
      if (current()) onCaption(stageCaption(stage) + ' Preview unavailable.');
      console.warn('Customize preview unavailable', error?.message || error);
    }
  }

  async function applyLook(next) {
    look = next.appearance || look;
    const weaponId = next.weaponId || look.weapon;
    const key = [look.model, look.head, look.operatorSkin, look.gloves].join('|');
    if (!rig || key !== bodyKey) await mountBody(catalog, weaponId);
    else {
      try {
        rig.setAppearance?.(previewAppearance(look, pluginSet));
        hideBodyForSkin();
        applySkin();
        syncCape();
        const weapon = weaponEntry(catalog, weaponId);
        await rig.setWeapon?.(weapon, finishEntry(catalog, weapon));
      }
      catch { /* The previous weapon stays until a catalog entry loads. */ }
    }
  }

  function teardown() {
    if (disposed) return;
    disposed = true;
    running = false;
    cancelAnimationFrame(frame);
    events.abort();
    observer?.disconnect();
    classWatch?.disconnect();
    classWatch = null;
    skinPiece?.dispose?.();
    skinPiece = null;
    cape?.dispose?.();
    rig?.dispose?.();
    for (const mesh of disposables) { mesh.geometry?.dispose?.(); mesh.material?.map?.dispose?.(); mesh.material?.dispose?.(); }
    renderer?.dispose?.();
    renderer?.forceContextLoss?.();
    renderer = null;
    rig = null;
    cape = null;
    const host = canvas.closest('.customize-tile-art, .customize-stage');
    host?.classList.remove('is-live');
  }

  caption();
  canvas.dataset.map = stage.map.mapId || stage.map.id || '';
  canvas.dataset.weapon = stage.weapon.id || '';
  canvas.dataset.preview = budget.mode;
  const thumb = mapThumbnailUrl(stage.map.id);
  if (budget.mode === 'still') {
    showStill(canvas, thumb);
    canvas.dispatchEvent(new Event('codcity-customize-ready'));
    return handle;
  }

  void boot();
  return handle;

  async function boot() {
    try {
      THREE = await import('./vendor/three/three.module.js');
      if (disposed) return;
      pluginSet ??= await detectCustomizePlugins();
      if (disposed) return;
      try { catalog = await loadCustomizationCatalog(); } catch { catalog = null; }
      if (disposed || matchLive()) { if (matchLive() && !disposed) teardown(); return; }
      stage = resolveCustomizeStage({ profile, maps, weapons: catalog?.weapons ?? [], weaponsKnown: true });
      canvas.dataset.map = stage.map.mapId || stage.map.id || '';
      canvas.dataset.weapon = stage.weapon.id || '';
      caption();
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(32, 1, 0.1, 800);
      camera.up.set(0, 0, 1);
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: mode === 'menu', alpha: false, powerPreference: 'low-power' });
      } catch {
        showStill(canvas, mapThumbnailUrl(stage.map.id));
        booted = true;
        canvas.dispatchEvent(new Event('codcity-customize-ready'));
        return;
      }
      renderer.setClearColor(0x102018, 1);
      renderer.outputColorSpace = THREE.SRGBColorSpace ?? renderer.outputColorSpace;
      buildRoom();
      bindInput();
      observe();
      const pending = queued;
      queued = null;
      if (pending) await applyLook(pending);
      else await mountBody(catalog, stage.weapon.id);
      booted = true;
      if (queued) await applyLook(queued);
      canvas.dispatchEvent(new Event('codcity-customize-ready'));
      if (matchLive()) { if (!disposed) teardown(); return; }
      if (!disposed) start();
    } catch (error) {
      if (!disposed) {
        showStill(canvas, thumb);
        onCaption(stageCaption(stage) + ' Preview unavailable.');
        console.warn('Customize scene unavailable', error?.message || error);
        canvas.dispatchEvent(new Event('codcity-customize-ready'));
      }
    }
  }

  function buildRoom() {
    scene.add(new THREE.HemisphereLight(0xdfe8d4, 0x1a241c, 1.15));
    const sun = new THREE.DirectionalLight(0xfff4dd, 1.25);
    sun.position.set(-40, -90, 140);
    scene.add(sun);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(150, 28), new THREE.MeshLambertMaterial({ color: 0x1c2a20 }));
    scene.add(ground);
    disposables.push(ground);
    const wallGeo = new THREE.CylinderGeometry(168, 168, 130, 36, 1, true);
    wallGeo.rotateX(Math.PI / 2);
    const wall = new THREE.Mesh(wallGeo, new THREE.MeshBasicMaterial({ color: 0x24362c, side: THREE.BackSide }));
    scene.add(wall);
    disposables.push(wall);
    const url = mapThumbnailUrl(stage.map.id);
    if (url) {
      const loader = new THREE.TextureLoader();
      loader.load(url, texture => {
        if (disposed) { texture.dispose(); return; }
        if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
        wall.material.map = texture;
        wall.material.color.set('#ffffff');
        wall.material.needsUpdate = true;
      });
    }
    const firing = stage.map.mapId === 'mp_firingrange' || String(stage.map.id || '').endsWith('mp_firingrange');
    if (!firing) return;
    const spots = [[48, -6], [74, 18], [60, -30]];
    for (const [index, spot] of spots.entries()) {
      const root = new THREE.Group();
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 16), new THREE.MeshLambertMaterial({ color: 0x6b5336 }));
      const board = new THREE.Mesh(new THREE.BoxGeometry(14, 1.2, 22), new THREE.MeshLambertMaterial({ color: index === 1 ? 0xd7c27a : 0xe8e2d2 }));
      post.position.z = 8;
      board.position.z = 28;
      root.add(post, board);
      root.position.set(spot[0], spot[1], 0);
      root.userData.phase = index * 1.37;
      root.userData.baseX = spot[0];
      scene.add(root);
      targets.push(root);
      disposables.push(post, board);
    }
  }

  function bindInput() {
    if (mode !== 'menu') return;
    canvas.tabIndex = 0;
    canvas.dataset.padKeys = '';
    canvas.setAttribute('aria-label', 'Character preview. Arrows orbit and zoom.');
    const on = (type, fn, options) => canvas.addEventListener(type, fn, { signal, ...options });
    on('pointerdown', event => {
      dragging = true;
      canvas.dataset.dragX = String(event.clientX);
      canvas.dataset.dragY = String(event.clientY);
      canvas.setPointerCapture?.(event.pointerId);
    });
    on('pointermove', event => {
      if (!dragging) return;
      const x = Number(canvas.dataset.dragX), y = Number(canvas.dataset.dragY);
      yaw -= (event.clientX - x) * 0.008;
      pitch = clamp(pitch + (event.clientY - y) * 0.004, -0.35, 0.85);
      canvas.dataset.dragX = String(event.clientX);
      canvas.dataset.dragY = String(event.clientY);
    });
    const end = () => { dragging = false; };
    on('pointerup', end);
    on('pointercancel', end);
    on('wheel', event => { event.preventDefault(); distance = clamp(distance + Math.sign(event.deltaY) * 8, 70, 210); }, { passive: false });
    on('keydown', event => {
      if (event.key === 'ArrowLeft') yaw -= 0.12;
      else if (event.key === 'ArrowRight') yaw += 0.12;
      else if (event.key === 'ArrowUp') distance = clamp(distance - 8, 70, 210);
      else if (event.key === 'ArrowDown') distance = clamp(distance + 8, 70, 210);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w < 2 || h < 2 || !renderer) return false;
    let ratio = mode === 'tile' ? 0.5 : Math.min(globalThis.devicePixelRatio || 1, 1.25);
    if (mode === 'tile') {
      const longest = Math.max(w, h) * ratio;
      if (longest > 384) ratio *= 384 / longest;
    }
    renderer.setPixelRatio(Math.max(0.2, ratio));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    return true;
  }

  function loop(now) {
    if (!running || disposed) return;
    if (matchLive()) { teardown(); return; }
    const dt = Math.min(0.05, (now - (loop.then ?? now)) / 1000) || 0;
    loop.then = now;
    time += dt;
    const spin = mode === 'tile' ? 0.22 : 0.1;
    if (!dragging && !(mode === 'menu' && reduced())) yaw += dt * spin;
    if (!(mode === 'tile' && reduced())) {
      for (const plate of targets) plate.position.x = plate.userData.baseX + Math.sin(time * 1.2 + plate.userData.phase) * 7;
    }
    if (rig) {
      let emoteState = null;
      if (emote) {
        const elapsed = (now - emote.t0) / 1000;
        if (elapsed < emote.seconds) emoteState = { id: emote.id, elapsed, seq: emote.seq };
        else emote = null;
      }
      try { rig.animate({ vel: [0, 0, 0], emote: emoteState }, dt); } catch { /* A missing clip leaves the last pose. */ }
      hideBodyForSkin();
      applySkin();
      try { cape?.update?.(reduced() ? 0 : now / 1000); } catch { /* Cape cloth is optional. */ }
    }
    if (resize()) {
      const d = distance;
      camera.position.set(Math.cos(yaw) * d, Math.sin(yaw) * d, Math.max(12, 54 + pitch * 46));
      camera.lookAt(0, 0, 36);
      renderer.render(scene, camera);
      canvas.closest('.customize-tile-art, .customize-stage')?.classList.add('is-live');
    }
    frame = requestAnimationFrame(loop);
  }

  function start() {
    if (running || disposed || budget.mode === 'still' || matchLive()) {
      if (matchLive() && !disposed) teardown();
      return;
    }
    running = true;
    loop.then = performance.now();
    frame = requestAnimationFrame(loop);
  }
  function stop() { running = false; cancelAnimationFrame(frame); }

  function observe() {
    const doc = canvas.ownerDocument;
    const onVis = () => { if (matchLive()) teardown(); else if (doc.hidden) stop(); else if (canvas.getClientRects().length) start(); };
    doc.addEventListener('visibilitychange', onVis, { signal });
    doc.addEventListener('codcity:match-start', () => teardown(), { signal });
    if (doc.body && typeof MutationObserver === 'function') {
      classWatch = new MutationObserver(() => { if (matchLive()) teardown(); });
      classWatch.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
    }
    const dialog = canvas.closest('dialog');
    dialog?.addEventListener('toggle', () => { if (matchLive()) teardown(); else if (dialog.open) start(); else stop(); }, { signal });
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(entries => {
        if (matchLive()) teardown();
        else if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio > 0)) start();
        else stop();
      }, { threshold: [0, 0.01] });
      observer.observe(canvas);
    }
    if (matchLive()) { teardown(); return; }
    if (!doc.hidden && canvas.getClientRects().length) start();
  }
}

export function mountCustomizeTile(canvas, options = {}) {
  return mountCustomizeScene(canvas, { ...options, mode: 'tile' });
}
