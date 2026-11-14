// Menu state for recent players, friends, profiles, and direct chat.
// The match relay is not involved. Presence and comments live on the server
// only while that process is up.

import { CLASS_WEAPONS, readProfile } from '../profile.mjs';
import { readCustomization } from '../customization.mjs';
import { renderEmblem } from '../emblem/emblem-render.mjs';
import { socialApi } from './client.mjs';
import { encounterIds, noteEncounter } from './cache.mjs';
import { setPlayerEmblem, shouldRenderPlayerEmblem, trustedEmblem } from './emblem-gate.mjs';
import { addFriend, readSocial, removeFriend, writeSocial } from './local.mjs';
import { modeLabel, PUBLIC_ID, sideLabel, whenLabel } from './text.mjs';

let storage = null;
let matchOf = () => null;
let onChange = () => {};
let timer = 0;
let cached = null;
let digest = '';
let status = '';
let panel = 'home';
let publishedAt = 0;
let presenceOffSent = false;
const page = { recent: 0, friends: 0, comments: 0, chat: 0 };
const selected = { recent: 0, friend: 0 };
let openId = '';
let chatWith = '';
let thread = [];
let presence = new Set();
const profiles = new Map();

function panelName(overlay) {
  if (overlay === 'social-recent') return 'recent';
  if (overlay === 'social-friends') return 'friends';
  if (overlay === 'social-profile') return 'profile';
  if (overlay === 'social-player') return 'player';
  if (overlay === 'social-chat') return 'chat';
  return 'home';
}

function overlayFor(name) {
  return name === 'home' ? 'social' : 'social-' + name;
}

export function bindSocialSession({ storage: store, match, onChange: change } = {}) {
  storage = store ?? storage;
  if (match) matchOf = match;
  if (change) onChange = change;
  cached = build();
  if (timer) clearInterval(timer);
  timer = setInterval(() => { void tick(); }, 15000);
  void tick();
}

export function socialSnapshot(note = '', overlay = '') {
  const name = panelName(overlay);
  if (!cached || name !== panel) {
    panel = name;
    cached = build();
  }
  return note && note !== cached.note ? { ...cached, note } : cached;
}

function paint() {
  cached = build();
  const next = JSON.stringify({ status, panel, page, selected, openId, chatWith, presence: [...presence], profiles: [...profiles.keys()], encounters: [...encounterIds.keys()], thread: thread.length, social: readSocial(storage) });
  if (next === digest) return;
  digest = next;
  onChange();
}

function draftCard() {
  const social = readSocial(storage);
  const profile = readProfile(storage);
  const appearance = readCustomization(storage);
  const weapon = social.favoriteWeapon || profile.classes?.[profile.selectedClass]?.primary || '';
  const stats = profile.career?.weapons?.[weapon] || {};
  return {
    name: profile.name,
    clan: profile.clan,
    bio: social.bio,
    emblem: appearance.emblem,
    showcase: { weaponId: weapon, kills: stats.kills || 0, xp: stats.xp || 0 },
    commentsOpen: social.commentsOpen,
  };
}

async function ensureToken() {
  const social = readSocial(storage);
  const profile = readProfile(storage);
  let result = await socialApi.register({ publicId: social.publicId, token: social.token, name: profile.name, clan: profile.clan });
  if (result.status === 409) {
    const fresh = writeSocial(storage, { publicId: '', token: '' });
    result = await socialApi.register({ publicId: fresh.publicId, token: '', name: profile.name, clan: profile.clan });
  }
  if (!result.ok || !result.data?.token) return null;
  return writeSocial(storage, { token: result.data.token, publicId: result.data.publicId || readSocial(storage).publicId });
}

