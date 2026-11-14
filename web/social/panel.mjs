// Social pages inside the existing cod.city menu. Four rows at a time, no scrollbar.
import { menuCaps } from '../menu-case.mjs';
import { modeLabel, sideLabel, whenLabel } from './text.mjs';
import { trustedEmblem } from './emblem-gate.mjs';

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const button = '<i class="cod-btn cod-btn-a" aria-hidden="true">A</i>';
const item = (key, label, desc, attrs = '') => '<button type="button" class="cod-item" data-key="' + key + '" data-desc="' + escapeHTML(desc) + '"' + attrs + '><span>' + escapeHTML(menuCaps(label)) + '</span>' + button + '</button>';
// Names stay as typed. menuCaps is only for the menu words around them.
const named = (key, name, tail, desc, attrs = '') => '<button type="button" class="cod-item" data-key="' + key + '" data-desc="' + escapeHTML(desc) + '"' + attrs + '><span>' + escapeHTML(name) + (tail ? ' · ' + escapeHTML(menuCaps(tail)) : '') + '</span>' + button + '</button>';
const back = () => item('back', 'Back', 'Return to the previous menu.', ' id="back-button" data-sfx="back"');

function pageRows(key, page, pages, action) {
  if (pages < 2) return '';
  return item(key + '-prev', 'Previous', 'Previous page.', ' data-social-action="' + action + '" data-delta="-1"')
    + item(key + '-next', 'Next', 'Next page.', ' data-social-action="' + action + '" data-delta="1"');
}

function home(_social, view) {
  const clan = view?.profile?.clan;
  return {
    header: 'SOCIAL',
    rows: item('recent', 'Recent players', 'People you played with after a match.', ' data-social-action="recent"')
      + item('friends', 'Friends', 'Friends saved on this browser, with online status.', ' data-social-action="friends"')
      + item('profile', 'Your profile', 'Bio, emblem, favourite gun, and who can see you.', ' data-social-action="profile"')
      + item('invite', 'Invite friends', 'Send friends a link to cod.city.', ' data-invite')
      + item('clan', clan ? 'Clan [' + clan + ']' : 'Clan tag', clan ? 'Change your clan tag.' : 'Pick a clan tag to show before your name.', ' data-go-overlay="clan"')
      + back(),
    info: [],
    blurb: 'Recent players stay on this browser. Online status, shared profiles, and plus rep live in server memory until the next restart.',
  };
}

function recent(social) {
  const rows = social.recent || [];
  const start = (social.recentPage || 0) * 4;
  const slice = rows.slice(start, start + 4);
  const list = slice.map((row, index) => {
    const at = start + index;
    const where = [row.map, modeLabel(row.mode), whenLabel(row.at)].filter(Boolean).join(' · ');
    const shared = row.publicId ? '' : ' Profile not shared.';
    return named('recent-' + at, row.name, sideLabel(row.side), where + shared, ' data-social-action="pick-recent" data-index="' + at + '"');
  }).join('') || item('recent-empty', 'No recent players', 'Finish a match with other people and they show up here.', ' disabled');
  const picked = rows[social.selectedRecent] || null;
  const add = picked ? item('add-recent', 'Add friend', picked.publicId ? 'Save them on this browser.' : 'Save them on this browser. Chat waits until they share a profile.', ' data-social-action="add"' + (picked.publicId ? ' data-id="' + escapeHTML(picked.publicId) + '"' : '') + (picked.seat ? ' data-seat="' + escapeHTML(picked.seat) + '"' : '') + ' data-name="' + escapeHTML(picked.name) + '" data-clan="' + escapeHTML(picked.clan || '') + '"') : '';
  const shared = picked?.publicId ? item('chat-recent', 'Chat', 'Send a message while you are both on this server.', ' data-social-action="chat" data-id="' + escapeHTML(picked.publicId) + '"')
      + item('view-recent', 'View profile', 'Bio, emblem, and plus rep.', ' data-social-action="open-player" data-id="' + escapeHTML(picked.publicId) + '"') : '';
  const actions = picked && (picked.publicId || picked.seat) ? add + shared : '';
  return {
    header: 'RECENT',
    rows: list + actions + pageRows('recent', social.recentPage, social.recentPages, 'page-recent') + back(),
    info: ['With, against, or alongside · map, mode, and when'],
    blurb: 'Add friend works before they share. Chat and online status start when they opt in, and that same match seat is joined to their player code.',
  };
}

