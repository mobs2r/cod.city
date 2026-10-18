import { REQUIRED_DISCS } from './disc-identity.mjs';
import { readCheckSelection } from './disc-check.mjs';
import { discSource } from './disc-library.mjs';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const shortId = id => id ? `${id.slice(0, 8)}…${id.slice(-4)}` : '';

export function mountDiscChannel(root, { signedIn, request, onSignIn, onChanged }) {
  const pending = new Map();
  let remote = { discs: [], standing: null, trustBand: null, complete: false };
  let note = 'Choose the extracted folders for your five Wii discs.';
  let busy = false;

  function bound(code) { return remote.discs?.find(disc => disc.discCode === code) ?? null; }

  function render() {
    const rows = REQUIRED_DISCS.map(spec => {
      const owned = bound(spec.discCode);
      const local = pending.get(spec.discCode);
      const state = owned ? 'Bound to this account' : local?.status === 'read' ? 'Read on this device' : local?.status === 'needs-extraction' ? 'Extract the disc first' : local?.status === 'unreadable' ? 'Read failed' : 'Not read';
      const detail = owned ? shortId(owned.internalId) : local?.error || (local?.status === 'read' ? 'Ready to bind' : 'sys/boot.bin, bi2, fst, main.dol, and the title file');
      const actions = owned
        ? `<button type="button" class="city-button" data-unlink="${owned.internalId}" ${busy ? 'disabled' : ''}>Unlink</button>`
        : local?.status === 'read' && remote.standing !== 'banned'
          ? `<button type="button" class="city-button primary" data-bind="${spec.discCode}" ${busy ? 'disabled' : ''}>${signedIn() ? 'Bind disc' : 'Sign in to bind'}</button>`
          : '';
      return `<li class="disc-slot${owned ? ' is-bound' : ''}"><div><b>${escapeHTML(spec.title)}</b><small>${spec.discCode} · ${escapeHTML(spec.titleId)}</small><span>${escapeHTML(state)}</span><small>${escapeHTML(detail)}</small></div>${actions}</li>`;
    }).join('');
    root.innerHTML = `<header class="city-dialog-head"><div><small>cod.city · DiSC</small><h1>Disc channel</h1></div><button type="button" data-disc-close aria-label="Back to channels">×</button></header>
      <div class="city-dialog-body disc-channel"><p class="disc-lead">${remote.standing === 'banned' ? 'A global ban blocks new verification and hosted files. Unlink still works, and your rank is left alone.' : remote.complete ? 'All five discs are bound. Hosted files can load for this account.' : 'Each disc is read on this device, then bound to your Illicit account. One disc can belong to one account until you unlink it.'}${remote.trustBand === 'review' && remote.standing === 'clear' ? ' This account is under review, so verification has a lower limit.' : ''}${remote.standing === 'unavailable' ? ' Account standing could not be confirmed. Discs you already own still load. New verification stays closed.' : ''}</p>
      <ol class="disc-slots">${rows}</ol>
      <label class="disc-picker">Choose extracted disc folders<input type="file" webkitdirectory multiple ${busy ? 'disabled' : ''}></label>
      <p class="disc-note" role="status">${escapeHTML(note)}</p>
      <p class="fine-print">Unlink frees a disc so the next owner can bind it. Your rank and locker stay. After you unlink, you cannot bind that same disc again for 24 hours. A global ban blocks a new bind and new hosted files, and still lets you unlink. Images (ISO, WBFS, RVZ) are recognised and then refused: the game partition is encrypted or not decoded yet.</p></div>`;
    root.querySelector('[data-disc-close]').onclick = () => root.closest('dialog')?.close();
    root.querySelector('input').onchange = event => { const files = event.target.files; event.target.value = ''; void inspect(files); };
    root.querySelectorAll('[data-bind]').forEach(button => { button.onclick = () => void bind(button.dataset.bind); });
    root.querySelectorAll('[data-unlink]').forEach(button => { button.onclick = () => void unlink(button); });
  }

  async function refresh() {
    if (!signedIn()) { remote = { discs: [], standing: null, trustBand: null, complete: false }; return; }
    try { remote = await request('/api/discs'); }
    catch (error) { note = error.message; }
  }

  async function inspect(fileList) {
    if (!fileList?.length || busy) return;
    busy = true; note = 'Reading disc headers…'; render();
    try {
      const results = await readCheckSelection(fileList);
      pending.clear();
      for (const result of results) if (result.discCode) pending.set(result.discCode, result);
      const readable = results.filter(result => result.status === 'read').length;
      const waiting = results.filter(result => result.status === 'needs-extraction').length;
      note = readable ? `${readable} disc${readable === 1 ? '' : 's'} read. Bind each one to this account.` : waiting ? 'Those images need to be extracted before they can be verified.' : 'No required disc could be read from that selection.';
      void discSource.loadDiscFiles(fileList).catch(() => {});
    } catch (error) { note = error.message; }
    finally { busy = false; render(); }
  }

  async function bind(discCode) {
    if (!signedIn()) { onSignIn(); return; }
    const local = pending.get(discCode);
    if (!local?.witness || busy) return;
    busy = true; note = `Binding ${local.title}…`; render();
    try {
      const result = await request('/api/discs/bind', local.witness);
      note = result.review ? `${local.title} is bound. This account is under review, so later checks are stricter.` : `${local.title} is bound to this account.`;
      pending.delete(discCode);
      await refresh();
      onChanged();
    } catch (error) { note = error.message; }
    finally { busy = false; render(); }
  }

  async function unlink(button) {
    if (busy) return;
    if (button.dataset.confirm !== 'yes') { button.dataset.confirm = 'yes'; button.textContent = 'Confirm unlink'; return; }
    busy = true; note = 'Unlinking…'; render();
    try {
      await request('/api/discs/unlink', { internalId: button.dataset.unlink });
      note = 'Disc unlinked. The buyer can bind it. You cannot bind this same disc for 24 hours.';
      await refresh();
      onChanged();
    } catch (error) { note = error.message; }
    finally { busy = false; render(); }
  }

  return { async open() { note = signedIn() ? 'Choose the extracted folders for your five Wii discs.' : 'You can read discs now. Sign in before they bind to an account.'; await refresh(); render(); } };
}