async function loadProfile(id, seatId = '') {
  if (!PUBLIC_ID.test(id || '')) return;
  const result = await socialApi.profile(id);
  if (!result.ok || !result.data?.profile) {
    profiles.set(id, { missing: true, comments: [] });
    if (seatId) setPlayerEmblem(seatId, '');
    return;
  }
  profiles.set(id, { profile: result.data.profile, comments: Array.isArray(result.data.comments) ? result.data.comments : [], online: result.data.online === true });
  if (result.data.online === true) presence.add(id);
  if (!seatId) return;
  const player = { id: seatId, you: false, publicId: id };
  if (!shouldRenderPlayerEmblem(player)) { setPlayerEmblem(seatId, ''); return; }
  const prefix = 'e' + String(seatId).replace(/[^a-z0-9]/gi, '').slice(0, 16);
  setPlayerEmblem(seatId, trustedEmblem(renderEmblem(result.data.profile.emblem || {}, [], prefix || 'e1')));
}

async function refreshPresence() {
  const social = readSocial(storage);
  const ids = [...new Set([
    ...social.friends.map(friend => friend.publicId),
    ...social.recent.map(row => row.publicId),
    openId,
    chatWith,
  ].filter(id => PUBLIC_ID.test(id || '')))].slice(0, 40);
  if (!ids.length) { presence = new Set(); return; }
  const result = await socialApi.online(ids);
  presence = new Set(result.ok && Array.isArray(result.data?.online) ? result.data.online.filter(id => PUBLIC_ID.test(id)) : []);
}

async function tick() {
  const social = readSocial(storage);
  try {
    if (!social.shareProfile && !social.sharePresence) {
      if (social.token && !presenceOffSent) {
        await socialApi.presence({ token: social.token, on: false });
        presenceOffSent = true;
      }
      return;
    }
    presenceOffSent = false;
    const card = await ensureToken();
    if (!card) return;
    await socialApi.presence({ token: card.token, on: social.sharePresence === true });
    if (social.shareProfile && Date.now() - publishedAt > 20000) {
      const published = await socialApi.publish({ token: card.token, share: true, ...draftCard() });
      if (published.ok) publishedAt = Date.now();
    }
    if (!social.shareProfile) await socialApi.publish({ token: card.token, share: false });
    const net = matchOf() || null;
    if (net?.matchId && net.you) {
      const me = net.players?.find(player => player.id === net.you);
      await socialApi.encounter({
        token: card.token,
        matchId: net.matchId,
        seatId: net.you,
        team: me?.team ?? '',
      });
      const list = await socialApi.encounterList(net.matchId);
      if (list.ok && Array.isArray(list.data?.seats)) {
        for (const seat of list.data.seats) {
          if (!seat || seat.seatId === net.you || !PUBLIC_ID.test(seat.publicId || '')) continue;
          noteEncounter(seat.seatId, seat);
          if (seat.profile) await loadProfile(seat.publicId, seat.seatId);
        }
      }
    }
    await refreshPresence();
  } catch {
    status = status || 'Social server is not answering. Recent players on this browser are still here.';
  }
  paint();
}

function emblemFor(emblem, prefix, player) {
  if (!shouldRenderPlayerEmblem(player)) return '';
  return trustedEmblem(renderEmblem(emblem || {}, [], prefix));
}

function commentSlice(rows, yours) {
  const comments = Array.isArray(rows) ? rows : [];
  const pages = Math.max(1, Math.ceil(comments.length / 3));
  page.comments = Math.min(page.comments, pages - 1);
  return {
    comments: comments.slice(page.comments * 3, page.comments * 3 + 3).map(row => ({
      id: row.id,
      name: row.author?.name || 'Player',
      body: row.body || '',
      yours,
    })),
    commentPage: page.comments,
    commentPages: pages,
  };
}

