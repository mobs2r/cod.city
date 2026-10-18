import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { assertLocalDatabase, isSupabaseHost, resolveDatabaseUrl, supabaseCatalogHit } from '../runtime/admin/store.mjs';

test('database URLs are refused the way pg would connect to Supabase', () => {
  assert.doesNotThrow(() => assertLocalDatabase('memory'));
  assert.doesNotThrow(() => assertLocalDatabase('sqlite:/tmp/codcity.sqlite'));
  assert.doesNotThrow(() => assertLocalDatabase('postgres://db.example.test/codcity'));
  for (const url of [
    'postgres://db.supabase.co/codcity',
    'postgres://db.supabase.co./codcity',
    'postgresql://localhost/codcity?host=db.supabase.co',
    'postgres://localhost/codcity?host=db.supabase.in.',
    'postgres://aws-0.pooler.supabase.com/codcity',
    'postgres://project.supabase.in/codcity',
  ]) assert.throws(() => assertLocalDatabase(url), /Supabase/, url);
  assert.equal(isSupabaseHost('db.supabase.co.'), true);
  assert.equal(isSupabaseHost('notsupabase.com'), false);
  assert.equal(supabaseCatalogHit({ supabase_schemas: 0, supabase_admin: 0 }), false);
  assert.equal(supabaseCatalogHit({ supabase_schemas: 1, supabase_admin: 0 }), true);
  assert.equal(supabaseCatalogHit(null), true);
});

test('Illicit mode without a database URL is unconfigured, and unknown schemes are refused', () => {
  assert.equal(resolveDatabaseUrl('', { standalone: false, rootDir: '/tmp' }), 'unconfigured');
  assert.throws(() => resolveDatabaseUrl('memory', { standalone: false, rootDir: '/tmp' }), /memory/);
  assert.throws(() => resolveDatabaseUrl('file:///tmp/codcity.sqlite', { standalone: true, rootDir: '/tmp' }), /scheme/);
  assert.equal(resolveDatabaseUrl('postgres://db.example.test/cod', { standalone: false, rootDir: '/tmp' }), 'postgres://db.example.test/cod');
  assert.equal(resolveDatabaseUrl('memory', { standalone: true, rootDir: '/tmp' }), 'memory');
  assert.equal(resolveDatabaseUrl('', { standalone: true, rootDir: '/tmp/cod' }), 'sqlite:' + resolve('/tmp/cod', 'data/codcity.sqlite'));
});
