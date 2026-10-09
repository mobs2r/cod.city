import { chatText, emoteUrl } from './chat-protocol.mjs';
import {chatLibrary,emoteCompletion,insertEmote,localChatMessage} from './chat-emotes.mjs';

export function mountMatchChat({ parent, canvas, net, input, capture, freePointer = false }) {
  const doc = parent.ownerDocument, win = doc.defaultView, abort = new AbortController();
  const root = doc.createElement('section'); root.className = 'match-chat'; root.setAttribute('aria-label', 'Match chat');
  root.innerHTML = '<div class="match-chat-feed" role="log" aria-live="polite"></div><form hidden><label><span>ALL</span><input aria-label="Chat message" maxlength="240" autocomplete="off" placeholder="Message…"></label><button type="button" data-emotes aria-label="Steam emotes">☺</button><button type="submit">Send</button></form><section class="match-emotes" hidden><input type="search" aria-label="Search Steam emotes" placeholder="Search your Steam backpack"><div></div><button type="button" data-more hidden>More emotes</button><small></small></section><small class="match-chat-keys">Y All · U Team</small>';
  parent.append(root);
  const styles=doc.createElement('link');styles.rel='stylesheet';styles.href=new URL('./match-chat.css',import.meta.url).href;root.append(styles);
  const feed = root.querySelector('[role=log]'), form = root.querySelector('form'), field = form.querySelector('input'), label = form.querySelector('span');
  const picker = root.querySelector('.match-emotes'), search = picker.querySelector('input'), grid = picker.querySelector('div'), note = picker.querySelector('small'), more = picker.querySelector('[data-more]');
  const suggestions=doc.createElement('div');suggestions.className='match-emote-suggestions';suggestions.id='match-emote-suggestions';suggestions.hidden=true;suggestions.setAttribute('role','listbox');suggestions.setAttribute('aria-label','Steam emote suggestions');root.append(suggestions);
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
    completion.matches.forEach((e,i)=>{const b=doc.createElement('button');b.type='button';b.id=`match-emote-option-${i}`;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===selected));const img=doc.createElement('img');img.src=emoteUrl(e.name);img.alt='';img.referrerPolicy='no-referrer';b.append(img,doc.createTextNode(e.code));b.onpointerdown=e=>e.preventDefault();b.onclick=()=>insert(e,completion.start,completion.end);suggestions.append(b);});
    suggestions.hidden=false;field.setAttribute('aria-expanded','true');field.setAttribute('aria-activedescendant',`match-emote-option-${selected}`);
  }
  async function loadLibrary(){
    if(loaded)return library;if(loading)return loading;
    status.textContent=note.textContent='Loading Steam backpack…';status.hidden=!open;
    loading=(async()=>{try{
      const res=await fetch('/api/account/emotes',{signal:abort.signal,cache:'no-store'}),data=await res.json();if(disposed)return [];
      library=res.ok?chatLibrary(data.emotes):[];loaded=res.ok;
      status.textContent=note.textContent=res.ok?(library.length?'':'No Steam emotes in your synced backpack.'):(data.error||'Could not load your Steam backpack. Reopen chat to retry.');
    }catch{if(!disposed){library=[];status.textContent=note.textContent='Could not load backpack. Reopen chat to retry.';}}
    finally{loading=null;if(!disposed){status.hidden=!open||!status.textContent;complete();if(!picker.hidden)populate();}}
    return library;})();return loading;
  }
  function append(data) {
    const line = doc.createElement('p'), who = doc.createElement('b');
    who.textContent = `${data.channel === 'team' ? '[TEAM] ' : ''}${String(data.name || 'Player').slice(0, 24)}: `; line.append(who);
    const text = chatText(data.text), allowed = new Set(Array.isArray(data.emotes) ? data.emotes : []);
    let at = 0;
    for (const m of text.matchAll(/:([A-Za-z0-9_\-]{1,80}):/g)) {
      line.append(doc.createTextNode(text.slice(at, m.index)));
      if (allowed.has(m[1]) && emoteUrl(m[1])) { const img = doc.createElement('img'); img.src = emoteUrl(m[1]); img.alt = m[0]; img.title = m[0]; img.referrerPolicy = 'no-referrer'; line.append(img); }
      else line.append(doc.createTextNode(m[0]));
      at = m.index + m[0].length;
    }
    line.append(doc.createTextNode(text.slice(at))); feed.append(line);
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
      const img = doc.createElement('img'); img.src = emoteUrl(e.name); img.alt = e.code; img.loading = 'lazy'; button.append(img);
      button.onclick = () => insert(e);
      grid.append(button);
    }
    offset += 80; more.hidden = offset >= matches.length;
    if (library.length) note.textContent = `${matches.length} Steam emotes`;
  }
  root.addEventListener('pointerdown', e => e.stopPropagation());
  root.querySelector('[data-emotes]').onclick = async () => {
    picker.hidden = !picker.hidden;
    hideSuggestions();await loadLibrary();
    if (!disposed) populate();
  };
  search.oninput = () => populate(); more.onclick = () => populate(false);
  field.oninput=()=>{selected=0;complete();};field.onclick=()=>complete();
  form.onsubmit = async e => { e.preventDefault(); const text = chatText(field.value),sentChannel=channel;if(text){field.value='';close();if(net)net.relay('chat',{channel:sentChannel,text});else{const owned=await loadLibrary();if(!disposed)append(localChatMessage(text,sentChannel,owned));}}else close(); };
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
