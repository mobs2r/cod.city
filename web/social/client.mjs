// Talks to the in-memory social routes. Tokens stay in local storage.

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

async function get(path) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export const socialApi = {
  register: body => post('/api/social/register', body),
  presence: body => post('/api/social/presence', body),
  publish: body => post('/api/social/profile', body),
  profile: id => get('/api/social/profile/' + encodeURIComponent(id)),
  comment: body => post('/api/social/comment', body),
  removeComment: body => post('/api/social/comment/delete', body),
  commentsOpen: body => post('/api/social/comments-open', body),
  online: ids => get('/api/social/presence?ids=' + ids.map(encodeURIComponent).join(',')),
  encounter: body => post('/api/social/encounter', body),
  encounterList: matchId => get('/api/social/encounter/' + encodeURIComponent(matchId)),
  chat: body => post('/api/social/chat', body),
  inbox: body => post('/api/social/inbox', body),
};
