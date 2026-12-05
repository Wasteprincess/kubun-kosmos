// Kubun-Kosmos API (Phase 1). Hono, läuft auf Node, Deno oder Bun.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createRequire } from 'node:module';
import { q } from './db.js';

const require = createRequire(import.meta.url);
const Core = require('../../core/kubun-core.js');   // derselbe Kern wie im Browser
const CONSENT_VERSION = process.env.CONSENT_VERSION || 'v1-entwurf';

export const app = new Hono();
app.use('*', cors({ origin: (process.env.ALLOWED_ORIGINS || 'https://wasteprincess.github.io,http://localhost:8000').split(','), allowMethods: ['GET', 'POST', 'DELETE'] }));

app.get('/health', c => c.json({ ok: true }));

app.get('/kubuns', async c => c.json(await q(`select k.id, k.label, k.item_label, k.grp, k.is_meta, count(o.id)::int as count
  from kubun k left join object o on o.kubun_id=k.id group by k.id order by k.is_meta, k.grp, k.label`)));

// Schema und Objekte eines Kubuns (dasselbe Format wie data/k/<id>.json)
app.get('/kubuns/:id', async c => {
  const id = c.req.param('id');
  const [k] = await q('select * from kubun where id=$1', [id]);
  if (!k) return c.json({ error: 'unbekanntes Kubun' }, 404);
  const props = await q('select key,label,type,weight,meta_kubun,target_kubun,config from property where kubun_id=$1 order by position', [id]);
  const items = await q('select props from object where kubun_id=$1 order by id', [id]);
  return c.json({ id: k.id, label: k.label, itemLabel: k.item_label, group: k.grp, ...k.config,
    schema: props.map(p => ({ key: p.key, label: p.label, type: p.type, weight: p.weight, ...(p.meta_kubun ? { meta: p.meta_kubun.slice(5) } : {}), ...(p.target_kubun ? { target: p.target_kubun } : {}), ...p.config })),
    items: items.map(i => i.props) });
});

// Meta-Objekt mit Oberbegriff, verwandten Objekten und Rückverweisen je Kubun
app.get('/meta/:meta/:ext', async c => {
  const kid = 'meta:' + c.req.param('meta'), ext = c.req.param('ext');
  const [o] = await q('select o.id,o.ext_id,o.title,p.ext_id as parent from object o left join object p on p.id=o.parent_id where o.kubun_id=$1 and o.ext_id=$2', [kid, ext]);
  if (!o) return c.json({ error: 'unbekanntes Meta-Objekt' }, 404);
  const refs = await q(`select s.kubun_id as kubun, json_agg(json_build_object('id',s.ext_id,'title',s.title) order by s.title) as objects, count(*)::int as n
    from link l join object s on s.id=l.source_id where l.target_id=$1 group by s.kubun_id`, [o.id]);
  const sim = await q('select b.ext_id, b.title, ms.sim from meta_similarity ms join object b on b.id=ms.b where ms.a=$1 order by ms.sim desc limit 16', [o.id]);
  return c.json({ id: o.ext_id, label: o.title, parent: o.parent, refs, similar: sim });
});

