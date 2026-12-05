// Tests für core/kubun-core.js (kubun-core v2, gleiche Datei wie im Repo kubun-demonstrator)
// Aufruf: node --test tests/   (oder npm test, dann auch die Importer-Tests)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const K = require('../core/kubun-core.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const L = (key, extra) => Object.assign({ key, label: key, type: 'links', compare: true }, extra);
const readDoc = id => JSON.parse(fs.readFileSync(path.join(__dirname, `../data/k/${id}.json`), 'utf8'));
const readMeta = id => JSON.parse(fs.readFileSync(path.join(__dirname, `../data/meta/${id}.json`), 'utf8'));
// so baut auch app.js das Schema für den Kern
const coreSchema = doc => ({ core: doc.core || 1, properties: doc.schema, groups: doc.groups || null, defaults: doc.defaults || {},
  magnet: doc.magnet || {}, serendipity: doc.serendipity || {}, curation: doc.curation || null });
const KUBUNS = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/kosmos.json'), 'utf8')).kubuns.map(k => k.id);

test('Kern ist v2 und bringt Begründung, Skelett, Auswahl und metaSim mit', () => {
  assert.equal(K.VERSION, 2);
  const k = K.createKubun([], [L('g')]);
  for (const f of ['distance', 'distanceSym', 'explain', 'skeleton', 'curate', 'adventure', 'satisfaction', 'condMet', 'neighbours'])
    assert.equal(typeof k[f], 'function', f);
  assert.equal(typeof K.metaSim, 'function');
});

test('Alle Kosmos-Schemas: Gruppen summieren sich zu 1, jede Facette hat eine Gruppe, Zahlen haben τ', () => {
  assert.equal(KUBUNS.length, 7);
  for (const id of KUBUNS) {
    const doc = readDoc(id);
    assert.equal(doc.core, 2, id);
    assert.equal(doc.curation.status, 'vorläufig', id);
    close(Object.values(doc.groups).reduce((s, g) => s + g.weight, 0), 1, 1e-9);
    const kb = K.createKubun(doc.items, coreSchema(doc));
    close(kb.weightTotal, 1, 1e-9);
    for (const f of kb.facets) {
      assert.ok(doc.groups[f.group], `${id}.${f.key}: Gruppe`);
      if (f.type === 'int' || f.type === 'float') assert.ok(f.tau > 0 && !f.tauSuggested, `${id}.${f.key}: τ aus dem Schema`);
      assert.ok(f.phrase, `${id}.${f.key}: phrase für Abstecher`);
    }
  }
});

test('Filme im Kosmos rechnen mit denselben Gewichten wie im Demonstrator', () => {
  const kb = K.createKubun(readDoc('filme').items, coreSchema(readDoc('filme')));
  const w = Object.fromEntries(kb.facets.map(f => [f.key, Math.round(f.w * 1e4) / 1e4]));
  assert.deepEqual(w, { year: 0.15, runtime: 0.04, genres: 0.14, tags: 0.21, directors: 0.15, cast: 0.1, countries: 0.105, language: 0.045, format: 0.06 });
  assert.equal(kb.facets.find(f => f.key === 'year').tau, 10);
});

test('Teilmengen-Fall (gerichteter Tversky): 0,71 und 0,38', () => {
  const s = { core: 2, properties: [L('g', { alpha: 0.8, beta: 0.2, idf: false })] };
  const A = { g: ['Drama'] }, B = { g: ['Drama', 'Krimi', 'Thriller'] };
  const k = K.createKubun([A, B], s);
  close(Math.round((1 - k.distance(A, B).d) * 100) / 100, 0.71);
  close(Math.round((1 - k.distance(B, A).d) * 100) / 100, 0.38);
});

test('Weiche Treffer über das Meta-Kubun: rot ist karminrot näher als blau', () => {
  const sim = (a, b) => ({ 'rot|karminrot': 0.9, 'karminrot|rot': 0.9, 'rot|blau': 0.1, 'blau|rot': 0.1 })[a + '|' + b] || 0;
  const p = L('farbe', { idf: false });
  const soft = K.createKubun([], [p], { soft: true, sim: () => sim });
  const hard = K.createKubun([], [p]);
  const d = (k, a, b) => k.distance({ farbe: a }, { farbe: b }).d;
  // S = 0,9 / (0,9 + 0,8 · 0,1 + 0,2 · 0,1) = 0,9
  close(d(soft, ['rot'], ['karminrot']), 0.1);
  close(d(soft, ['rot'], ['blau']), 0.9);
  close(d(hard, ['rot'], ['karminrot']), 1);
  close(d(soft, ['rot', 'blau'], ['blau', 'rot']), 0, 1e-12); // exakte Treffer bleiben 1
  // Magnet „enthält rot“ ist für karminrot zu 90 % erfüllt
  close(soft.satisfaction({ key: 'farbe', op: '=', value: 'rot', kind: 'weight' }, { farbe: ['karminrot'] }), 0.9);
});

test('Weiche Treffer abschaltbar: soft=false ignoriert die Meta-Ähnlichkeit', () => {
  const k = K.createKubun([], [L('g', { idf: false })], { soft: false, sim: () => () => 0.8 });
  close(k.distance({ g: ['x'] }, { g: ['y'] }).d, 1);
});

