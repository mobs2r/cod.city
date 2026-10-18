// The console asks the server. It does not decide who is an admin.

const COMMANDS = new Set(['players', 'kick', 'ban', 'banall', 'banid', 'unban', 'mute', 'gag', 'unmute', 'ungag', 'slay', 'slap', 'freeze', 'unfreeze', 'bring', 'goto', 'teleport', 'noclip', 'god', 'spectate', 'forceteam', 'map', 'mode', 'restart', 'end', 'cvar', 'say', 'announce', 'status', 'adminhelp']);

export function isAdminCommand(line) {
  const text = String(line ?? '').trim().replace(/^!/, '');
  const head = text.split(/\s+/)[0]?.toLowerCase();
  return COMMANDS.has(head);
}

export function submitAdminCommand(line, write) {
  write({ cls: 'echo', text: 'Asking the server.' });
  const position = globalThis.__codcityAdminPosition;
  fetch('/api/admin/command', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ line, ...(Array.isArray(position) ? { position } : {}) }),
  }).then(async response => {
    const data = await response.json().catch(() => ({}));
    const text = data.text || data.error || (response.ok ? 'Done.' : 'Admin command refused.');
    for (const row of String(text).split('\n')) write({ cls: response.ok ? 'echo' : 'error', text: row });
  }).catch(() => write({ cls: 'error', text: 'Admin command failed.' }));
}
