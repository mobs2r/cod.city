// Kenney emote atlas. A bubble sits over the head for about two seconds.
// Project: Illicit / cod.city.
const BUBBLES = {
  wave: 'bubble_faceHappy', greeting: 'bubble_faceHappy', salute: 'bubble_faceHappy', bow: 'bubble_faceHappy', yes: 'bubble_faceHappy',
  'cmu-wave': 'bubble_faceHappy', 'cmu-wave-big': 'bubble_faceHappy',
  'cmu-happy': 'bubble_laugh', cheer: 'bubble_star', victory: 'bubble_star', 'cmu-joy': 'bubble_star',
  angry: 'bubble_anger', taunt: 'bubble_anger', 'cmu-angry': 'bubble_anger',
  confused: 'bubble_question', 'cmu-shrug': 'bubble_question',
  'dance-simple': 'bubble_music', charleston: 'bubble_music',
  'cmu-charleston': 'bubble_music', 'cmu-charleston-fancy': 'bubble_music', 'cmu-macarena': 'bubble_music',
  'cmu-chicken': 'bubble_music', 'cmu-twist': 'bubble_music', 'cmu-salsa': 'bubble_music', 'cmu-russian': 'bubble_music',
  talk: 'bubble_exclamation', call: 'bubble_exclamation', point: 'bubble_exclamation', 'cmu-explain': 'bubble_exclamation',
};

export function bubbleFrameName(id) {
  return BUBBLES[id] || 'bubble_dots1';
}

let atlasPromise;
function loadAtlas() {
  atlasPromise ??= fetch(new URL('./ui/emotes/kenney_emotes_atlas.json', import.meta.url)).then(response => {
    if (!response.ok) throw Error('Emote atlas unavailable');
    return response.json();
  }).catch(error => { atlasPromise = null; throw error; });
  return atlasPromise;
}

function paintFrame(icon, name) {
  loadAtlas().then(atlas => {
    const frame = atlas.frames?.[name];
    if (!frame || !icon.isConnected) return;
    icon.style.width = frame.w + 'px';
    icon.style.height = frame.h + 'px';
    icon.style.backgroundPosition = `-${frame.x}px -${frame.y}px`;
    icon.style.backgroundSize = `${atlas.size.w}px ${atlas.size.h}px`;
  }).catch(() => {});
}

export function paintEmoteHint(toast, id, label) {
  toast.replaceChildren();
  const icon = toast.ownerDocument.createElement('span');
  icon.className = 'operator-emote-bubble';
  icon.dataset.frame = bubbleFrameName(id);
  icon.setAttribute('aria-hidden', 'true');
  icon.style.backgroundImage = 'url("/web/ui/emotes/kenney_emotes_atlas.webp")';
  toast.append(icon, toast.ownerDocument.createTextNode(label));
  paintFrame(icon, icon.dataset.frame);
}

export async function createEmoteBubble(THREE) {
  const atlas = await loadAtlas();
  const response = await fetch(new URL('./ui/emotes/kenney_emotes_atlas.webp', import.meta.url));
  if (!response.ok) throw Error('Emote atlas unavailable');
  const bitmap = await createImageBitmap(await response.blob());
  const texture = new THREE.Texture(bitmap);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(8, 9.5, 1);
  sprite.position.set(0, 0, 18);
  sprite.visible = false;
  sprite.name = 'emote-bubble';
  sprite.renderOrder = 3;
  return {
    object: sprite,
    show(id) {
      const frame = atlas.frames[bubbleFrameName(id)];
      if (!frame) { sprite.visible = false; return; }
      texture.repeat.set(frame.w / atlas.size.w, frame.h / atlas.size.h);
      texture.offset.set(frame.x / atlas.size.w, 1 - (frame.y + frame.h) / atlas.size.h);
      texture.needsUpdate = true;
      sprite.visible = true;
    },
    hide() { sprite.visible = false; },
    dispose() { material.dispose(); texture.dispose(); bitmap.close?.(); sprite.removeFromParent(); },
  };
}
