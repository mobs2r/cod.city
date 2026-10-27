// In-match XP and rank toasts. The after-action report still owns the total.
import { rankForXP } from '../profile.mjs';

export function mountXpFeedback({ xp = () => 0, root = () => document.querySelector('.city-match') || document.body, onLevel = () => {} } = {}) {
  let session = 0, level = rankForXP(xp()).level;
  const style = document.createElement('style');
  style.textContent = '.cod-xp-toast,.cod-rank-toast{position:absolute;left:50%;z-index:8;transform:translateX(-50%);pointer-events:none;font:700 13px/1.2 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase}.cod-xp-toast{bottom:18%;color:#f4e2a8;text-shadow:0 2px 0 #000}.cod-rank-toast{top:16%;padding:.7rem 1.2rem;color:#1a1408;background:#e7c36a;box-shadow:0 8px 24px #0008}';
  document.head.append(style);
  const show = (className, text) => {
    const host = root(); if (!host) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const node = document.createElement('div');
    node.className = className; node.textContent = text; host.append(node);
    setTimeout(() => node.remove(), className === 'cod-rank-toast' ? 2800 : 1600);
  };
  const onStart = () => { session = 0; level = rankForXP(xp()).level; };
  const onAward = event => {
    const gain = Number(event.detail?.xp) || 0;
    if (gain > 0) { session += gain; show('cod-xp-toast', `+${gain} XP ${event.detail.label || ''}`.trim()); }
    const next = rankForXP(xp() + session);
    if (next.level > level) { level = next.level; show('cod-rank-toast', next.level >= 55 ? 'MAX RANK' : `Rank ${next.level}`); onLevel(next); }
  };
  document.addEventListener('codcity:match-start', onStart);
  document.addEventListener('codcity:xp', onAward);
  return () => { style.remove(); document.removeEventListener('codcity:match-start', onStart); document.removeEventListener('codcity:xp', onAward); };
}
