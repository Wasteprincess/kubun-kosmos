// Tests für core/kubun-core.js   Aufruf: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const K = require('../core/kubun-core.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const L = key => ({ key, label: key, type: 'links', compare: true });

test('Regression: ohne soft/idf rechnet der Kern wie der Demonstrator (alle Filmpaare)', () => {
  // alter Kern aus dem Demonstrator, unverändert kopiert
  const src = fs.readFileSync(path.join(__dirname, 'fixtures/kubun-core-demonstrator.js'), 'utf8');
  const sandbox = {}; new Function('globalThis', 'window', 'module', src)(sandbox, undefined, undefined);
  const Old = sandbox.KubunCore;
  const raw = path.join(__dirname, 'fixtures/films-sample.json');
  const films = JSON.parse(fs.readFileSync(raw, 'utf8'));
  const SCHEMA = [
    { key: 'title', type: 'string', compare: false }, { key: 'year', type: 'int', compare: true },
    { key: 'runtime', type: 'int', compare: true }, L('genres'), L('tags'), L('directors'), L('cast'), L('countries'),
    { key: 'language', type: 'enum', compare: true }, { key: 'format', type: 'enum', compare: true }];
  const a = Old.createKubun(films, SCHEMA), b = K.createKubun(films, SCHEMA, { legacyInt: true });
  let n = 0;
  for (let i = 0; i < films.length; i++) for (let j = i + 1; j < films.length; j++) {
    close(a.distance(films[i], films[j]).norm, b.distance(films[i], films[j]).norm, 1e-12); n++;
  }
  assert.ok(n > 1000);
});

test('links exakt: gleiche Listen 0, disjunkte 1, Teilmenge 0 (Überlappungskoeffizient)', () => {
  const k = K.createKubun([], [L('g')]);
  close(k.propDistance(L('g'), { g: ['a', 'b'] }, { g: ['b', 'a'] }), 0);
  close(k.propDistance(L('g'), { g: ['a'] }, { g: ['b'] }), 1);
  close(k.propDistance(L('g'), { g: ['a'] }, { g: ['a', 'b', 'c'] }), 0);
});

test('weiche Überlappung: rot ist karminrot näher als blau', () => {
  const sim = (a, b) => ({ 'rot|karminrot': 0.9, 'karminrot|rot': 0.9, 'rot|blau': 0.1, 'blau|rot': 0.1 })[a + '|' + b] || 0;
  const p = L('farbe');
  const soft = K.createKubun([], [p], { soft: true, sim: () => sim });
  const hard = K.createKubun([], [p]);
  close(soft.propDistance(p, { farbe: ['rot'] }, { farbe: ['karminrot'] }), 0.1);
  close(soft.propDistance(p, { farbe: ['rot'] }, { farbe: ['blau'] }), 0.9);
  close(hard.propDistance(p, { farbe: ['rot'] }, { farbe: ['karminrot'] }), 1);
  // exakte Treffer bleiben 1 (Distanz 0), auch im weichen Modus
  close(soft.propDistance(p, { farbe: ['rot', 'blau'] }, { farbe: ['blau', 'rot'] }), 0);
});

test('weiche Überlappung abschaltbar: soft=false ignoriert die Meta-Ähnlichkeit', () => {
  const p = L('g');
  const k = K.createKubun([], [p], { soft: false, sim: () => () => 0.8 });
  close(k.propDistance(p, { g: ['x'] }, { g: ['y'] }), 1);
});

test('IDF: ein gemeinsamer seltener Wert zählt mehr als ein häufiger', () => {
  const p = L('t');
  const items = [];
  for (let i = 0; i < 20; i++) items.push({ id: i, t: ['Drama', 'x' + i] });
  items.push({ id: 'a', t: ['Drama', 'Kameramann Z'] }, { id: 'b', t: ['Drama', 'Kameramann Z'] });
  const A = { t: ['Drama', 'Kameramann Z'] }, B = { t: ['Drama', 'y1'] }, C = { t: ['Kameramann Z', 'y2'] };
  const plain = K.createKubun(items, [p]), rare = K.createKubun(items, [p], { idf: true });
  // ohne IDF sind beide Paare gleich weit (je ein gemeinsamer Wert von zwei)
  close(plain.propDistance(p, A, B), plain.propDistance(p, A, C));
  // mit IDF ist das Paar mit dem seltenen gemeinsamen Wert näher
  assert.ok(rare.propDistance(p, A, C) < rare.propDistance(p, A, B));
  // identische Listen bleiben 0
  close(rare.propDistance(p, A, A), 0);
});

