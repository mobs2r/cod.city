// Shelf depth and the live status line under the channel grid.
// The Wii shelf has no ambient loop and no star field. A static wash sits
// behind the tiles. Icons are not drawn here.
// Credit: Illicit / cod.city.

function sky(doc) {
  const shell = doc.getElementById('game-shell');
  if (!shell || shell.querySelector('.menu-sky')) return;
  const root = doc.createElement('div');
  root.className = 'menu-sky';
  root.setAttribute('aria-hidden', 'true');
  const glow = doc.createElement('span');
  glow.className = 'menu-sky-glow';
  const glowB = doc.createElement('span');
  glowB.className = 'menu-sky-glow menu-sky-glow-b';
  root.append(glow, glowB);
  shell.prepend(root);
}

export function mountMenuLife(doc = document) {
  sky(doc);
  const live = doc.createElement('p');
  live.id = 'menu-live';
  live.className = 'menu-live';
  live.setAttribute('role', 'status');
  const pager = doc.querySelector('.channel-page-nav');
  if (pager) pager.before(live); else doc.querySelector('.channel-stage')?.append(live);
  return {
    enter() {},
    show(lines) {
      const text = (Array.isArray(lines) ? lines : []).filter(line => typeof line === 'string' && line).join(' · ');
      if (live.textContent !== text) live.textContent = text;
    },
  };
}