function friends(social) {
  const rows = social.friends || [];
  const start = (social.friendPage || 0) * 4;
  const slice = rows.slice(start, start + 4);
  const online = social.online || {};
  const list = slice.map((row, index) => {
    const at = start + index;
    const state = !row.publicId ? 'Not shared' : (online[row.publicId] ? 'Online' : 'Offline');
    return named('friend-' + at, row.name, state, 'Open their profile, chat, or remove them.', ' data-social-action="pick-friend" data-index="' + at + '"');
  }).join('') || item('friends-empty', 'No friends yet', 'Add someone from Recent players after a match.', ' disabled');
  const picked = rows[social.selectedFriend] || null;
  const who = picked ? (picked.publicId ? ' data-id="' + escapeHTML(picked.publicId) + '"' : ' data-seat="' + escapeHTML(picked.seat || '') + '"') : '';
  const actions = picked ? (picked.publicId ? item('chat-friend', 'Chat', 'Message ' + picked.name + '.', ' data-social-action="chat" data-id="' + escapeHTML(picked.publicId) + '"')
      + item('view-friend', 'View profile', 'Bio, emblem, and plus rep.', ' data-social-action="open-player" data-id="' + escapeHTML(picked.publicId) + '"') : '')
      + item('remove-friend', 'Remove friend', 'Remove them from this browser only.', ' data-social-action="unfriend"' + who)
    : '';
  return {
    header: 'FRIENDS',
    rows: list + actions + pageRows('friends', social.friendPage, social.friendPages, 'page-friends') + back(),
    info: ['Online only shows when they chose to appear online.'],
    blurb: 'Friends are saved on this browser. Online status clears when the server restarts.',
  };
}

function profile(social) {
  const self = social.self || {};
  const onOff = value => value ? 'On' : 'Off';
  const weapons = self.weapons || [];
  const gun = '<label class="cod-item cod-option" data-key="gun" data-desc="The gun on your profile, with kills and weapon XP from this browser."><span>' + escapeHTML(menuCaps('Favourite gun')) + ':</span><select id="social-gun" data-social-field="weapon">'
    + '<option value="">None</option>'
    + weapons.map(weapon => '<option value="' + escapeHTML(weapon.id) + '"' + (weapon.id === self.favoriteWeapon ? ' selected' : '') + '>' + escapeHTML(weapon.name) + '</option>').join('')
    + '</select>' + button + '</label>';
  const bio = '<label class="cod-item cod-option cod-field" data-key="bio" data-desc="A short line. Other players see it only if sharing is on."><span>Bio:</span><input id="social-bio" data-social-field="bio" maxlength="140" autocomplete="off" value="' + escapeHTML(self.bio || '') + '"></label>';
  return {
    header: 'PROFILE',
    rows: item('share-profile', 'Share profile: ' + onOff(self.shareProfile), 'Let other players open your bio, emblem, and favourite gun.', ' data-social-action="toggle" data-keyname="shareProfile"')
      + item('share-presence', 'Appear online: ' + onOff(self.sharePresence), 'Let friends and recent players see that you are online.', ' data-social-action="toggle" data-keyname="sharePresence"')
      + item('hide-emblems', 'Hide other emblems: ' + onOff(self.hideOthersEmblems), 'Hide everyone else\'s emblems on your screen. Yours still shows.', ' data-social-action="toggle" data-keyname="hideOthersEmblems"')
      + item('comments-open', 'Plus rep: ' + onOff(self.commentsOpen), 'Turn comments off, or delete them from your card.', ' data-social-action="toggle" data-keyname="commentsOpen"')
      + bio + gun
      + item('save-profile', 'Save profile', 'Save on this browser and publish if sharing is on.', ' data-social-action="save"')
      + item('copy-code', 'Player code ' + (social.code || ''), 'Copy your cod.city player code. It is not a Steam or Discord id.', ' data-social-action="copy"')
      + back(),
    info: ['Emblem art is drawn or uploaded in Customize.'],
    blurb: 'Profile and online status are off until you turn them on. Platform accounts are not shown.',
  };
}

