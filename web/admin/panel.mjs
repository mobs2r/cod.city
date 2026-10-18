const root = document.querySelector('#admin-root');
const tabs = [
  ['live', 'Live'],
  ['bans', 'Bans'],
  ['admins', 'Admins'],
  ['audit', 'Audit'],
  ['config', 'Config'],
];
let tab = 'live';
let me = null;

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

async function api(path, options) {
  const response = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || data.text || 'Request failed');
  return data;
}

function shell(body) {
  const trust = me?.trust ? `<p class="trust">Trust is advisory: ${escape(me.trust.band)} / bucket ${escape(me.trust.score_bucket)} / ${escape(me.trust.review_status)}. It never bans.</p>` : '';
  const banner = me?.adminStore === 'not_configured' ? '<p class="admin-banner" role="status">Admin storage is not configured. Bans, groups, and member edits are not saved. Set CODCITY_DATABASE_URL. In-match kick and slay still work.</p>' : '';
  root.innerHTML = `${banner}<header><div><small>cod.city · ${escape(me?.mode || 'server')} · ${escape(me?.server || '')}</small><h1>Admin</h1></div><a class="admin-entry" href="/">Channels</a></header>
    <p class="admin-note">${escape(me?.name || '')} · ${escape(me?.rank || 'player')} · immunity ${escape(me?.immunity ?? 0)}</p>${trust}
    <nav class="admin-nav">${tabs.map(([id, label]) => `<button type="button" data-tab="${id}" ${tab === id ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
    <section class="admin-panel">${body}</section>`;
  root.querySelectorAll('[data-tab]').forEach(button => { button.onclick = () => { tab = button.dataset.tab; draw().catch(fail); }; });
}

function fail(error) {
  root.innerHTML = `<header><div><small>cod.city</small><h1>Admin</h1></div></header><p class="admin-error">${escape(error.message)}</p><p class="admin-note"><a href="/api/auth/steam/start">Sign in with Steam</a> on a standalone server, or sign in through Omerta on an Illicit server, then reload.</p>`;
}

async function draw() {
  if (tab === 'live') {
    const data = await api('/api/admin/overview');
    const rows = data.players.map(player => `<tr><td>${escape(player.name)}</td><td>${escape(player.steamId || player.accountId)}</td><td>${escape(player.id)}</td><td>${escape(player.team)}</td></tr>`).join('');
    shell(`<h2>${escape(data.server)}</h2><table class="admin-table"><thead><tr><th>Player</th><th>Id</th><th>Session</th><th>Team</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No players</td></tr>'}</tbody></table>
      <form class="admin-form" id="command-form"><label>Command<input name="line" placeholder="kick Player reason" required></label><button class="city-button primary" type="submit">Run</button></form><p id="command-result" class="admin-note"></p>`);
    root.querySelector('#command-form').onsubmit = async event => {
      event.preventDefault();
      const line = new FormData(event.target).get('line');
      const result = await api('/api/admin/command', { method: 'POST', body: JSON.stringify({ line }) });
      root.querySelector('#command-result').textContent = result.text;
    };
    return;
  }
  if (tab === 'bans') {
    const [data, reasons] = await Promise.all([api('/api/admin/bans'), api('/api/admin/reasons')]);
    const rows = data.bans.map(ban => `<tr><td>${escape(ban.id)}</td><td>${escape(ban.scope)}</td><td>${escape(ban.player_name || ban.steamid64 || ban.account_id)}</td><td>${escape(ban.reason)}</td><td>${escape(ban.expires_at || 'permanent')}</td><td>${escape(ban.notes || '')}</td><td>${escape(ban.appeal || '')}</td><td>${ban.lifted_at ? 'lifted' : ''}</td></tr>`).join('');
    const options = reasons.reasons.map(reason => `<option value="${escape(reason.id)}" data-duration="${escape(reason.defaultDuration)}">${escape(reason.label)} (${escape(reason.id)})</option>`).join('');
    const first = reasons.reasons[0] || { defaultDuration: 'perm' };
    shell(`<h2>Bans</h2><table class="admin-table"><thead><tr><th>Id</th><th>Scope</th><th>Target</th><th>Reason</th><th>Expires</th><th>Detail</th><th>Appeal</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="8">No bans</td></tr>'}</tbody></table>
      <form class="admin-form" id="ban-form"><label>Target<input name="target" required></label><label>Duration<input name="duration" value="${escape(first.defaultDuration)}" required></label><label>Reason<select name="reason">${options}</select></label><label>Detail<input name="notes" maxlength="160"></label><label>Scope<select name="scope"><option value="ban">This server</option><option value="banall">All servers</option></select></label><button class="city-button primary" type="submit">Ban</button></form>
      <form class="admin-form" id="note-form"><label>Ban id<input name="id" required></label><label>Detail<input name="notes" maxlength="160"></label><label>Appeal<input name="appeal"></label><button class="city-button" type="submit">Save note</button></form>`);
    const reasonSelect = root.querySelector('#ban-form select[name="reason"]');
    const durationInput = root.querySelector('#ban-form input[name="duration"]');
    reasonSelect.onchange = () => { durationInput.value = reasonSelect.selectedOptions[0]?.dataset.duration || durationInput.value; };
    root.querySelector('#ban-form').onsubmit = async event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.target));
      await api('/api/admin/command', { method: 'POST', body: JSON.stringify({ line: `${body.scope} ${body.target} ${body.duration} ${body.reason} ${body.notes}`.trim() }) });
      draw().catch(fail);
    };
    root.querySelector('#note-form').onsubmit = async event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.target));
      await api('/api/admin/bans/note', { method: 'POST', body: JSON.stringify(body) });
      draw().catch(fail);
    };
    return;
  }
  if (tab === 'admins') {
    const data = await api('/api/admin/groups');
    const groups = data.groups.map(group => `<tr><td>${escape(group.name)}</td><td>${escape(group.rank)}</td><td>${escape(group.flags)}</td><td>${escape(group.immunity)}</td><td>${escape(group.server_scope)}</td></tr>`).join('');
    const members = data.members.map(member => `<tr><td>${escape(member.display_name || member.steamid64 || member.account_id)}</td><td>${escape(member.group_name)}</td><td>${escape(member.server_scope)}</td><td><button type="button" data-remove="${escape(member.id)}">Remove</button></td></tr>`).join('');
    const options = data.groups.filter(group => group.rank !== 'owner').map(group => `<option value="${escape(group.id)}">${escape(group.name)}</option>`).join('');
    shell(`<h2>Groups</h2><table class="admin-table"><thead><tr><th>Name</th><th>Rank</th><th>Flags</th><th>Immunity</th><th>Server</th></tr></thead><tbody>${groups}</tbody></table>
      <h2>Assignments</h2><table class="admin-table"><tbody>${members || '<tr><td>No assignments. Root still comes from CODCITY_ROOT_ADMIN_IDS after the platform verifies that Steam id.</td></tr>'}</tbody></table>
      <form class="admin-form" id="member-form"><label>Steam id<input name="steamId"></label><label>Account id<input name="accountId"></label><label>Name<input name="name"></label><label>Group<select name="groupId">${options}</select></label><label>Server<input name="server" value="*"></label><button class="city-button primary" type="submit">Assign</button></form>`);
    root.querySelector('#member-form').onsubmit = async event => {
      event.preventDefault();
      await api('/api/admin/members', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.target))) });
      draw().catch(fail);
    };
    root.querySelectorAll('[data-remove]').forEach(button => { button.onclick = async () => { await api('/api/admin/members/remove', { method: 'POST', body: JSON.stringify({ id: button.dataset.remove }) }); draw().catch(fail); }; });
    return;
  }
  if (tab === 'audit') {
    const data = await api('/api/admin/audit');
    const rows = data.audit.map(row => `<tr><td>${escape(row.created_at)}</td><td>${escape(row.actor_name)}</td><td>${escape(row.action)}</td><td>${escape(row.target)}</td><td>${escape(row.reason)}</td><td>${escape(row.server_name)}</td><td>${escape(row.detail)}</td><td>${row.ok ? 'ok' : 'denied'}</td></tr>`).join('');
    shell(`<h2>Audit</h2><table class="admin-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Reason</th><th>Server</th><th>Detail</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="8">No admin actions yet</td></tr>'}</tbody></table>`);
    return;
  }
  const data = await api('/api/admin/config');
  const cvars = Object.entries(data.cvars).map(([key, value]) => `<li>${escape(key)} ${escape(value)}</li>`).join('');
  const providers = data.providers.map(provider => `<li>${escape(provider.id)} · ${escape(provider.provider)} · ${provider.enabled ? 'on' : 'off'}</li>`).join('');
  const scopes = Object.entries(data.scopes || {}).map(([scope, status]) => `<li>${escape(scope)} off (${escape(status)})</li>`).join('');
  shell(`<h2>Server config</h2><p class="admin-note">Mode ${escape(data.mode)}. Provider secrets stay on the server.</p><ul>${cvars}</ul><h2>License providers</h2><ul>${providers}</ul><h2>Illicit scopes</h2><ul>${scopes || '<li>No scope has returned 403.</li>'}</ul>`);
}

try {
  me = await api('/api/admin/me');
  if (!me.staff) throw Error('This account is not an admin on this server.');
  await draw();
} catch (error) { fail(error); }