test('IDF ohne soft entspricht gewichtetem Überlappungskoeffizienten', () => {
  const s = K.listSimilarity(['a', 'b'], ['b', 'c', 'd'], null, x => ({ a: 1, b: 2, c: 1, d: 1 })[x]);
  close(s, 2 / Math.min(3, 4));
});

test('Gewichte aus dem Schema: weight 0 wird nicht verglichen, weight 2 zählt doppelt', () => {
  const schema = [{ key: 'a', type: 'enum', weight: 2 }, { key: 'b', type: 'enum', weight: 1 }, { key: 'c', type: 'enum', weight: 0 }];
  const k = K.createKubun([], schema);
  assert.deepEqual(k.comparable.map(p => p.key), ['a', 'b']);
  close(k.distance({ a: 'x', b: 'y', c: 1 }, { a: 'x', b: 'z', c: 2 }).norm, 1 / 3);
});

test('Min/Max aus dem Schema normalisieren Zahlen', () => {
  const p = { key: 'n', type: 'int', min: 1, max: 5 };
  const k = K.createKubun([{ n: 2 }, { n: 3 }], [p]);
  close(k.propDistance(p, { n: 2 }, { n: 3 }), 0.25);
});

test('Leere Werte: Standard 0,5, mit missing:skip zählt die Eigenschaft für das Paar nicht', () => {
  const p = { key: 'n', type: 'enum' }, q = { key: 'm', type: 'enum', missing: 'skip' };
  const k = K.createKubun([], [p, q]);
  close(k.distance({ n: 'a' }, { n: 'a' }).norm, (0 + 0) / 1); // m übersprungen
  close(K.createKubun([], [p]).propDistance(p, { n: 'a' }, {}), 0.5);
});

test('Ja/Nein, geordnete Enums und Range', () => {
  const b = { key: 'b', type: 'bool' }, o = { key: 'o', type: 'enum', order: ['Zwerg', 'mittel', 'Riese'] }, r = { key: 'r', type: 'range', min: 0, max: 10 };
  const k = K.createKubun([{ r: [0, 10] }], [b, o, r]);
  close(k.propDistance(b, { b: true }, { b: false }), 1);
  close(k.propDistance(o, { o: 'Zwerg' }, { o: 'mittel' }), 0.5);
  close(k.propDistance(o, { o: 'Zwerg' }, { o: 'Riese' }), 1);
  close(k.propDistance(r, { r: [2, 4] }, { r: [2, 4] }), 0);
  assert.ok(k.propDistance(r, { r: [2, 4] }, { r: [3, 5] }) < k.propDistance(r, { r: [2, 4] }, { r: [7, 9] }));
  assert.ok(k.condMet({ key: 'r', op: '≈', value: 3 }, { r: [2, 4] }));
});

test('metaSim liest die Ähnlichkeitstabelle symmetrisch', () => {
  const s = K.metaSim([{ objects: [{ id: 'ort:de', sim: { 'ort:at': 0.6 } }, { id: 'ort:at', sim: {} }] }]);
  close(s('ort:de', 'ort:at'), 0.6); close(s('ort:at', 'ort:de'), 0.6); close(s('ort:de', 'ort:us'), 0);
});

test('Mit echten Kosmos-Daten: soft+idf verändert Distanzen, bleibt in [0,1]', () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/k/filme.json'), 'utf8'));
  const metas = ['genre', 'thema', 'ort'].map(m => JSON.parse(fs.readFileSync(path.join(__dirname, `../data/meta/${m}.json`), 'utf8')));
  const sim = K.metaSim(metas);
  const items = doc.items.slice(0, 80);
  const a = K.createKubun(items, doc.schema), b = K.createKubun(items, doc.schema, { soft: true, idf: true, sim: () => sim });
  let changed = 0;
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const x = b.distance(items[i], items[j]).norm; assert.ok(x >= 0 && x <= 1);
    if (Math.abs(x - a.distance(items[i], items[j]).norm) > 1e-6) changed++;
  }
  assert.ok(changed > 100, 'soft/idf sollte viele Paare verändern');
});