function player(social) {
  const card = social.card || {};
  const id = card.publicId || '';
  const can = PUBLIC_ID_SAFE(id) && !card.yours;
  const comment = can && card.shared && card.commentsOpen
    ? '<label class="cod-item cod-option cod-field" data-key="plus" data-desc="A short plus rep. The player can delete it or turn comments off."><span>Plus rep:</span><input id="social-comment" maxlength="160" autocomplete="off"></label>'
      + item('send-plus', 'Send plus rep', 'Post a short plus rep on their profile.', ' data-social-action="comment"')
    : '';
  const pages = (card.commentPages || 1) > 1 ? pageRows('comments', card.commentPage, card.commentPages, 'page-comments') : '';
  return {
    header: 'PLAYER',
    rows: (can && !card.friend ? item('add-player', 'Add friend', 'Save them on this browser.', ' data-social-action="add" data-id="' + escapeHTML(id) + '" data-name="' + escapeHTML(card.name || '') + '" data-clan="' + escapeHTML(card.clan || '') + '"') : '')
      + (can ? item('chat-player', 'Chat', 'Send a message while you are both on this server.', ' data-social-action="chat" data-id="' + escapeHTML(id) + '"') : '')
      + comment + pages + back(),
    info: [card.commentsOpen === false && card.shared ? 'Plus rep is off.' : ''],
    blurb: card.shared ? 'Plus rep uses the same comment shape a later Omerta share can use.' : 'This player has not shared a profile.',
  };
}

function chat(social) {
  const name = social.card?.name || 'Player';
  return {
    header: 'CHAT',
    rows: pageRows('chat', social.chat?.page, social.chat?.pages, 'page-chat')
      + '<label class="cod-item cod-option cod-field" data-key="message" data-desc="Message ' + escapeHTML(name) + '."><span>Message:</span><input id="social-chat" maxlength="240" autocomplete="off"></label>'
      + item('send-chat', 'Send', 'Send the message.', ' data-social-action="send"')
      + back(),
    info: ['Messages stay in server memory until restart.'],
    blurb: 'Chat with ' + name + '. The thread is on the right.',
  };
}

function PUBLIC_ID_SAFE(id) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id || '');
}

export function socialMenu(view) {
  const overlay = view?.overlay;
  const social = view?.social || {};
  const page = overlay === 'social' ? home(null, view)
    : overlay === 'social-recent' ? recent(social)
    : overlay === 'social-friends' ? friends(social)
    : overlay === 'social-profile' ? profile(social)
    : overlay === 'social-player' ? player(social)
    : overlay === 'social-chat' ? chat(social)
    : null;
  if (page && social.note) page.info = [social.note, ...(page.info || [])].filter(Boolean);
  return page;
}

function showcaseLine(showcase) {
  if (!showcase?.weaponName) return 'No favourite gun yet.';
  return showcase.weaponName + ' · ' + (showcase.kills || 0) + ' kills · ' + (showcase.xp || 0) + ' XP';
}

export function socialParty(view) {
  const overlay = view?.overlay || '';
  if (!overlay.startsWith('social-') || !view?.social?.card) return '';
  const card = view.social.card;
  const emblem = trustedEmblem(card.emblem);
  const comments = (card.comments || []).map(row => '<li><b>' + escapeHTML(row.name) + '</b> ' + escapeHTML(row.body)
    + (row.yours ? ' <button type="button" data-social-action="delete-comment" data-id="' + escapeHTML(row.id) + '">Delete</button>' : '') + '</li>').join('');
  const thread = view.overlay === 'social-chat' ? (view.social?.chat?.lines || []).map(line => '<li><b>' + escapeHTML(line.author?.name || 'Player') + '</b> ' + escapeHTML(line.body || '') + '</li>').join('') : '';
  const where = [card.side, card.map, card.mode, card.when].filter(Boolean).join(' · ');
  return '<div class="social-card"><div class="social-emblem" aria-hidden="true">' + (emblem || '') + '</div>'
    + (card.emblemHidden ? '<p class="social-muted">Emblems hidden on your screen.</p>' : '')
    + '<h3>' + (card.clan ? '[' + escapeHTML(card.clan) + '] ' : '') + escapeHTML(card.name || 'Player')
    + (card.online ? ' · Online' : '') + '</h3>'
    + (where ? '<p class="social-where">' + escapeHTML(where) + '</p>' : '')
    + '<p class="social-bio">' + escapeHTML(card.bio || '') + '</p>'
    + '<p class="social-gun">' + escapeHTML(showcaseLine(card.showcase)) + '</p>'
    + (view.overlay === 'social-chat' ? '<ol class="social-comments">' + (thread || '<li>No messages yet.</li>') + '</ol>' : (card.shared === false ? '' : '<ol class="social-comments">' + (comments || '<li>No plus rep yet.</li>') + '</ol>'))
    + '</div>';
}
