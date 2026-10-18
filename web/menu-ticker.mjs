const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
import { playerStatRows } from './player-stats.mjs';
import { MAX_RANK } from './profile.mjs';
const stat = value => Number.isFinite(Number(value)) ? Math.max(0,Math.floor(Number(value))) : 0;

export function menuTickerContent(version,profile={}) {
  const rows = playerStatRows(profile);
  return `<span>cod.city v${escapeHTML(version)}</span><span>${escapeHTML(profile.name)} · Device Stats</span><span>Rank ${Math.min(MAX_RANK, Math.max(1,stat(profile.level)))}</span>` + rows.map(([label,value]) => `<span>${escapeHTML(label)}: ${escapeHTML(value)}</span>`).join('');
}

export function menuTickerTrackMarkup(version,profile,copies=1) {
  const content=menuTickerContent(version,profile),count=Math.max(1,Math.min(32,Math.floor(copies)||1));
  const cycle=content+(count>1?`<span class="cod-ticker-copy" aria-hidden="true">${content.repeat(count-1)}</span>`:'');
  return cycle+`<span aria-hidden="true" class="cod-ticker-copy">${cycle}</span>`;
}

const signatures=new WeakMap();
// Match the multiplayer ticker, repeat to fill wide viewports, and never restart
// its animation on every clock tick unless profile content or width changes.
export function updateMenuTicker(track,version,profile) {
  if(!track)return;
  const width=track.parentElement.clientWidth;
  const signature=menuTickerContent(version,profile)+'|'+width;
  if(signatures.get(track)===signature)return;
  signatures.set(track,signature);
  track.innerHTML=menuTickerTrackMarkup(version,profile);
  const cycleWidth=track.scrollWidth/2;
  if(cycleWidth>0&&width>cycleWidth)track.innerHTML=menuTickerTrackMarkup(version,profile,Math.ceil(width/cycleWidth));
  // Keep readable speed as the number of stats grows (rather than a fixed 26s lap).
  track.style?.setProperty('--ticker-duration', Math.max(26, track.scrollWidth / 2 / 42) + 's');
}
