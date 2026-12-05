// Lädt die vom Importer erzeugten JSON-Dateien (data/) in PostgreSQL. Idempotent: vorhandene Kubuns werden ersetzt.
// Aufruf: DATABASE_URL=postgres://... npx tsx src/load.ts ../data
import fs from 'node:fs';
import path from 'node:path';
import { pool } from './db.js';

const dir = process.argv[2] || path.join(process.cwd(), '..', 'data');
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(dir, p), 'utf8'));

export async function load(dataDir = dir) {
  const r = (p: string) => JSON.parse(fs.readFileSync(path.join(dataDir, p), 'utf8'));
  const kosmos = r('kosmos.json');
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("truncate kubun, property, object, link, meta_similarity, neighbour, review_item restart identity cascade");
    const metas = kosmos.metas.map((m: any) => ({ ...r(`meta/${m.id}.json`), kid: 'meta:' + m.id }));
    const kubuns = kosmos.kubuns.map((k: any) => r(`k/${k.id}.json`));
    // 1. Kubuns (Meta zuerst, weil Eigenschaften auf sie verweisen)
    for (const m of metas) await c.query('insert into kubun(id,label,item_label,is_meta) values($1,$2,$3,true)', [m.kid, m.label, m.itemLabel]);
    for (const k of kubuns) await c.query('insert into kubun(id,label,item_label,grp,config) values($1,$2,$3,$4,$5)', [k.id, k.label, k.itemLabel, k.group, { sections: k.sections, regions: k.regions, poles: k.poles, subtitle: k.subtitle, search: k.search, note: k.note, center: k.center,
      core: k.core, groups: k.groups, defaults: k.defaults, magnet: k.magnet, serendipity: k.serendipity, curation: k.curation }]);
    // 2. Meta-Objekte mit Hierarchie
    const oid = new Map<string, number>();   // 'kubun|ext' -> id
    const bare = (x: string) => x.slice(x.indexOf(':') + 1);   // 'genre:fantasy' -> 'fantasy'
    for (const m of metas) for (const o of m.objects) {
      const res = await c.query('insert into object(kubun_id,ext_id,title,props) values($1,$2,$3,$4) returning id', [m.kid, bare(o.id), o.label, { aliases: o.aliases, auto: !!o.auto }]);
      oid.set(m.kid + '|' + bare(o.id), res.rows[0].id);
    }
    for (const m of metas) for (const o of m.objects) if (o.parent && oid.has(m.kid + '|' + bare(o.parent)))
      await c.query('update object set parent_id=$1 where id=$2', [oid.get(m.kid + '|' + bare(o.parent)), oid.get(m.kid + '|' + bare(o.id))]);
    for (const m of metas) for (const o of m.objects) for (const [b, s] of Object.entries(o.sim || {})) {
      const a = oid.get(m.kid + '|' + bare(o.id)), bb = oid.get(m.kid + '|' + bare(b));
      if (a && bb) await c.query('insert into meta_similarity values($1,$2,$3) on conflict do nothing', [a, bb, s]);
    }
    // 3. Eigenschaften und Objekte
    for (const k of kubuns) {
      let pos = 0;
      for (const p of k.schema) {
        const { key, label, type, weight, meta, target, ...rest } = p;
        await c.query('insert into property values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [k.id, key, label, type, weight ?? 1, meta ? 'meta:' + meta : null, target ?? null, rest, pos++]);
      }
      for (const it of k.items) {
        const res = await c.query('insert into object(kubun_id,ext_id,title,props) values($1,$2,$3,$4) returning id', [k.id, it.id, it.title, it]);
        oid.set(k.id + '|' + it.id, res.rows[0].id);
      }
    }
    // 4. Links (Meta-Werte und kubunlinks)
    for (const k of kubuns) for (const p of k.schema) {
      if (!p.meta && p.type !== 'kubunlink') continue;
      for (const it of k.items) {
        let i = 0;
        for (const v of it[p.key] || []) {
          const tgt = p.meta ? oid.get('meta:' + p.meta + '|' + String(v).split(':').slice(1).join(':')) : oid.get(String(v).replace('/', '|'));
          if (!tgt) continue;
          await c.query('insert into link values($1,$2,$3,1,$4,$5,$6) on conflict do nothing', [oid.get(k.id + '|' + it.id), p.key, tgt, p.provenance ? 'abgeleitet' : 'quelle', p.provenance ? 0.6 : 1, i++]);
        }
      }
    }
    const review = r('pruefliste.json');
    for (const e of review.eintraege) await c.query('insert into review_item(meta_kubun,raw_value,kubun_id,object_title,property) values($1,$2,$3,$4,$5)', ['meta:' + e.meta, e.wert, e.kubun, e.objekt, e.eigenschaft]);
    await c.query('commit');
    return { kubuns: kubuns.length, metas: metas.length, objects: oid.size };
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  load().then(r => { console.log('geladen', r); return pool.end(); }).catch(e => { console.error(e); process.exit(1); });
}
