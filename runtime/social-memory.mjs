// In-memory recent-player presence, profiles, plus-rep, and direct chat.
// This is not a database. It is wiped on restart. The tables at the bottom
// are a proposal for later and are not created here.
//
// Public responses only carry cod.city public ids and display names.
// Steam, Discord, Xbox, PSN, and other platform ids are rejected.

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { commentBody, commentRecord } from '../web/social/comments.mjs';
import { publicProfile } from '../web/social/profile-card.mjs';
import { cleanClan, cleanName, cleanText, hasPlatformId, PUBLIC_ID } from '../web/social/text.mjs';

const MATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEAT_ID = /^[a-z0-9_.:-]{1,80}$/i;
const TOKEN = /^[a-z0-9_-]{32,80}$/i;
const CARD_CAP = 2000;
const COMMENT_CAP = 30;
const MESSAGE_CAP = 40;
const PAIR_CAP = 2000;
const ENCOUNTER_CAP = 4000;
const PRESENCE_MS = 45000;
const CARD_MS = 24 * 60 * 60 * 1000;
const ENCOUNTER_MS = 6 * 60 * 60 * 1000;
const MESSAGE_MS = 24 * 60 * 60 * 1000;

function same(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function token() {
  return randomBytes(24).toString('base64url');
}

export function createSocialMemory({ now = Date.now } = {}) {
  const cards = new Map();
  const encounters = new Map();
  const threads = new Map();
  const hits = new Map();
  const commentAt = new Map();

  function limited(ip) {
    const key = String(ip || 'local');
    const windowStart = now() - 10000;
    const recent = (hits.get(key) || []).filter(at => at > windowStart);
    if (recent.length >= 40) { hits.set(key, recent); return true; }
    recent.push(now());
    hits.set(key, recent);
    return false;
  }

  function pruneCards() {
    const current = now();
    for (const [id, card] of cards) if (current - card.seen > CARD_MS) cards.delete(id);
    while (cards.size > CARD_CAP) {
      let oldest = null, oldestAt = Infinity;
      for (const [id, card] of cards) if (card.seen < oldestAt) { oldest = id; oldestAt = card.seen; }
      if (!oldest) break;
      cards.delete(oldest);
    }
  }

  function cardFor(body) {
    const id = String(body?.publicId || '');
    const presented = String(body?.token || '');
    if (!PUBLIC_ID.test(id) || (presented && !TOKEN.test(presented))) return { error: 'Rejected.', status: 400 };
    pruneCards();
    const existing = cards.get(id);
    const live = existing && now() - existing.seen < CARD_MS;
    if (live && !same(existing.token, presented)) return { error: 'That player code is already in use on this server.', status: 409 };
    const next = existing || {
      publicId: id, token: token(), name: 'Player', clan: '', bio: '', emblem: null, showcase: null,
      shareProfile: false, sharePresence: false, commentsOpen: true, beat: 0, seen: now(), comments: [],
    };
    if (!live) next.token = token();
    next.seen = now();
    next.name = cleanName(body?.name || next.name);
    next.clan = cleanClan(body?.clan ?? next.clan);
    cards.set(id, next);
    return { card: next };
  }

  function authed(body) {
    const presented = String(body?.token || '');
    if (!TOKEN.test(presented)) return null;
    for (const card of cards.values()) {
      if (same(card.token, presented) && now() - card.seen < CARD_MS) {
        card.seen = now();
        return card;
      }
    }
    return null;
  }

  function online(card) {
    return !!(card?.sharePresence && card.beat && now() - card.beat < PRESENCE_MS);
  }

  function publicComments(card) {
    return card.comments.map(row => commentRecord(row)).filter(Boolean);
  }

  function pairKey(a, b) {
    return [a, b].sort().join('|');
  }

  function handle({ method, path, search, body, ip }) {
    if (limited(ip)) return { status: 429, body: { error: 'Slow down a moment.' } };
    if (body && hasPlatformId(body)) return { status: 400, body: { error: 'Rejected.' } };
    const urlPath = String(path || '');

    if (method === 'POST' && urlPath === '/api/social/register') {
      const found = cardFor(body);
      if (found.error) return { status: found.status, body: { error: found.error } };
      return { status: 200, body: { publicId: found.card.publicId, token: found.card.token } };
    }

    if (method === 'POST' && urlPath === '/api/social/presence') {
      const card = authed(body);
      if (!card) return { status: 401, body: { error: 'Rejected.' } };
      card.sharePresence = body?.on === true;
      card.beat = card.sharePresence ? now() : 0;
      return { status: 200, body: { ok: true, online: online(card) } };
    }

    if (method === 'GET' && urlPath === '/api/social/presence') {
      const ids = String(search?.get?.('ids') || '').split(',').map(id => id.trim()).filter(id => PUBLIC_ID.test(id)).slice(0, 40);
      const listed = ids.filter(id => online(cards.get(id)));
      return { status: 200, body: { online: listed } };
    }

    if (method === 'POST' && urlPath === '/api/social/profile') {
      const card = authed(body);
      if (!card) return { status: 401, body: { error: 'Rejected.' } };
      if (body?.share === false) {
        card.shareProfile = false;
        return { status: 200, body: { ok: true, shared: false } };
      }
      const published = publicProfile(body, card);
      if (!published) return { status: 400, body: { error: 'That profile was rejected.' } };
      card.name = published.name;
      card.clan = published.clan;
      card.bio = published.bio;
      card.emblem = published.emblem;
      card.showcase = published.showcase;
      card.shareProfile = true;
      return { status: 200, body: { ok: true, shared: true } };
    }

    const profileId = method === 'GET' ? urlPath.match(/^\/api\/social\/profile\/([0-9a-f-]{36})$/i)?.[1] : '';
    if (profileId) {
      const card = cards.get(profileId);
      if (!card?.shareProfile) return { status: 404, body: { error: 'This player has not shared a profile.' } };
      const profile = publicProfile({ ...card, commentsOpen: card.commentsOpen }, card);
      if (!profile) return { status: 404, body: { error: 'This player has not shared a profile.' } };
      return { status: 200, body: { profile, comments: publicComments(card), online: online(card) } };
    }

    if (method === 'POST' && urlPath === '/api/social/comments-open') {
      const card = authed(body);
      if (!card) return { status: 401, body: { error: 'Rejected.' } };
      card.commentsOpen = body?.open !== false;
      return { status: 200, body: { ok: true, commentsOpen: card.commentsOpen } };
    }

    if (method === 'POST' && urlPath === '/api/social/comment') {
      const author = authed(body);
      const subject = cards.get(String(body?.subject || ''));
      const text = commentBody(body?.body);
      if (!author || !subject?.shareProfile) return { status: 404, body: { error: 'This player has not shared a profile.' } };
      if (author.publicId === subject.publicId) return { status: 400, body: { error: 'You cannot leave plus rep on yourself.' } };
      if (!subject.commentsOpen) return { status: 403, body: { error: 'This player has turned comments off.' } };
      if (!text) return { status: 400, body: { error: 'Write a short plus rep.' } };
      const last = commentAt.get(author.publicId) || 0;
      if (now() - last < 10000) return { status: 429, body: { error: 'Wait a moment before another plus rep.' } };
      commentAt.set(author.publicId, now());
      const row = {
        id: randomUUID(),
        subjectId: subject.publicId,
        authorId: author.publicId,
        authorName: author.name,
        body: text,
        createdAt: new Date(now()).toISOString(),
        source: 'cod.city',
      };
      subject.comments.push(row);
      if (subject.comments.length > COMMENT_CAP) subject.comments.splice(0, subject.comments.length - COMMENT_CAP);
      return { status: 200, body: { comment: commentRecord(row) } };
    }

    if (method === 'POST' && urlPath === '/api/social/comment/delete') {
      const owner = authed(body);
      const id = String(body?.id || '');
      if (!owner || !PUBLIC_ID.test(id)) return { status: 401, body: { error: 'Rejected.' } };
      const before = owner.comments.length;
      owner.comments = owner.comments.filter(row => row.id !== id);
      if (owner.comments.length === before) return { status: 404, body: { error: 'That comment is already gone.' } };
      return { status: 200, body: { ok: true } };
    }

    if (method === 'POST' && urlPath === '/api/social/encounter') {
      const card = authed(body);
      const matchId = String(body?.matchId || '');
      const seatId = String(body?.seatId || '');
      if (!card || !MATCH_ID.test(matchId) || !SEAT_ID.test(seatId)) return { status: 400, body: { error: 'Rejected.' } };
      if (!card.shareProfile && !card.sharePresence) return { status: 200, body: { ok: true, shared: false } };
      const key = matchId + ':' + seatId;
      const existing = encounters.get(key);
      if (existing && existing.publicId !== card.publicId && now() - existing.at < ENCOUNTER_MS) return { status: 409, body: { error: 'Rejected.' } };
      encounters.set(key, {
        matchId, seatId, publicId: card.publicId, name: card.name, clan: card.clan,
        team: body?.team === 'a' || body?.team === 'b' || body?.team === 0 || body?.team === 1 || body?.team === '0' || body?.team === '1' ? body.team : null,
        profile: card.shareProfile === true,
        at: now(),
      });
      while (encounters.size > ENCOUNTER_CAP) encounters.delete(encounters.keys().next().value);
      return { status: 200, body: { ok: true } };
    }

    const matchId = method === 'GET' ? urlPath.match(/^\/api\/social\/encounter\/([0-9a-f-]{36})$/i)?.[1] : '';
    if (matchId) {
      const current = now();
      const seats = [];
      for (const row of encounters.values()) {
        if (row.matchId !== matchId || current - row.at > ENCOUNTER_MS) continue;
        const card = cards.get(row.publicId);
        if (!card || (!card.shareProfile && !card.sharePresence)) continue;
        seats.push({ seatId: row.seatId, publicId: row.publicId, name: card.name, clan: card.clan, team: row.team, profile: card.shareProfile === true });
      }
      return { status: 200, body: { seats } };
    }

    if (method === 'POST' && urlPath === '/api/social/chat') {
      const author = authed(body);
      const to = cards.get(String(body?.to || ''));
      const text = cleanText(body?.text, 240);
      if (!author || !to) return { status: 404, body: { error: 'That player is not on this server right now.' } };
      if (author.publicId === to.publicId) return { status: 400, body: { error: 'Rejected.' } };
      if (!text) return { status: 400, body: { error: 'Write a message.' } };
      if (author.chatAt && now() - author.chatAt < 700) return { status: 429, body: { error: 'Slow down a moment.' } };
      author.chatAt = now();
      const key = pairKey(author.publicId, to.publicId);
      const rows = threads.get(key) || [];
      rows.push({ id: randomUUID(), from: author.publicId, to: to.publicId, name: author.name, body: text, at: new Date(now()).toISOString() });
      if (rows.length > MESSAGE_CAP) rows.splice(0, rows.length - MESSAGE_CAP);
      threads.set(key, rows);
      while (threads.size > PAIR_CAP) threads.delete(threads.keys().next().value);
      return { status: 200, body: { ok: true } };
    }

    if (method === 'POST' && urlPath === '/api/social/inbox') {
      const card = authed(body);
      const other = String(body?.with || '');
      if (!card || !PUBLIC_ID.test(other)) return { status: 401, body: { error: 'Rejected.' } };
      const rows = threads.get(pairKey(card.publicId, other)) || [];
      const messages = rows.filter(row => now() - Date.parse(row.at) < MESSAGE_MS).map(row => ({
        id: row.id,
        author: { id: row.from, name: row.name },
        body: row.body,
        createdAt: row.at,
        source: 'cod.city',
      }));
      return { status: 200, body: { messages } };
    }

    return { status: 404, body: { error: 'Rejected.' } };
  }

  function sweep() {
    const current = now();
    pruneCards();
    for (const [key, row] of encounters) if (current - row.at > ENCOUNTER_MS) encounters.delete(key);
    for (const [key, rows] of threads) {
      const kept = rows.filter(row => current - Date.parse(row.at) < MESSAGE_MS);
      if (kept.length) threads.set(key, kept);
      else threads.delete(key);
    }
    for (const [ip, times] of hits) if (!times.some(at => current - at < 10000)) hits.delete(ip);
  }

  return { handle, sweep };
}

// Proposed schema. Do not apply until it has been approved.
// public_id is a cod.city id. account_id would stay internal and must never
// be returned by a public profile, recent-player, or comment route.
// Platform ids (Steam, Discord, Xbox, PSN) do not belong in these tables.
//
// CREATE TABLE player_profiles (
//   public_id uuid PRIMARY KEY,
//   account_id uuid UNIQUE,
//   display_name text NOT NULL,
//   clan_tag text NOT NULL DEFAULT '',
//   bio text NOT NULL DEFAULT '',
//   share_profile boolean NOT NULL DEFAULT false,
//   share_presence boolean NOT NULL DEFAULT false,
//   comments_open boolean NOT NULL DEFAULT true,
//   emblem jsonb NOT NULL DEFAULT '{}',
//   showcase jsonb NOT NULL DEFAULT '{}',
//   updated_at timestamptz NOT NULL DEFAULT now()
// );
// CREATE TABLE profile_comments (
//   id uuid PRIMARY KEY,
//   subject_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   author_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   body text NOT NULL,
//   tone text NOT NULL DEFAULT 'plus',
//   source text NOT NULL DEFAULT 'cod.city',
//   created_at timestamptz NOT NULL DEFAULT now()
// );
// CREATE TABLE recent_players (
//   owner_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   other_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   side text NOT NULL,
//   map_name text NOT NULL,
//   mode_name text NOT NULL,
//   played_at timestamptz NOT NULL,
//   PRIMARY KEY (owner_id, other_id)
// );
// CREATE TABLE friendships (
//   owner_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   friend_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   created_at timestamptz NOT NULL DEFAULT now(),
//   PRIMARY KEY (owner_id, friend_id)
// );
// CREATE TABLE direct_messages (
//   id uuid PRIMARY KEY,
//   sender_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   recipient_id uuid NOT NULL REFERENCES player_profiles(public_id),
//   body text NOT NULL,
//   created_at timestamptz NOT NULL DEFAULT now()
// );