// Nächste Nachbarn eines Objekts; soft und idf abschaltbar (?soft=0&idf=0)
const cache = new Map<string, any>();
async function kubunFor(id: string, soft: boolean, idf: boolean) {
  const key = `${id}|${soft}|${idf}`;
  if (cache.has(key)) return cache.get(key);
  const props = await q('select key,label,type,weight,meta_kubun,config from property where kubun_id=$1 order by position', [id]);
  const items = (await q('select props from object where kubun_id=$1', [id])).map(r => r.props);
  const sims = await q(`select a.kubun_id||':'||a.ext_id as a, b.kubun_id||':'||b.ext_id as b, sim from meta_similarity m
    join object a on a.id=m.a join object b on b.id=m.b where a.kubun_id = any($1)`, [[...new Set(props.map(p => p.meta_kubun).filter(Boolean))]]);
  // Meta-IDs in den Daten haben die Form 'genre:fantasy'; in der DB heißt das Kubun 'meta:genre'
  const docs = [{ objects: Object.values(sims.reduce((acc: any, s: any) => { const a = s.a.slice(5), b = s.b.slice(5); (acc[a] = acc[a] || { id: a, sim: {} }).sim[b] = s.sim; return acc; }, {})) }];
  const schema = props.map(p => ({ key: p.key, label: p.label, type: p.type, weight: p.weight, meta: p.meta_kubun ? p.meta_kubun.slice(5) : undefined, ...p.config,
    compare: p.weight > 0 && p.type !== 'text' }));
  const simFn = Core.metaSim(docs);
  // kubun-core v2: Gruppen, τ und Tversky-Parameter liegen in kubun.config (siehe load.ts)
  const [cfg] = await q('select config from kubun where id=$1', [id]);
  const c2 = (cfg && cfg.config) || {};
  const coreSchema = { core: c2.core || 1, properties: schema, groups: c2.groups || null, defaults: c2.defaults || {}, magnet: c2.magnet || {}, serendipity: c2.serendipity || {} };
  const kb = Core.createKubun(items, coreSchema, { soft, idf, sim: (k: string) => (schema.find(s => s.key === k)?.meta ? simFn : null) });
  cache.set(key, kb);
  return kb;
}
app.get('/kubuns/:id/objects/:ext/neighbours', async c => {
  const soft = c.req.query('soft') !== '0', idf = c.req.query('idf') !== '0', k = Math.min(100, +(c.req.query('k') || 20));
  const kb = await kubunFor(c.req.param('id'), soft, idf);
  const center = kb.items.find((i: any) => i.id === c.req.param('ext'));
  if (!center) return c.json({ error: 'unbekanntes Objekt' }, 404);
  const res = kb.neighbours(center, [], { k });
  return c.json({ center: center.id, algo: { soft, idf }, neighbours: res.map((r: any) => ({ id: r.item.id, title: r.item.title, distance: +r.dist.norm.toFixed(4), parts: r.dist.parts })) });
});

// ---------------------------------------------------------------- Teilnahme und Ereignisse (DSGVO)
app.post('/participants', async c => {
  const b = await c.req.json().catch(() => ({}));
  if (b.consent !== true || b.consent_version !== CONSENT_VERSION) return c.json({ error: 'Einwilligung fehlt oder Version passt nicht', consent_version: CONSENT_VERSION }, 400);
  const [p] = await q('insert into participant(consent_version, study) values($1,$2) returning id, consented_at', [CONSENT_VERSION, b.study ?? null]);
  return c.json(p, 201);
});
app.post('/events', async c => {
  const b = await c.req.json().catch(() => null);
  if (!b || !b.participant || !Array.isArray(b.events)) return c.json({ error: 'participant und events nötig' }, 400);
  const [p] = await q('select id, withdrawn_at from participant where id=$1', [b.participant]).catch(() => []);
  if (!p || p.withdrawn_at) return c.json({ error: 'keine gültige Einwilligung' }, 403);
  const ev = b.events.slice(0, 500);
  for (const e of ev) {
    const { t, s, k, type, ...payload } = e;
    if (typeof type !== 'string') continue;
    await q('insert into event(participant_id,session_id,kubun_id,type,at,payload) values($1,$2,$3,$4,$5,$6)', [p.id, String(s || b.session || 'x'), k ?? null, type, new Date(t || Date.now()), payload]);
  }
  return c.json({ stored: ev.length }, 201);
});
// Widerruf: löscht die Person und alle Ereignisse (on delete cascade)
app.delete('/participants/:id', async c => {
  const r = await q('delete from participant where id=$1 returning id', [c.req.param('id')]).catch(() => []);
  return r.length ? c.json({ deleted: true }) : c.json({ error: 'nicht gefunden' }, 404);
});
