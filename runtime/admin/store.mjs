import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { DEFAULT_GROUPS } from './flags.mjs';

// Local admin, ban, audit, and standalone profile storage.
// SQLite uses Node's built-in node:sqlite. Postgres uses the optional `pg`
// package and only the operator's own URL. A Supabase host is refused so this
// process never runs DDL against the Illicit database.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    rank TEXT NOT NULL,
    flags TEXT NOT NULL,
    immunity INTEGER NOT NULL,
    server_scope TEXT NOT NULL DEFAULT '*'
  )`,
  `CREATE TABLE IF NOT EXISTS admin_members (
    id TEXT PRIMARY KEY,
    account_id TEXT,
    steamid64 TEXT,
    display_name TEXT,
    group_id TEXT NOT NULL,
    server_scope TEXT NOT NULL DEFAULT '*',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bans (
    id TEXT PRIMARY KEY,
    account_id TEXT,
    steamid64 TEXT,
    player_name TEXT,
    scope TEXT NOT NULL,
    server_name TEXT,
    reason TEXT NOT NULL,
    notes TEXT,
    appeal TEXT,
    expires_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    lifted_at TEXT,
    lifted_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL,
    target TEXT,
    reason TEXT,
    server_name TEXT,
    detail TEXT,
    ok INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS local_profiles (
    account_id TEXT PRIMARY KEY,
    progression TEXT NOT NULL,
    loadout TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS server_config (
    server_name TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (server_name, key)
  )`,
];

const SUPABASE_HOST = /(^|\.)supabase\.(co|com|in)$/i;

function normalizeHost(value) {
  let host = String(value || '').trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    host = end > 0 ? host.slice(1, end) : host;
  } else host = host.replace(/:\d+$/, '');
  return host.replace(/\.+$/, '');
}

export function databaseHosts(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  const hosts = [];
  const add = value => {
    for (const part of String(value || '').split(',')) {
      const host = normalizeHost(part);
      if (host) hosts.push(host);
    }
  };
  add(parsed.hostname);
  for (const value of parsed.searchParams.getAll('host')) add(value);
  return hosts;
}

export function isSupabaseHost(host) {
  return SUPABASE_HOST.test(normalizeHost(host));
}

export function assertLocalDatabase(url) {
  if (!url || url === 'memory' || url.startsWith('sqlite:') || String(url).endsWith('.sqlite')) return;
  const hosts = databaseHosts(url);
  if (!hosts) throw Error('CODCITY_DATABASE_URL is not a valid database URL.');
  if (hosts.some(host => isSupabaseHost(host))) {
    throw Error('CODCITY_DATABASE_URL must not point at the Illicit/Supabase database. Use a local SQLite file or the operator\'s own Postgres.');
  }
}

export function supabaseCatalogHit(row) {
  if (!row || typeof row !== 'object') return true;
  return Number(row.supabase_schemas) > 0 || Number(row.supabase_admin) > 0;
}

export function adminStoreNotConfigured() {
  const error = Error('admin_store_not_configured');
  error.statusCode = 503;
  error.code = 'admin_store_not_configured';
  return error;
}

export function resolveDatabaseUrl(value, { standalone, rootDir }) {
  const text = String(value ?? '').trim();
  if (!text) {
    if (standalone) return 'sqlite:' + resolve(rootDir, 'data', 'codcity.sqlite');
    return 'unconfigured';
  }
  if (text === 'memory') {
    if (!standalone) throw Error('CODCITY_DATABASE_URL=memory is only for local standalone. Illicit mode does not keep admin data in memory.');
    return 'memory';
  }
  if (text.startsWith('sqlite:') || (!/^[a-z][a-z0-9+.-]*:/i.test(text) && text.endsWith('.sqlite'))) {
    if (!standalone) throw Error('SQLite is for standalone mode. Illicit mode needs postgres:// or postgresql://, or leave CODCITY_DATABASE_URL unset.');
    return text.startsWith('sqlite:') ? text : 'sqlite:' + text;
  }
  if (text.startsWith('postgres://') || text.startsWith('postgresql://')) return text;
  throw Error('CODCITY_DATABASE_URL must be postgres://, postgresql://, sqlite:, memory, or unset. An unrecognized scheme is not a SQLite path.');
}

function sqlitePath(url) {
  const rest = url.startsWith('sqlite:') ? url.slice('sqlite:'.length) : url;
  if (rest.startsWith('//')) return rest.slice(2);
  return rest;
}

function toPg(sql, params) {
  let index = 0;
  return { text: sql.replace(/\?/g, () => `$${++index}`), values: params };
}

async function seed(db) {
  const applied = await db.get('SELECT id FROM schema_migrations WHERE id = ?', ['admin-v1']);
  for (const group of DEFAULT_GROUPS) {
    const existing = await db.get('SELECT id FROM admin_groups WHERE id = ?', [group.id]);
    if (!existing) await db.run(
      'INSERT INTO admin_groups (id, name, rank, flags, immunity, server_scope) VALUES (?, ?, ?, ?, ?, ?)',
      [group.id, group.name, group.rank, group.flags, group.immunity, group.server],
    );
  }
  if (!applied) await db.run('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', ['admin-v1', new Date().toISOString()]);
}

function memberView(row, group) {
  return {
    ...row,
    account_id: row.account_id ? String(row.account_id).toLowerCase() : row.account_id,
    group_name: group?.name || row.group_id,
    rank: group?.rank || 'player',
    flags: group?.flags || '',
    immunity: group?.immunity ?? 0,
  };
}

function createMemoryStore() {
  const groups = new Map();
  const members = [];
  const bans = [];
  const audit = [];
  const profiles = new Map();
  const config = new Map();
  for (const group of DEFAULT_GROUPS) groups.set(group.id, { ...group, server_scope: group.server });
  return {
    kind: 'memory',
    async groups() { return [...groups.values()]; },
    async group(id) { return groups.get(id) || null; },
    async saveGroup(row) { groups.set(row.id, row); },
    async removeGroup(id) { if (DEFAULT_GROUPS.some(group => group.id === id)) return false; groups.delete(id); return true; },
    async members() {
      return members.map(row => memberView(row, groups.get(row.group_id)));
    },
    async addMember(row) { members.push(row); },
    async removeMember(id) {
      const index = members.findIndex(row => row.id === id);
      if (index < 0) return false;
      members.splice(index, 1);
      return true;
    },
    async membersFor({ accountId, steamId }) {
      const wanted = String(accountId || '').toLowerCase();
      return members.filter(row => (wanted && String(row.account_id || '').toLowerCase() === wanted) || (steamId && row.steamid64 === steamId)).map(row => memberView(row, groups.get(row.group_id)));
    },
    async addBan(row) { bans.push(row); },
    async bans(nowIso) {
      return bans.filter(row => !row.lifted_at && (!row.expires_at || row.expires_at > nowIso)).map(row => ({ ...row }));
    },
    async allBans() { return bans.map(row => ({ ...row })); },
    async liftBan(id, by, at) {
      const row = bans.find(item => item.id === id && !item.lifted_at);
      if (!row) return null;
      row.lifted_at = at;
      row.lifted_by = by;
      return row;
    },
    async banById(id) { return bans.find(row => row.id === id) || null; },
    async noteBan(id, notes, appeal) {
      const row = bans.find(item => item.id === id);
      if (!row) return null;
      if (notes != null) row.notes = notes;
      if (appeal != null) row.appeal = appeal;
      return row;
    },
    async addAudit(row) { audit.push(row); if (audit.length > 5000) audit.shift(); },
    async audit(limit) { return audit.slice(-limit).reverse(); },
    async profile(id) { return profiles.get(id) || null; },
    async saveProfile(row) { profiles.set(row.account_id, row); },
    async configRows(server) { return [...config.entries()].filter(([key]) => key.startsWith(server + '\0')).map(([, row]) => row); },
    async setConfig(server, key, value) { config.set(server + '\0' + key, { server_name: server, key, value }); },
    async close() {},
  };
}

// Illicit mode with no CODCITY_DATABASE_URL. Reads return empty. Writes throw
// so the HTTP layer can answer 503. Nothing is kept in memory.
function createUnconfiguredStore() {
  const refuse = () => { throw adminStoreNotConfigured(); };
  return {
    kind: 'unconfigured',
    async groups() { return []; },
    async group() { return null; },
    async saveGroup() { refuse(); },
    async removeGroup() { refuse(); },
    async members() { return []; },
    async addMember() { refuse(); },
    async removeMember() { refuse(); },
    async membersFor() { return []; },
    async addBan() { refuse(); },
    async bans() { return []; },
    async allBans() { return []; },
    async liftBan() { refuse(); },
    async banById() { return null; },
    async noteBan() { refuse(); },
    async addAudit() {},
    async audit() { return []; },
    async profile() { return null; },
    async saveProfile() { refuse(); },
    async configRows() { return []; },
    async setConfig() { refuse(); },
    async close() {},
  };
}

function wrapSqlite(database) {
  return {
    kind: 'sqlite',
    async get(sql, params = []) { return database.prepare(sql).get(...params) ?? null; },
    async all(sql, params = []) { return database.prepare(sql).all(...params); },
    async run(sql, params = []) { database.prepare(sql).run(...params); },
    async close() { database.close(); },
  };
}

async function wrapPostgres(url) {
  let pg;
  try { pg = await import('pg'); }
  catch { throw Error('CODCITY_DATABASE_URL is Postgres but the pg package failed to load.'); }
  const pool = new pg.default.Pool({ connectionString: url, max: 4 });
  async function query(sql, params = []) {
    const result = await pool.query(toPg(sql, params));
    return result.rows;
  }
  return {
    kind: 'postgres',
    async get(sql, params) { return (await query(sql, params))[0] ?? null; },
    async all(sql, params) { return query(sql, params); },
    async run(sql, params) { await query(sql, params); },
    async close() { await pool.end(); },
  };
}

function repository(db) {
  return {
    kind: db.kind,
    async groups() { return db.all('SELECT id, name, rank, flags, immunity, server_scope FROM admin_groups ORDER BY immunity DESC, name'); },
    async group(id) { return db.get('SELECT id, name, rank, flags, immunity, server_scope FROM admin_groups WHERE id = ?', [id]); },
    async saveGroup(row) {
      const existing = await db.get('SELECT id FROM admin_groups WHERE id = ?', [row.id]);
      if (existing) await db.run('UPDATE admin_groups SET name = ?, rank = ?, flags = ?, immunity = ?, server_scope = ? WHERE id = ?', [row.name, row.rank, row.flags, row.immunity, row.server_scope, row.id]);
      else await db.run('INSERT INTO admin_groups (id, name, rank, flags, immunity, server_scope) VALUES (?, ?, ?, ?, ?, ?)', [row.id, row.name, row.rank, row.flags, row.immunity, row.server_scope]);
    },
    async removeGroup(id) {
      if (DEFAULT_GROUPS.some(group => group.id === id)) return false;
      await db.run('DELETE FROM admin_members WHERE group_id = ?', [id]);
      await db.run('DELETE FROM admin_groups WHERE id = ?', [id]);
      return true;
    },
    async members() {
      return db.all(`SELECT m.id, lower(m.account_id) AS account_id, m.steamid64, m.display_name, m.group_id, m.server_scope, m.created_at, g.name AS group_name, g.rank, g.flags, g.immunity
        FROM admin_members m JOIN admin_groups g ON g.id = m.group_id ORDER BY m.created_at DESC`);
    },
    async addMember(row) {
      await db.run('INSERT INTO admin_members (id, account_id, steamid64, display_name, group_id, server_scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [row.id, row.account_id, row.steamid64, row.display_name, row.group_id, row.server_scope, row.created_at]);
    },
    async removeMember(id) {
      const existing = await db.get('SELECT id FROM admin_members WHERE id = ?', [id]);
      if (!existing) return false;
      await db.run('DELETE FROM admin_members WHERE id = ?', [id]);
      return true;
    },
    async membersFor({ accountId, steamId }) {
      return db.all(`SELECT m.id, lower(m.account_id) AS account_id, m.steamid64, m.group_id, m.server_scope, g.name AS group_name, g.rank, g.flags, g.immunity
        FROM admin_members m JOIN admin_groups g ON g.id = m.group_id
        WHERE (? <> '' AND lower(m.account_id) = lower(?)) OR (? <> '' AND m.steamid64 = ?)`, [accountId || '', accountId || '', steamId || '', steamId || '']);
    },
    async addBan(row) {
      await db.run(`INSERT INTO bans (id, account_id, steamid64, player_name, scope, server_name, reason, notes, appeal, expires_at, created_by, created_at, lifted_at, lifted_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        [row.id, row.account_id, row.steamid64, row.player_name, row.scope, row.server_name, row.reason, row.notes, row.appeal, row.expires_at, row.created_by, row.created_at]);
    },
    async bans(nowIso) {
      return db.all(`SELECT * FROM bans WHERE lifted_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC`, [nowIso]);
    },
    async allBans() { return db.all('SELECT * FROM bans ORDER BY created_at DESC LIMIT 500'); },
    async liftBan(id, by, at) {
      const row = await db.get('SELECT * FROM bans WHERE id = ? AND lifted_at IS NULL', [id]);
      if (!row) return null;
      await db.run('UPDATE bans SET lifted_at = ?, lifted_by = ? WHERE id = ?', [at, by, id]);
      return { ...row, lifted_at: at, lifted_by: by };
    },
    async banById(id) { return db.get('SELECT * FROM bans WHERE id = ?', [id]); },
    async noteBan(id, notes, appeal) {
      const row = await db.get('SELECT * FROM bans WHERE id = ?', [id]);
      if (!row) return null;
      const nextNotes = notes == null ? row.notes : notes;
      const nextAppeal = appeal == null ? row.appeal : appeal;
      await db.run('UPDATE bans SET notes = ?, appeal = ? WHERE id = ?', [nextNotes, nextAppeal, id]);
      return { ...row, notes: nextNotes, appeal: nextAppeal };
    },
    async addAudit(row) {
      await db.run(`INSERT INTO audit_log (id, actor_id, actor_name, action, target, reason, server_name, detail, ok, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.actor_id, row.actor_name, row.action, row.target, row.reason, row.server_name, row.detail, row.ok ? 1 : 0, row.created_at]);
    },
    async audit(limit) { return db.all('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?', [limit]); },
    async profile(id) { return db.get('SELECT * FROM local_profiles WHERE account_id = ?', [id]); },
    async saveProfile(row) {
      const existing = await db.get('SELECT account_id FROM local_profiles WHERE account_id = ?', [row.account_id]);
      if (existing) await db.run('UPDATE local_profiles SET progression = ?, loadout = ?, updated_at = ? WHERE account_id = ?', [row.progression, row.loadout, row.updated_at, row.account_id]);
      else await db.run('INSERT INTO local_profiles (account_id, progression, loadout, updated_at) VALUES (?, ?, ?, ?)', [row.account_id, row.progression, row.loadout, row.updated_at]);
    },
    async configRows(server) { return db.all('SELECT server_name, key, value FROM server_config WHERE server_name = ?', [server]); },
    async setConfig(server, key, value) {
      const existing = await db.get('SELECT key FROM server_config WHERE server_name = ? AND key = ?', [server, key]);
      if (existing) await db.run('UPDATE server_config SET value = ? WHERE server_name = ? AND key = ?', [value, server, key]);
      else await db.run('INSERT INTO server_config (server_name, key, value) VALUES (?, ?, ?)', [server, key, value]);
    },
    async close() { await db.close(); },
  };
}

const SUPABASE_PROBE = `SELECT
  (SELECT COUNT(*)::int FROM pg_namespace WHERE nspname IN ('auth', 'storage')) AS supabase_schemas,
  (SELECT COUNT(*)::int FROM pg_roles WHERE rolname = 'supabase_admin') AS supabase_admin`;

async function refuseSupabaseCatalog(db) {
  let row;
  try { row = await db.get(SUPABASE_PROBE); }
  catch { throw Error('CODCITY_DATABASE_URL could not be checked for a Supabase catalog before DDL. Refusing to start.'); }
  if (supabaseCatalogHit(row)) {
    throw Error('CODCITY_DATABASE_URL looks like a Supabase database (auth or storage schema, or the supabase_admin role). Refusing to run DDL.');
  }
}

// node:sqlite is imported only from here, and only when a standalone SQLite
// file is actually opened. Illicit mode on Node 20 never reaches this import.
async function openSqlite(path) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch (error) {
    console.error(`[cod.city] node:sqlite is unavailable (${error?.message || 'Node < 22.13'}). Standalone admin data is in memory for this process and will be lost on restart. Durable SQLite still needs Node.js >= 22.13.`);
    return null;
  }
  const database = new DatabaseSync(path);
  database.exec('PRAGMA journal_mode = WAL');
  for (const statement of SCHEMA) database.exec(statement);
  return wrapSqlite(database);
}

export async function openAdminStore({ databaseUrl, standalone, rootDir }) {
  const url = resolveDatabaseUrl(databaseUrl, { standalone, rootDir });
  if (url === 'unconfigured') return createUnconfiguredStore();
  if (url === 'memory') return createMemoryStore();
  assertLocalDatabase(url);
  let db;
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    db = await wrapPostgres(url);
    await refuseSupabaseCatalog(db);
    for (const statement of SCHEMA) await db.run(statement);
  } else if (url.startsWith('sqlite:') || url.endsWith('.sqlite')) {
    const file = sqlitePath(url);
    const path = isAbsolute(file) ? file : resolve(rootDir, file);
    mkdirSync(dirname(path), { recursive: true });
    db = await openSqlite(path);
    if (!db) return createMemoryStore();
  } else throw Error('CODCITY_DATABASE_URL scheme is not supported.');
  await seed(db);
  return repository(db);
}