test('Seltenheit (IDF): gemeinsamer seltener Wert zählt mehr; idf=false schaltet ab', () => {
  const p = L('t');
  const items = [];
  for (let i = 0; i < 20; i++) items.push({ id: i, t: ['Drama', 'x' + i] });
  items.push({ id: 'a', t: ['Drama', 'Kameramann Z'] }, { id: 'b', t: ['Drama', 'Kameramann Z'] });
  const A = { t: ['Drama', 'Kameramann Z'] }, B = { t: ['Drama', 'y1'] }, C = { t: ['Kameramann Z', 'y2'] };
  const plain = K.createKubun(items, [p], { idf: false }), rare = K.createKubun(items, [p]);
  close(plain.distance(A, B).d, plain.distance(A, C).d);
  assert.ok(rare.distance(A, C).d < rare.distance(A, B).d);
  close(rare.distance(A, A).d, 0);
});

test('Schema ohne Gruppen (Liste): weight 0 wird nicht verglichen, weight 2 zählt doppelt', () => {
  const schema = [{ key: 'a', type: 'enum', weight: 2, compare: true }, { key: 'b', type: 'enum', weight: 1, compare: true }, { key: 'c', type: 'enum', weight: 0, compare: false }];
  const k = K.createKubun([], schema);
  assert.deepEqual(k.comparable.map(p => p.key), ['a', 'b']);
  close(k.distance({ a: 'x', b: 'y', c: 1 }, { a: 'x', b: 'z', c: 2 }).norm, 1 / 3);
});

test('Fehlende Werte fallen heraus (Gower), statt als 0,5 geschätzt zu werden; Abdeckung zeigt es an', () => {
  const s = { core: 2, groups: { a: { weight: 0.5 }, b: { weight: 0.5 } }, properties: [{ key: 'n', type: 'enum', group: 'a' }, { key: 'm', type: 'enum', group: 'b' }] };
  const k = K.createKubun([], s);
  const x = k.distance({ n: 'a', m: 'q' }, { n: 'a' });
  close(x.d, 0); assert.equal(x.parts.m, null); close(x.coverage, 0.5);
  // leere Werte aus dem Schema (empty_values, z. B. Spielzeit 0) gelten als fehlend
  const t = K.createKubun([], { core: 2, properties: [{ key: 'p', type: 'int', tau: 60, empty_values: [0] }] });
  assert.equal(t.distance({ p: 0 }, { p: 120 }).parts.p, null);
});

test('Ja/Nein, geordnete Enums und Bereiche', () => {
  const b = { key: 'b', type: 'bool' }, o = { key: 'o', type: 'enum', order: ['Zwerg', 'mittel', 'Riese'] }, r = { key: 'r', type: 'range', tau: 2 };
  const k = K.createKubun([{ r: [0, 10] }], { core: 2, properties: [b, o, r] });
  const pd = (key, x, y) => k.distance({ [key]: x }, { [key]: y }).parts[key];
  close(pd('b', true, false), 1);
  close(pd('o', 'Zwerg', 'mittel'), 0.5);
  close(pd('o', 'Zwerg', 'Riese'), 1);
  close(pd('r', [2, 4], [2, 4]), 0);
  assert.ok(pd('r', [2, 4], [3, 5]) < pd('r', [2, 4], [7, 9]));
  assert.ok(k.condMet({ key: 'r', op: '≈', value: 3 }, { r: [2, 4] }));
  assert.ok(k.condMet({ key: 'b', op: '=', value: true }, { b: true }));
  assert.ok(!k.condMet({ key: 'b', op: '=', value: true }, { b: false }));
});

test('metaSim liest die Ähnlichkeitstabelle symmetrisch', () => {
  const s = K.metaSim([{ objects: [{ id: 'ort:de', sim: { 'ort:at': 0.6 } }, { id: 'ort:at', sim: {} }] }]);
  close(s('ort:de', 'ort:at'), 0.6); close(s('ort:at', 'ort:de'), 0.6); close(s('ort:de', 'ort:us'), 0);
});

test('Echte Kosmos-Daten: weiche Treffer verändern Distanzen, alles bleibt in [0, 1]', () => {
  const doc = readDoc('filme');
  const sim = K.metaSim(['genre', 'thema', 'ort'].map(readMeta));
  const items = doc.items.slice(0, 80);
  const metaOf = key => doc.schema.find(p => p.key === key).meta;
  const a = K.createKubun(items, coreSchema(doc), { soft: false }), b = K.createKubun(items, coreSchema(doc), { soft: true, sim: key => (metaOf(key) ? sim : null) });
  let changed = 0;
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const x = b.distance(items[i], items[j]).d; assert.ok(x >= 0 && x <= 1);
    if (Math.abs(x - a.distance(items[i], items[j]).d) > 1e-6) changed++;
  }
  assert.ok(changed > 100, 'weiche Treffer sollten viele Paare verändern');
});

test('Begründung und Auswahl laufen auf jedem Kosmos-Kubun', () => {
  for (const id of KUBUNS) {
    const doc = readDoc(id), kb = K.createKubun(doc.items, coreSchema(doc));
    const c = doc.items[0];
    const cur = kb.curate(c, [], { k: 12 });
    assert.ok(cur.picks.length + cur.detours.length <= 12, id);
    assert.ok(cur.picks.length > 0, id);
    const e = kb.explain(c, cur.picks[0].item);
    assert.ok(e.top.length <= 3 && e.top.every(t => t.share >= 0 && t.share <= 1), id);
    for (const d of cur.detours) assert.ok(d.bridge.length > 0, id);
  }
});