function personCard(id, fallback = null) {
  const social = readSocial(storage);
  if (!PUBLIC_ID.test(id || '')) {
    if (!fallback) return null;
    return {
      publicId: '',
      name: fallback.name,
      clan: fallback.clan || '',
      bio: 'They have not shared a profile.',
      emblem: '',
      showcase: null,
      online: false,
      shared: false,
      commentsOpen: false,
      yours: false,
      side: sideLabel(fallback.side),
      map: fallback.map || '',
      mode: modeLabel(fallback.mode),
      when: whenLabel(fallback.at),
      comments: [],
      commentPage: 0,
      commentPages: 1,
    };
  }
  const loaded = profiles.get(id);
  const friend = social.friends.find(row => row.publicId === id);
  const recent = social.recent.find(row => row.publicId === id);
  const name = loaded?.profile?.name || fallback?.name || friend?.name || recent?.name || 'Player';
  const base = {
    publicId: id,
    name,
    clan: loaded?.profile?.clan || fallback?.clan || friend?.clan || recent?.clan || '',
    online: presence.has(id),
    yours: id === social.publicId,
    side: sideLabel(fallback?.side || recent?.side),
    map: fallback?.map || recent?.map || '',
    mode: modeLabel(fallback?.mode || recent?.mode),
    when: whenLabel(fallback?.at || recent?.at),
    friend: social.friends.some(row => row.publicId === id),
  };
  if (!loaded || loaded.missing || !loaded.profile) {
    return { ...base, bio: loaded?.missing ? 'This player has not shared a profile.' : 'Loading profile…', emblem: '', showcase: null, shared: false, commentsOpen: false, comments: [], commentPage: 0, commentPages: 1 };
  }
  const yours = id === social.publicId;
  const emblem = emblemFor(loaded.profile.emblem, 'card' + id.replace(/-/g, '').slice(0, 12), { id, you: yours, publicId: id });
  return {
    ...base,
    bio: loaded.profile.bio || 'No bio yet.',
    emblem,
    emblemHidden: !yours && !emblem && !!loaded.profile.emblem,
    showcase: loaded.profile.showcase || null,
    shared: true,
    commentsOpen: loaded.profile.commentsOpen !== false,
    ...commentSlice(loaded.comments, yours),
  };
}

function ownCard() {
  const social = readSocial(storage);
  const drafted = draftCard();
  const loaded = profiles.get(social.publicId);
  const emblem = trustedEmblem(renderEmblem(readCustomization(storage).emblem, [], 'owncard'));
  return {
    publicId: social.publicId,
    name: drafted.name,
    clan: drafted.clan,
    bio: social.shareProfile ? (social.bio || 'No bio yet.') : 'Sharing is off. Other players cannot open this profile.',
    emblem,
    showcase: drafted.showcase,
    online: social.sharePresence,
    shared: social.shareProfile,
    commentsOpen: social.commentsOpen,
    yours: true,
    friend: false,
    side: '',
    map: '',
    mode: '',
    when: '',
    ...commentSlice(loaded?.comments || [], true),
  };
}

function build() {
  const social = readSocial(storage);
  const recentPages = Math.max(1, Math.ceil(social.recent.length / 4));
  const friendPages = Math.max(1, Math.ceil(social.friends.length / 4));
  page.recent = Math.min(page.recent, recentPages - 1);
  page.friends = Math.min(page.friends, Math.max(0, friendPages - 1));
  const marks = {};
  for (const [seat, card] of encounterIds) {
    const loaded = profiles.get(card.publicId);
    if (!loaded?.profile) continue;
    const svg = emblemFor(loaded.profile.emblem, 'm' + String(seat).replace(/[^a-z0-9]/gi, '').slice(0, 12), { id: seat, you: false, publicId: card.publicId });
    if (svg) marks[seat] = svg;
  }
  const chatPages = Math.max(1, Math.ceil(thread.length / 4));
  page.chat = Math.min(page.chat, chatPages - 1);
  let card = null;
  if (panel === 'profile') card = ownCard();
  else if (panel === 'player') card = personCard(openId);
  else if (panel === 'chat') card = personCard(chatWith);
  else if (panel === 'recent') card = personCard(social.recent[selected.recent]?.publicId, social.recent[selected.recent]);
  else if (panel === 'friends') card = personCard(social.friends[selected.friend]?.publicId, social.friends[selected.friend]);
  return {
    note: status,
    publicId: social.publicId,
    code: social.publicId.slice(0, 8),
    recent: social.recent,
    recentPage: page.recent,
    recentPages,
    friends: social.friends,
    friendPage: page.friends,
    friendPages,
    self: {
      shareProfile: social.shareProfile,
      sharePresence: social.sharePresence,
      hideOthersEmblems: social.hideOthersEmblems,
      commentsOpen: social.commentsOpen,
      bio: social.bio,
      favoriteWeapon: social.favoriteWeapon,
      weapons: CLASS_WEAPONS.map(weapon => ({ id: weapon.id, name: weapon.name })),
    },
    card,
    chat: {
      lines: thread.slice(page.chat * 4, page.chat * 4 + 4),
      page: page.chat,
      pages: chatPages,
      with: chatWith,
    },
    marks,
    online: Object.fromEntries([...presence].map(id => [id, true])),
    selectedRecent: selected.recent,
    selectedFriend: selected.friend,
  };
}

