import { chatText, relayNameStyle } from './chat-protocol.mjs';
import { paintRichText } from './kill-feed.mjs';
import { readProfile } from '../profile.mjs';
import {chatLibrary,emoteCompletion,insertEmote,localChatMessage} from './chat-emotes.mjs';
import { steamEmoteProxyPath } from './steam-emote-image.mjs';
import { bindMuteClicks, muteChipMarkup, personalMutes } from './personal-mute.mjs';

const displayImage = emote => emote.provider === 'steam' ? steamEmoteProxyPath(emote.url) || emote.url : emote.url;
const showMissingImage = (img, code) => {
  img.onerror = () => {
    const fallback = img.ownerDocument.createElement('span');
    fallback.className = 'match-emote-missing'; fallback.textContent = code;
    img.replaceWith(fallback);
  };
};

export function mountMatchChat({ parent, canvas, net, input, capture, freePointer = false }) {
  const doc = parent.ownerDocument, win = doc.defaultView, abort = new AbortController();
  const root = doc.createElement('section'); root.className = 'match-chat'; root.setAttribute('aria-label', 'Match chat');
  root.innerHTML = '<div class="match-chat-feed" role="log" aria-live="polite"></div><form hidden><label><span>ALL</span><input aria-label="Chat message" maxlength="240" autocomplete="off" placeholder="Message…"></label><button type="button" data-emotes aria-label="Emotes">☺</button><button type="submit">Send</button></form><section class="match-emotes" hidden><input type="search" aria-label="Search emotes" placeholder="Search your emotes"><div></div><button type="button" data-more hidden>More emotes</button><small></small></section><small class="match-chat-keys">Y All · U Team</small>';
  parent.append(root);
  bindMuteClicks(root);
  const styles=doc.createElement('link');styles.rel='stylesheet';styles.href=new URL('./match-chat.css',import.meta.url).href;root.append(styles);
  const feed = root.querySelector('[role=log]'), form = root.querySelector('form'), field = form.querySelector('input'), label = form.querySelector('span');
  const picker = root.querySelector('.match-emotes'), search = picker.querySelector('input'), grid = picker.querySelector('div'), note = picker.querySelector('small'), more = picker.querySelector('[data-more]');
  const suggestions=doc.createElement('div');suggestions.className='match-emote-suggestions';suggestions.id='match-emote-suggestions';suggestions.hidden=true;suggestions.setAttribute('role','listbox');suggestions.setAttribute('aria-label','Emote suggestions');root.append(suggestions);
  field.setAttribute('role','combobox');field.setAttribute('aria-autocomplete','list');field.setAttribute('aria-controls',suggestions.id);field.setAttribute('aria-expanded','false');
  const status=doc.createElement('small');status.className='match-emote-status';status.setAttribute('role','status');status.hidden=true;root.append(status);
  let open = false, disposed = false, channel = 'all', library = [], loaded = false, offset = 0;
  let loading=null,completion=null,selected=0;
  function hideSuggestions(){suggestions.hidden=true;field.setAttribute('aria-expanded','false');field.removeAttribute('aria-activedescendant');completion=null;}
  function insert(e,start=field.selectionStart??field.value.length,end=field.selectionEnd??start){const result=insertEmote(field.value,start,end,e);if(!result)return;field.value=result.value;field.focus();field.setSelectionRange(result.caret,result.caret);hideSuggestions();}
  function complete(){
    const previous=completion;completion=emoteCompletion(field.value,field.selectionStart??field.value.length,library);
    if(!open||!picker.hidden||field.selectionStart!==field.selectionEnd||!completion?.matches.length){hideSuggestions();return;}
    if(previous?.start!==completion.start||previous?.end!==completion.end)selected=0;
    selected=Math.min(selected,completion.matches.length-1);suggestions.replaceChildren();
    completion.matches.forEach((e,i)=>{const b=doc.createElement('button');b.type='button';b.id=`match-emote-option-${i}`;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===selected));const img=doc.createElement('img');img.src=displayImage(e);img.alt='';img.referrerPolicy='no-referrer';showMissingImage(img,e.code);b.append(img,doc.createTextNode(e.code));b.onpointerdown=e=>e.preventDefault();b.onclick=()=>insert(e,completion.start,completion.end);suggestions.append(b);});
    suggestions.hidden=false;field.setAttribute('aria-expanded','true');field.setAttribute('aria-activedescendant',`match-emote-option-${selected}`);
  }
  async function loadLibrary(){
    if(loaded)return library;if(loading)return loading;
    status.textContent=note.textContent='Loading your emotes…';status.hidden=!open;
    loading=(async()=>{try{
      const res=await fetch('/api/account/emotes',{signal:abort.signal,cache:'no-store'}),data=await res.json();if(disposed)return [];
      library=res.ok?chatLibrary(data.emotes):[];loaded=res.ok;
      status.textContent=note.textContent=res.ok?(library.length?'':'No emotes yet. Link Steam, Twitch, Kick, Discord or Telegram on Omerta Chat.'):(data.error||'Could not load your emotes. Reopen chat to retry.');
    }catch{if(!disposed){library=[];status.textContent=note.textContent='Could not load your emotes. Reopen chat to retry.';}}
    finally{loading=null;if(!disposed){status.hidden=!open||!status.textContent;complete();if(!picker.hidden)populate();}}
    return library;})();return loading;
  }
  function append(data) {
    const speaker = { name: data.name, clan: data.clan || '' };
    if (personalMutes.textMuted(speaker)) return;
    const line = doc.createElement('p'), who = doc.createElement('b');
    who.textContent = `${data.channel === 'team' ? '[TEAM] ' : ''}${String(data.name || 'Player').slice(0, 24)}: `;
    const style = relayNameStyle(data.nameStyle);
    if (style && who.style) {
      if (style.color) who.style.color = style.color;
      if (style.font) who.style.fontFamily = `"${style.font}", Arial, sans-serif`;
    }
    line.append(who);
    const chips = muteChipMarkup(speaker);
    if (chips) {
      const holder = doc.createElement('span');
      if (typeof holder.insertAdjacentHTML === 'function') holder.insertAdjacentHTML('beforeend', chips);
      line.append(holder);
    }
    // Only emotes the server approved for this sender become images.
    paintRichText(line, chatText(data.text), data.emotes);
    feed.append(line);
    while (feed.children.length > 40) feed.firstElementChild.remove();
    feed.scrollTop = feed.scrollHeight;
  }
  const unsubscribe = net?.onRelay(msg => { if (msg.kind === 'chat' && msg.matchId === net.matchId) append(msg.data ?? {}); });
  function close(resume = true) {
    open = false; input.suspended = false; input.clear(); root.classList.remove('is-open'); form.hidden = picker.hidden = true;
    hideSuggestions();status.hidden=true;
    if (resume) { if (!freePointer) void capture(); else canvas.focus(); }
  }
  function show(next) {
    if (parent.classList.contains('is-ended')) return;
    channel = next; label.textContent = next.toUpperCase(); open = true; input.suspended = true; input.clear();
    root.classList.add('is-open'); form.hidden = false;
    if (doc.pointerLockElement === canvas) doc.exitPointerLock();
    field.focus();
    void loadLibrary().then(()=>{if(!disposed&&open)complete();});
  }
  function populate(reset = true) {
    if (reset) { offset = 0; grid.replaceChildren(); }
    const matches = library.filter(e => e.name.toLowerCase().includes(search.value.trim().toLowerCase()));
    for (const e of matches.slice(offset, offset + 80)) {
      const button = doc.createElement('button'); button.type = 'button'; button.title = e.code; button.setAttribute('aria-label', e.code);
      const img = doc.createElement('img'); img.src = displayImage(e); img.alt = e.code; img.referrerPolicy = 'no-referrer'; img.loading = 'lazy'; showMissingImage(img,e.code); button.append(img);
      button.onclick = () => insert(e);
      grid.append(button);
    }
    offset += 80; more.hidden = offset >= matches.length;
    if (library.length) note.textContent = `${matches.length} emotes`;
  }
  root.addEventListener('pointerdown', e => e.stopPropagation());
  root.querySelector('[data-emotes]').onclick = async () => {
    picker.hidden = !picker.hidden;
    hideSuggestions();await loadLibrary();
    if (!disposed) populate();
  };
  search.oninput = () => populate(); more.onclick = () => populate(false);
  field.oninput=()=>{selected=0;complete();};field.onclick=()=>complete();
  const localStyle = () => { try { return typeof localStorage === 'undefined' ? null : relayNameStyle(readProfile(localStorage).nameStyle); } catch { return null; } };
  form.onsubmit = async e => { e.preventDefault(); const text = chatText(field.value),sentChannel=channel;if(text){field.value='';close();const style=localStyle();const payload=style?{channel:sentChannel,text,nameStyle:style}:{channel:sentChannel,text};if(net)net.relay('chat',payload);else{const owned=await loadLibrary();if(!disposed)append({...localChatMessage(text,sentChannel,owned),nameStyle:style});}}else close(); };
  const key = e => {
    if (open) {
      e.stopImmediatePropagation();
      if(e.target===field&&!suggestions.hidden){
        if(['ArrowDown','ArrowUp'].includes(e.code)){e.preventDefault();selected=(selected+(e.code==='ArrowDown'?1:-1)+completion.matches.length)%completion.matches.length;complete();return;}
        if(['Tab','Enter'].includes(e.code)){e.preventDefault();insert(completion.matches[selected],completion.start,completion.end);return;}
        if(e.code==='Escape'){e.preventDefault();hideSuggestions();return;}
      }
      if (e.code === 'Escape') { e.preventDefault(); close(); }
      return;
    }
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target?.closest?.('input,textarea,[contenteditable=true]')) return;
    if ((input.active || freePointer) && ['KeyY', 'KeyU'].includes(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); show(e.code === 'KeyY' ? 'all' : 'team'); }
  };
  win.addEventListener('keydown', key, { capture: true, signal: abort.signal });
  return { get open() { return open; }, update() { if (open && parent.classList.contains('is-ended')) close(false); }, dispose() { disposed = true; abort.abort(); unsubscribe?.(); input.suspended = false; root.remove(); } };
}
