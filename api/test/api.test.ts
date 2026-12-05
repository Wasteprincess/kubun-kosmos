// Lokaler Test gegen eine echte PostgreSQL-Datenbank: DATABASE_URL=... npx tsx --test test/api.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db.js';
import { load } from '../src/load.js';
import { app } from '../src/app.js';

const call = (p: string, init?: RequestInit) => app.request(p, init);
const json = (b: unknown) => ({ method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } });

test.before(async () => {
  await pool.query(fs.readFileSync(path.join(import.meta.dirname, '../../db/schema.sql'), 'utf8')).catch(() => {});
  const r = await load(path.join(import.meta.dirname, '../../data'));
  assert.ok(r.objects > 1000);
});
test.after(() => pool.end());

test('Kubuns werden gelistet, Meta-Kubuns markiert', async () => {
  const l = await (await call('/kubuns')).json();
  assert.ok(l.find((k: any) => k.id === 'filme' && k.count === 336));
  assert.ok(l.find((k: any) => k.id === 'meta:genre' && k.is_meta));
});
test('Kubun aus der DB hat dasselbe Format wie die statische JSON', async () => {
  const d = await (await call('/kubuns/onio-villager')).json();
  const s = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../data/k/onio-villager.json'), 'utf8'));
  assert.equal(d.items.length, s.items.length);
  assert.deepEqual(d.schema.map((p: any) => p.key), s.schema.map((p: any) => p.key));
});
test('Meta-Objekt Fantasy hat Rückverweise aus Filmen und Spielen', async () => {
  const m = await (await call('/meta/genre/fantasy')).json();
  const kubuns = m.refs.map((r: any) => r.kubun).sort();
  assert.deepEqual(kubuns, ['filme', 'spiele']);
  assert.ok(m.similar.length > 0);
});
test('Nachbarn: soft/idf schaltbar, Ergebnisse unterscheiden sich', async () => {
  const a = await (await call('/kubuns/filme/objects/0/neighbours?k=10')).json();
  const b = await (await call('/kubuns/filme/objects/0/neighbours?k=10&soft=0&idf=0')).json();
  assert.equal(a.neighbours.length, 10);
  assert.notDeepEqual(a.neighbours.map((n: any) => n.distance), b.neighbours.map((n: any) => n.distance));
});
test('Ereignisse nur mit Einwilligung, Widerruf löscht alles', async () => {
  assert.equal((await call('/events', json({ participant: '00000000-0000-0000-0000-000000000000', events: [{ type: 'x' }] }))).status, 403);
  assert.equal((await call('/participants', json({ consent: false }))).status, 400);
  const p = await (await call('/participants', json({ consent: true, consent_version: 'v1-entwurf', study: 'test' }))).json();
  const r = await call('/events', json({ participant: p.id, events: [{ t: Date.now(), s: 's1', k: 'filme', type: 'center', item: { id: '0' } }] }));
  assert.equal(r.status, 201);
  await assert.rejects(pool.query("update event set type='y' where participant_id=$1", [p.id]));
  assert.equal((await call('/participants/' + p.id, { method: 'DELETE' })).status, 200);
  const left = await pool.query('select count(*)::int n from event where participant_id=$1', [p.id]);
  assert.equal(left.rows[0].n, 0);
});