function finish(name) {
  panel = name;
  cached = build();
  digest = '';
  return { overlay: overlayFor(name), note: status };
}

export async function socialAct(detail = {}) {
  const action = detail.socialAction || '';
  try {
    if (action === 'recent') { page.recent = 0; selected.recent = 0; return finish('recent'); }
    if (action === 'friends') {
      page.friends = 0;
      await refreshPresence();
      const social = readSocial(storage);
      for (const friend of social.friends.slice(page.friends * 4, page.friends * 4 + 4)) await loadProfile(friend.publicId);
      return finish('friends');
    }
    if (action === 'profile') {
      const social = readSocial(storage);
      if (social.shareProfile) await loadProfile(social.publicId);
      return finish('profile');
    }
    if (action === 'pick-recent') {
      selected.recent = Math.max(0, Number(detail.index) || 0);
      const row = readSocial(storage).recent[selected.recent];
      openId = row?.publicId || '';
      if (openId) await loadProfile(openId);
      page.comments = 0;
      return finish('recent');
    }
    if (action === 'pick-friend') {
      selected.friend = Math.max(0, Number(detail.index) || 0);
      const row = readSocial(storage).friends[selected.friend];
      openId = row?.publicId || '';
      if (openId) await loadProfile(openId);
      page.comments = 0;
      return finish('friends');
    }
    if (action === 'open-player') {
      if (!PUBLIC_ID.test(detail.id || openId || '')) { status = 'They have not shared a profile.'; return finish(panel); }
      openId = detail.id || openId;
      await loadProfile(openId);
      page.comments = 0;
      return finish('player');
    }
    if (action === 'page-recent') {
      page.recent = Math.max(0, page.recent + Number(detail.delta || 0));
      selected.recent = page.recent * 4;
      return finish('recent');
    }
    if (action === 'page-friends') {
      page.friends = Math.max(0, page.friends + Number(detail.delta || 0));
      selected.friend = page.friends * 4;
      return finish('friends');
    }
    if (action === 'page-comments') { page.comments = Math.max(0, page.comments + Number(detail.delta || 0)); return finish(panel); }
    if (action === 'page-chat') { page.chat = Math.max(0, page.chat + Number(detail.delta || 0)); return finish('chat'); }
    if (action === 'add') {
      const result = addFriend(storage, { publicId: detail.id, name: detail.name, clan: detail.clan, seat: detail.seat });
      status = result.ok ? (result.linked ? 'Added to friends on this browser.' : 'Saved on this browser. Chat starts when they share a profile.') : result.reason;
      return finish(panel);
    }
    if (action === 'unfriend') {
      removeFriend(storage, detail.id || detail.seat);
      status = 'Removed from friends on this browser.';
      return finish('friends');
    }
    if (action === 'chat') {
      const id = detail.id || openId;
      if (!PUBLIC_ID.test(id || '')) { status = 'They have not shared a profile.'; return finish(panel); }
      chatWith = id;
      openId = id;
      const card = await ensureToken();
      thread = [];
      if (card) {
        const inbox = await socialApi.inbox({ token: card.token, with: id });
        thread = inbox.ok && Array.isArray(inbox.data?.messages) ? inbox.data.messages : [];
      }
      page.chat = Math.max(0, Math.ceil(thread.length / 4) - 1);
      status = card ? '' : 'Could not reach the server.';
      return finish('chat');
    }
    if (action === 'send') {
      const card = await ensureToken();
      const text = String(detail.value || '');
      if (!card || !PUBLIC_ID.test(chatWith)) { status = 'Could not send that.'; return finish('chat'); }
      const sent = await socialApi.chat({ token: card.token, to: chatWith, text });
      status = sent.ok ? '' : (sent.data?.error || 'Could not send that.');
      if (sent.ok) {
        const inbox = await socialApi.inbox({ token: card.token, with: chatWith });
        thread = inbox.ok && Array.isArray(inbox.data?.messages) ? inbox.data.messages : thread;
        page.chat = Math.max(0, Math.ceil(thread.length / 4) - 1);
      }
      return finish('chat');
    }
    if (action === 'toggle') {
      const key = detail.keyname || detail.key;
      if (!['shareProfile', 'sharePresence', 'hideOthersEmblems', 'commentsOpen'].includes(key)) return finish(panel);
      const social = readSocial(storage);
      const next = !social[key];
      writeSocial(storage, { [key]: next });
      const labels = {
        shareProfile: next ? 'Profile sharing is on.' : 'Profile sharing is off.',
        sharePresence: next ? 'Others can see you online.' : 'You are hidden.',
        hideOthersEmblems: next ? 'Other emblems are hidden on this screen.' : 'Other emblems can show again.',
        commentsOpen: next ? 'Plus rep is on.' : 'Plus rep is off. You can still delete old comments.',
      };
      status = labels[key];
      const saved = readSocial(storage);
      if (key === 'commentsOpen' && saved.token) await socialApi.commentsOpen({ token: saved.token, open: next });
      if (key === 'shareProfile' || key === 'sharePresence') { publishedAt = 0; await tick(); }
      return finish(key === 'hideOthersEmblems' ? panel : 'profile');
    }
    if (action === 'field') {
      if (detail.field === 'bio') writeSocial(storage, { bio: detail.value });
      if (detail.field === 'weapon') writeSocial(storage, { favoriteWeapon: detail.value });
      publishedAt = 0;
      cached = build();
      return { silent: true };
    }
    if (action === 'save') {
      publishedAt = 0;
      await tick();
      const social = readSocial(storage);
      status = social.shareProfile ? 'Profile shared from this browser.' : 'Saved on this browser. Sharing is off, so others cannot open it.';
      if (social.shareProfile) await loadProfile(social.publicId);
      return finish('profile');
    }
    if (action === 'comment') {
      const id = openId;
      if (!PUBLIC_ID.test(id || '')) { status = 'They have not shared a profile.'; return finish(panel); }
      const card = await ensureToken();
      if (!card) { status = 'Could not reach the server.'; return finish('player'); }
      const sent = await socialApi.comment({ token: card.token, subject: id, body: detail.value });
      status = sent.ok ? 'Plus rep sent.' : (sent.data?.error || 'Could not post that.');
      await loadProfile(id);
      return finish('player');
    }
    if (action === 'delete-comment') {
      const social = await ensureToken();
      if (!social) { status = 'Could not reach the server.'; return finish('profile'); }
      const removed = await socialApi.removeComment({ token: social.token, id: detail.id });
      status = removed.ok ? 'Comment deleted.' : (removed.data?.error || 'Could not delete that.');
      await loadProfile(social.publicId);
      return finish('profile');
    }
    if (action === 'copy') {
      const id = readSocial(storage).publicId;
      try { await navigator.clipboard?.writeText(id); status = 'Player code copied.'; }
      catch { status = 'Player code: ' + id; }
      return finish('profile');
    }
  } catch {
    status = 'Social server is not answering. Recent players on this browser are still here.';
    return finish(panel);
  }
  return finish(panel);
}

export function kickSocial() {
  void refreshPresence().then(() => paint()).catch(() => {});
}
