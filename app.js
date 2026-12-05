/* Kubun-Kosmos – App (Phase 0, statisch)
 * Basis: Kubun Demonstrator (Design, Weltkarte, Himmelsrichtungen, Gewichte/Filter, Ghost, Mutant, Interaktionsprotokoll).
 * Neu: Daten und Schema kommen aus data/k/<kubun>.json, Meta-Kubuns aus data/meta/<meta>.json,
 * Kubun-Wechsel über die Breadcrumb, Sprünge über Meta-Objekte und Rückverweise, weiche Überlappung und IDF.
 * Interaktionsdaten bleiben im Browser (localStorage); es wird nichts gesendet.
 */
(async function () {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mobile = () => window.matchMedia('(max-width:760px)').matches;
const params = new URLSearchParams(location.search);
const getJSON = async u => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
const gstore = { get(k, d) { try { const v = localStorage.getItem('kubun.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('kubun.' + k, JSON.stringify(v)); } catch (e) {} } };

/* ---------- Laden ---------- */
let KOSMOS;
try { KOSMOS = await getJSON('data/kosmos.json'); }
catch (e) { $('loading').textContent = 'Daten konnten nicht geladen werden. Bitte über einen Webserver öffnen (siehe README).'; return; }
const KID = params.get('k') || gstore.get('lastKubun', 'filme');
const isMetaKubun = KID.startsWith('meta:');
const META = {};          // metaId -> doc mit byId
const loadMeta = async id => { if (META[id]) return META[id]; const d = await getJSON(`data/meta/${id}.json`); d.byId = new Map(d.objects.map(o => [o.id, o])); META[id] = d; return d; };
await Promise.all(KOSMOS.metas.map(m => loadMeta(m.id)));
const KINFO = new Map(KOSMOS.kubuns.map(k => [k.id, k]));

let DOC;
if (isMetaKubun) DOC = metaAsKubun(META[KID.slice(5)]);
else {
  if (!KINFO.has(KID)) { location.replace('?k=filme'); return; }
  DOC = await getJSON(`data/k/${KID}.json`);
}
gstore.set('lastKubun', KID);
// Titel verlinkter Kubuns (kubunlink) nachladen
const TITLES = {};
for (const t of new Set(DOC.schema.filter(p => p.type === 'kubunlink').map(p => p.target))) {
  if (t === DOC.id) continue;
  try { const d = await getJSON(`data/k/${t}.json`); TITLES[t] = new Map(d.items.map(i => [i.id, i.title])); } catch (e) {}
}
TITLES[DOC.id] = new Map(DOC.items.map(i => [i.id, i.title]));

function metaAsKubun(m) {
  const used = m.objects.filter(o => o.countTotal > 0);
  const kl = Object.fromEntries(KOSMOS.kubuns.map(k => [k.id, k.label]));
  const items = used.map(o => ({
    id: o.id, title: o.label, parent: o.parent || null,
    kubuns: Object.keys(o.refs || {}).filter(k => (o.refs[k] || []).length),
    count: o.countTotal, related: Object.keys(o.sim || {}).slice(0, 8), children: o.children || [], _meta: o
  }));
  return {
    id: 'meta:' + m.id, label: m.label, itemLabel: m.itemLabel, group: 'Meta-Kubuns', meta: true,
    note: `Meta-Kubun: ${used.length} ${m.label}-Objekte, auf die andere Kubuns verweisen. Nähe ergibt sich aus Oberbegriff, Vorkommen und verwandten Objekten.`,
    subtitle: ['parent', 'count'], search: ['title'],
    schema: [
      { key: 'parent', label: 'Oberbegriff', type: 'enum', meta: m.id, weight: 2, compare: true },
      { key: 'kubuns', label: 'Kommt vor in', type: 'links', weight: 1, compare: true, labels: kl },
      { key: 'related', label: 'Verwandt', type: 'links', meta: m.id, weight: 2, compare: true },
      { key: 'children', label: 'Unterbegriffe', type: 'links', meta: m.id, weight: 0, compare: false },
      { key: 'count', label: 'Rückverweise', type: 'int', weight: 1, compare: true }
    ],
    sections: [{ id: 'meta', label: m.label, keys: ['parent', 'children', 'related', 'kubuns', 'count'] }],
    regions: { key: 'parent', max: 9, min_members: 3 }, poles: { keys: ['kubuns', 'parent'] }, items
  };
}

/* ---------- Kubun-Konfiguration ---------- */
const NS = 'k.' + DOC.id + '.';
const store = { get: (k, d) => gstore.get(NS + k, d), set: (k, v) => gstore.set(NS + k, v) };
const ITEMS = DOC.items;          // wird um Ghosts/Mutanten erweitert
const SCHEMA = DOC.schema.map(p => ({ ...p, compare: p.compare !== false && p.type !== 'text' && (p.weight ?? 1) > 0 }));
const SECTIONS = DOC.sections && DOC.sections.length ? DOC.sections : [{ id: 'all', label: 'Eigenschaften', keys: SCHEMA.map(p => p.key) }];
const ITEM = DOC.itemLabel || 'Eintrag';
const THEMES = [['cosmic', 'Cosmic Blip', '#09121b', '#ffad00'], ['royal', 'Royal Peanut', '#feb010', '#724400'], ['princess', 'Princess Gum', '#fe40d8', '#ffb200'], ['charcoal', 'Charcoal', '#1e1e1e', '#ffad00']];
const DIRS = { n: { x: 0, y: -1, name: 'Norden', arrow: '↑' }, e: { x: 1, y: 0, name: 'Osten', arrow: '→' }, s: { x: 0, y: 1, name: 'Süden', arrow: '↓' }, w: { x: -1, y: 0, name: 'Westen', arrow: '←' } };
const ALGO = { soft: gstore.get('algo.soft', true), idf: gstore.get('algo.idf', true) };
const metaSim = KubunCore.metaSim(Object.values(META));
// kubun-core v2: Schema mit Gruppen, τ und Tversky-Parametern (Konzept „Kubun Ähnlichkeitsalgorithmus Konzept v1“)
const CORE_SCHEMA = { core: DOC.core || 1, properties: SCHEMA, groups: DOC.groups || null, defaults: DOC.defaults || {}, magnet: DOC.magnet || {}, serendipity: DOC.serendipity || {}, curation: DOC.curation || null };
function makeKubun() { return KubunCore.createKubun(ITEMS, CORE_SCHEMA, { soft: ALGO.soft, idf: ALGO.idf, sim: key => (propOf(key).meta ? metaSim : null) }); }
const propOf = k => SCHEMA.find(p => p.key === k);
let kb = makeKubun();
const N = DOC.items.length;
const byId = new Map(ITEMS.map(f => [f.id, f]));
const idx = new Map(ITEMS.map((f, i) => [f.id, i]));

/* Anzeige von Werten */
function valueLabel(p, v) {
  if (v === null || v === undefined) return '–';
  if (p.meta) { const m = META[p.meta]; const o = m && m.byId.get(v); return o ? o.label : String(v).split(':').pop(); }
  if (p.type === 'kubunlink') { const [k, id] = String(v).split('/'); return (TITLES[k] && TITLES[k].get(id)) || id; }
  if (p.labels) return p.labels[v] || v;
  if (p.type === 'bool') return v ? (p.label_true || 'ja') : (p.label_false || 'nein');
  if ((p.type === 'int' || p.type === 'float') && p.unit) return `${v} ${p.unit}`;
  if (p.type === 'range') return `${v[0]} bis ${v[1]}${p.unit ? ' ' + p.unit : ''}`;
  return String(v);
}
const valuesOf = (f, p) => { const v = f[p.key]; if (v === null || v === undefined || v === '') return []; return Array.isArray(v) && p.type !== 'range' ? v : [v]; };
const subtitleOf = f => (DOC.subtitle || []).map(k => { const p = propOf(k); if (!p) return ''; const vs = valuesOf(f, p); return vs.slice(0, 2).map(v => valueLabel(p, v)).join(', '); }).filter(Boolean);
const shortLabel = s => s.length > 26 ? s.slice(0, 25) + '…' : s;

/* ---------- Pole (Himmelsrichtungen) ---------- */
const poleKeys = (DOC.poles && DOC.poles.keys) || SCHEMA.filter(p => p.compare && (p.type === 'links' || p.type === 'enum')).slice(0, 2).map(p => p.key);
const POLE_OPTIONS = [];
for (const k of poleKeys) {
  const p = propOf(k); if (!p) continue; const c = new Map();
  for (const f of DOC.items) for (const v of valuesOf(f, p)) c.set(v, (c.get(v) || 0) + 1);
  const min = Math.max(3, Math.round(N * 0.03));
  [...c.entries()].filter(([, n]) => n >= min && n < N * 0.8).sort((a, b) => b[1] - a[1]).slice(0, 14)
    .forEach(([v]) => POLE_OPTIONS.push(k + '=' + v));
}
const poleParts = p => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; };
const poleLabel = p => { if (!p) return ''; const [k, v] = poleParts(p); const q = propOf(k); return q ? valueLabel(q, v) : v; };
const hasPole = (f, p) => { if (!p) return 0; const [k, v] = poleParts(p); const q = propOf(k); if (!q) return 0; return valuesOf(f, q).some(x => String(x) === v) ? 1 : 0; };
function defaultPoles() {
  const d = (DOC.poles && DOC.poles.defaults) || {}; const out = { n: null, e: null, s: null, w: null };
  const opts = POLE_OPTIONS.slice();
  for (const dir of ['n', 'e', 's', 'w']) { if (d[dir] && POLE_OPTIONS.includes(d[dir])) out[dir] = d[dir]; }
  for (const dir of ['n', 'e', 's', 'w']) if (!out[dir]) { const o = opts.find(x => !Object.values(out).includes(x)); out[dir] = o || null; }
  return out;
}

/* ---------- Zustand ---------- */
const startCenter = params.get('c') && byId.get(params.get('c')) || (DOC.center && ITEMS.find(f => f.title === DOC.center)) || ITEMS[0];
const S = {
  center: startCenter, sel: null, conds: [], history: [],
  open: null, model: gstore.get('model', 'magnet'), theme: gstore.get('theme', 'cosmic'), labels: gstore.get('labels', 24),
  favs: store.get('favs', []), collapsed: {}, drawer: false,
  poles: (() => { const p = store.get('poles', null); return p && Object.values(p).every(x => !x || POLE_OPTIONS.includes(x)) ? p : defaultPoles(); })()
};
const cam = { x: 0, y: 0, z: 1 };

/* ---------- Kosmos-Pfad (Breadcrumb) ---------- */
const TRAIL_KEY = 'kubun.trail';
const getTrail = () => { try { return JSON.parse(sessionStorage.getItem(TRAIL_KEY) || '[]'); } catch (e) { return []; } };
const setTrail = t => { try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(t.slice(-12))); } catch (e) {} };
function kubunLabel(k) { if (k.startsWith('meta:')) { const m = META[k.slice(5)]; return m ? m.label : k; } const i = KINFO.get(k); return i ? i.label : k; }
function go(k, c, via, viaLabel) {
  const t = getTrail();
  t.push({ k: DOC.id, c: S.center.id, title: S.center.title, label: DOC.label });
  setTrail(t);
  LOG.add('kubun_jump', { from: { kubun: DOC.id, item: ref(S.center) }, to: { kubun: k, item: c }, via, ...(viaLabel ? { label: viaLabel } : {}) });
  store.set('poles', S.poles);
  location.assign(`?k=${encodeURIComponent(k)}${c ? '&c=' + encodeURIComponent(c) : ''}`);
}
function renderCrumbs() {
  const trail = getTrail().slice(-2);
  let h = `<button class="crumb root" id="kosmosBtn" aria-haspopup="dialog" aria-label="Kubun wechseln"><i class="kb-i sm kb-i-cluster"></i>Kosmos</button>`;
  trail.forEach((t, i) => { h += `<span class="sep">›</span><button class="crumb" data-back="${i}" title="Zurück zu ${esc(t.title)} in ${esc(t.label)}">${esc(shortLabel(t.label))}</button>`; });
  h += `<span class="sep">›</span><span class="crumb here">${esc(DOC.label)}</span>`;
  $('kubunName').innerHTML = h;
  $('kosmosBtn').onclick = e => { e.stopPropagation(); openKosmos(); };
  $('kubunName').querySelectorAll('[data-back]').forEach(b => b.onclick = () => {
    const all = getTrail(), cut = all.length - trail.length + (+b.dataset.back); const t = all[cut];
    setTrail(all.slice(0, cut)); LOG.add('kubun_back', { to: { kubun: t.k, item: t.c } });
    location.assign(`?k=${encodeURIComponent(t.k)}&c=${encodeURIComponent(t.c)}`);
  });
}
function openKosmos(on) {
  const box = $('kosmosPop'); if (on === undefined) on = box.hidden; if (!on) { box.hidden = true; return; }
  const groups = {}; KOSMOS.kubuns.forEach(k => (groups[k.group || 'Weitere'] = groups[k.group || 'Weitere'] || []).push(k));
  let h = `<h4>Kubun wählen</h4><p>Jedes Kubun ist eine eigene Karte. Meta-Kubuns verbinden sie: Werte wie Genre, Ort oder Material sind dort eigene Objekte mit Rückverweisen.</p>`;
  for (const [g, ks] of Object.entries(groups)) h += `<div class="kgroup"><b>${esc(g)}</b>` + ks.map(k => `<button class="kopt${k.id === DOC.id ? ' on' : ''}" data-k="${esc(k.id)}">${esc(k.label)}<em>${k.count}</em></button>`).join('') + `</div>`;
  h += `<div class="kgroup"><b>Meta-Kubuns</b>` + KOSMOS.metas.map(m => `<button class="kopt meta${('meta:' + m.id) === DOC.id ? ' on' : ''}" data-k="meta:${esc(m.id)}">${esc(m.label)}<em>${m.used}</em></button>`).join('') + `</div>`;
  box.innerHTML = h; box.hidden = false;
  box.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { if (b.dataset.k === DOC.id) { box.hidden = true; return; } go(b.dataset.k, null, 'switcher'); });
}
document.addEventListener('click', e => { const c = $('kosmosPop'); if (!c.hidden && !e.target.closest('#kosmosPop') && !e.target.closest('#kosmosBtn')) c.hidden = true; });

/* ---------- Vermessung: Distanzmatrix, Nachbarn, Einbettung ---------- */
const CAP = N + 48;
const D = new Float32Array(CAP * CAP);
const KNN = 12, nn = [];
const base = new Float32Array(2 * CAP);
const shown = new Float32Array(2 * CAP);
const target = new Float32Array(2 * CAP);
let SCALE = 300;

function measure() {
  for (let i = 0; i < N; i++) { for (let j = i + 1; j < N; j++) { const d = kb.distance(ITEMS[i], ITEMS[j]).norm; D[i * CAP + j] = d; D[j * CAP + i] = d; } }
  for (let i = 0; i < N; i++) {
    const row = []; for (let j = 0; j < N; j++) if (j !== i) row.push(j);
    row.sort((a, b) => D[i * CAP + a] - D[i * CAP + b]); nn[i] = row.slice(0, KNN);
  }
  const B = new Float64Array(N * N), rm = new Float64Array(N); let gm = 0;
  for (let i = 0; i < N; i++) { for (let j = 0; j < N; j++) { const v = D[i * CAP + j] ** 2; B[i * N + j] = v; rm[i] += v; } gm += rm[i]; rm[i] /= N; }
  gm /= N * N;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) B[i * N + j] = -0.5 * (B[i * N + j] - rm[i] - rm[j] + gm);
  const vecs = [], vals = [];
  for (let k = 0; k < 2; k++) {
    let v = new Float64Array(N).map((_, i) => Math.sin(i * 1.7 + k * 3.1) + 0.3);
    let lam = 0;
    for (let it = 0; it < 120; it++) {
      const w = new Float64Array(N);
      for (let i = 0; i < N; i++) { let s = 0; const o = i * N; for (let j = 0; j < N; j++) s += B[o + j] * v[j]; w[i] = s; }
      for (const pv of vecs) { let dot = 0; for (let i = 0; i < N; i++) dot += w[i] * pv[i]; for (let i = 0; i < N; i++) w[i] -= dot * pv[i]; }
      let nrm = 0; for (let i = 0; i < N; i++) nrm += w[i] * w[i]; nrm = Math.sqrt(nrm) || 1; lam = nrm;
      for (let i = 0; i < N; i++) v[i] = w[i] / nrm;
    }
    vecs.push(v); vals.push(lam);
  }
  // Maßstab aus dem Abstand zum nächsten nicht identischen Nachbarn: Bei lückenhaften Daten (Gower lässt leere
  // Facetten aus) haben viele Einträge rechnerische Zwillinge mit Abstand 0, die sonst den Maßstab sprengen
  let nnm = 0, nnc = 0; for (let i = 0; i < N; i++) { const j = nn[i].find(q => D[i * CAP + q] > 1e-9); if (j != null) { nnm += D[i * CAP + j]; nnc++; } } nnm /= Math.max(1, nnc);
  SCALE = 140 / Math.max(.02, nnm);
  // kleiner fester Versatz (Goldener Winkel): rechnerische Zwillinge liegen sonst exakt übereinander, und die Abstoßung hat keine Richtung
  for (let i = 0; i < N; i++) { base[2 * i] = vecs[0][i] * Math.sqrt(vals[0]) * SCALE + 4 * Math.cos(i * 2.39996); base[2 * i + 1] = vecs[1][i] * Math.sqrt(vals[1]) * SCALE + 4 * Math.sin(i * 2.39996); }
}
function affinity(i, p) { if (!p) return 0; let s = 0; for (const j of nn[i]) s += hasPole(ITEMS[j], p); return 0.6 * hasPole(ITEMS[i], p) + 0.4 * s / KNN; }
function relax(iters, withPoles) {
  const P = base, A = Math.sqrt(N) * 95;
  let ax = null, ay = null;
  const poles = S.poles, active = withPoles && (poles.n || poles.e || poles.s || poles.w);
  if (active) { ax = new Float32Array(N); ay = new Float32Array(N);
    for (let i = 0; i < N; i++) { ax[i] = affinity(i, poles.e) - affinity(i, poles.w); ay[i] = affinity(i, poles.s) - affinity(i, poles.n); } }
  const R = 88;
  for (let it = 0; it < iters; it++) {
    const cool = 1 - it / iters;
    for (let i = 0; i < N; i++) for (const j of nn[i]) {
      const dx = P[2 * j] - P[2 * i], dy = P[2 * j + 1] - P[2 * i + 1], d = Math.hypot(dx, dy) || .01, t = D[i * CAP + j] * SCALE;
      const f = (d - t) / d * 0.06; P[2 * i] += dx * f; P[2 * i + 1] += dy * f; P[2 * j] -= dx * f; P[2 * j + 1] -= dy * f;
    }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const dx = P[2 * j] - P[2 * i], dy = P[2 * j + 1] - P[2 * i + 1];
      if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
      const d = Math.hypot(dx, dy) || .01; if (d < R) { const f = (R - d) / d * 0.25; P[2 * i] -= dx * f; P[2 * i + 1] -= dy * f; P[2 * j] += dx * f; P[2 * j + 1] += dy * f; }
    }
    if (active) { const k = 0.022 * (0.4 + 0.6 * cool);
      for (let i = 0; i < N; i++) { if (poles.e || poles.w) P[2 * i] += (ax[i] * A - P[2 * i]) * k; if (poles.n || poles.s) P[2 * i + 1] += (ay[i] * A - P[2 * i + 1]) * k; } }
    let mx = 0, my = 0; for (let i = 0; i < N; i++) { mx += P[2 * i]; my += P[2 * i + 1]; } mx /= N; my /= N;
    for (let i = 0; i < N; i++) { P[2 * i] -= mx; P[2 * i + 1] -= my; }
  }
}

/* ---------- Gewichte (Magnet) und Filter ---------- */
let matchInfo = new Map();
function applyConds() {
  const weights = S.conds.filter(c => c.kind !== 'filter'), filters = S.conds.filter(c => c.kind === 'filter');
  const ci = idx.get(S.center.id), cx = base[2 * ci], cy = base[2 * ci + 1];
  matchInfo = new Map();
  for (let i = 0; i < ITEMS.length; i++) {
    const f = ITEMS[i]; let pull = 0, ok = true, tokens = 0;
    if (f !== S.center) {
      if (filters.length && !filters.every(c => kb.condMet(c, f))) ok = false;
      const met = weights.map(c => kb.condMet(c, f)); tokens = met.filter(Boolean).length;
      if (weights.length) {
        if (S.model === 'token') pull = tokens === weights.length ? .7 : tokens === weights.length - 1 && weights.length > 1 ? .35 : 0;
        else pull = .62 * tokens / weights.length;
      }
      matchInfo.set(f.id, { ok, met, tokens });
    }
    target[2 * i] = base[2 * i] + (cx - base[2 * i]) * pull;
    target[2 * i + 1] = base[2 * i + 1] + (cy - base[2 * i + 1]) * pull;
  }
}

/* ---------- Kamera und Zeichnen ---------- */
const els = new Array(N);
let districtEls = null, regionEls = [];
let labelled = new Set();
function stageSize() { const r = $('stage').getBoundingClientRect(); return { W: r.width, H: r.height }; }
function toScreen(x, y) { const { W, H } = stageSize(); return { x: (x - cam.x) * cam.z + W / 2, y: (y - cam.y) * cam.z + H / 2 + (mobile() ? 20 : 10) }; }
function makeNode(i) {
  const el = document.createElement('button'); el.className = 'node sat'; el.dataset.i = i;
  el.innerHTML = '<span class="disc"></span><span class="badge"></span><span class="lbl"></span>';
  nodeLabel(i, el);
  el.addEventListener('click', () => onNode(i));
  el.addEventListener('dblclick', () => setCenter(ITEMS[i], 'map'));
  el.addEventListener('mouseenter', () => showVisage(i, el));
  el.addEventListener('mouseleave', hideVisage);
  el.addEventListener('focus', () => showVisage(i, el));
  el.addEventListener('blur', hideVisage);
  $('layer').appendChild(el); els[i] = el;
}
function nodeLabel(i, el) { el = el || els[i]; const f = ITEMS[i]; el.querySelector('.lbl').textContent = f.title || 'Ohne Titel'; el.querySelector('.badge').textContent = f.kind === 'ghost' ? 'Ghost' : f.kind === 'mutant' ? 'Mutant' : ''; el.setAttribute('aria-label', (f.kind ? (f.kind === 'ghost' ? 'Ghost: ' : 'Mutant: ') : '') + (f.title || 'Ohne Titel')); }

/* Regionen: Landmarken nach einer Eigenschaft (z. B. erstes Genre) */
const RCONF = DOC.regions || null;
const REGIONS = (() => {
  if (!RCONF || !propOf(RCONF.key)) return [];
  const p = propOf(RCONF.key), c = new Map();
  for (const f of DOC.items) { const vs = valuesOf(f, p); const use = RCONF.first ? vs.slice(0, 1) : vs; for (const v of use) c.set(v, (c.get(v) || 0) + 1); }
  return [...c.entries()].filter(([, n]) => n >= (RCONF.min_members || 6)).sort((a, b) => b[1] - a[1]).slice(0, RCONF.max || 9).map(([v]) => [valueLabel(p, v), v]);
})();
function buildNodes() {
  const layer = $('layer');
  districtEls = [document.createElement('div'), document.createElement('div')];
  districtEls[0].className = 'kb-district'; districtEls[1].className = 'kb-district inner';
  layer.append(districtEls[0], districtEls[1]);
  for (let i = 0; i < ITEMS.length; i++) makeNode(i);
  const rl = $('regions');
  regionEls = REGIONS.map(([name]) => { const d = document.createElement('div'); d.className = 'region'; const l = document.createElement('div'); l.className = 'region-lbl'; l.textContent = name; rl.append(d, l); return [d, l]; });
}
function regionMembers(r) {
  const p = propOf(RCONF.key), v = r[1];
  const out = []; for (let i = 0; i < N; i++) { const vs = valuesOf(ITEMS[i], p); if ((RCONF.first ? vs.slice(0, 1) : vs).some(x => x === v)) out.push(i); } return out;
}
let regionCache = null;
function computeRegions() {
  regionCache = REGIONS.map(r => { const m = regionMembers(r); if (m.length < Math.min(8, RCONF.min_members || 8)) return null;
    let x = 0, y = 0; m.forEach(i => { x += target[2 * i]; y += target[2 * i + 1]; }); x /= m.length; y /= m.length;
    const ds = m.map(i => Math.hypot(target[2 * i] - x, target[2 * i + 1] - y)).sort((a, b) => a - b);
    return { x, y, r: ds[Math.floor(ds.length * .6)] + 40 };
  });
}

function draw() {
  const { W, H } = stageSize(); const m = mobile();
  const ci = idx.get(S.center.id);
  const sim = i => 1 - D[ci * CAP + i];
  const placed = []; regionCache && regionCache.forEach((r, k) => { const [d, l] = regionEls[k]; if (!r) { d.hidden = l.hidden = true; return; } d.hidden = l.hidden = false;
    const s = toScreen(r.x, r.y), rr = r.r * cam.z;
    d.style.width = d.style.height = (2 * rr) + 'px'; d.style.transform = `translate(${s.x - rr}px,${s.y - rr}px)`;
    const ly = s.y - rr * 0.5; if (placed.some(q => Math.abs(q[0] - s.x) < 170 && Math.abs(q[1] - ly) < 40)) { l.hidden = true; return; } placed.push([s.x, ly]);
    l.style.transform = `translate(${s.x}px,${ly}px) translate(-50%,-50%)`; l.style.opacity = cam.z < 1.3 ? .8 : .3; });
  const cands = [];
  for (let i = 0; i < ITEMS.length; i++) { if (i === ci || ITEMS[i].deleted) continue; const info = matchInfo.get(ITEMS[i].id); if (info && !info.ok) continue;
    const s = toScreen(shown[2 * i], shown[2 * i + 1]); if (s.x < -40 || s.x > W + 40 || s.y < -40 || s.y > H + 40) continue;
    const dc = Math.hypot(s.x - W / 2, s.y - H / 2) / Math.max(W, H);
    cands.push({ i, s, p: sim(i) * 1.2 - dc * 1.4 + (labelled.has(i) ? .25 : 0) + (ITEMS[i].kind ? .6 : 0) }); }
  cands.sort((a, b) => b.p - a.p);
  const maxL = Math.round((m ? Math.min(S.labels, 14) : S.labels) * Math.min(1.6, Math.max(.5, cam.z)));
  const boxes = []; const cS = toScreen(shown[2 * ci], shown[2 * ci + 1]);
  boxes.push({ x0: cS.x - (m ? 100 : 130), x1: cS.x + (m ? 100 : 130), y0: cS.y - 60, y1: cS.y + (m ? 110 : 150) });
  const next = new Set(); const lw = m ? 120 : 150;
  for (const c of cands) { if (next.size >= maxL) break;
    const b = { x0: c.s.x - lw / 2, x1: c.s.x + lw / 2, y0: c.s.y - 26, y1: c.s.y + 52 };
    if (boxes.some(o => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)) continue;
    boxes.push(b); next.add(c.i); }
  labelled = next;
  const zs = Math.max(.7, Math.min(1.35, cam.z));
  for (let i = 0; i < ITEMS.length; i++) {
    const el = els[i], s = toScreen(shown[2 * i], shown[2 * i + 1]);
    if (ITEMS[i].deleted) { el.className = 'node off'; continue; }
    const isC = i === ci, info = matchInfo.get(ITEMS[i].id);
    if (!isC && (s.x < -120 || s.x > W + 120 || s.y < -120 || s.y > H + 120)) { if (!el.classList.contains('off')) el.className = 'node off'; continue; }
    let cls, d, w;
    if (isC) { cls = 'center'; d = (m ? 84 : 120) * zs; w = m ? 200 : 260; }
    else if (labelled.has(i)) { cls = ''; d = (m ? 40 : 50) * zs; w = lw; }
    else { cls = 'sat'; d = (m ? 14 : 18) * zs; w = d; }
    if (ITEMS[i].kind) cls += ' ' + ITEMS[i].kind;
    if (info && !info.ok) cls += ' dim';
    if (S.sel === ITEMS[i] && !isC) cls += ' sel';
    const nc = 'node ' + cls; if (el.className !== nc) el.className = nc;
    el.style.setProperty('--d', d + 'px');
    el.style.transform = `translate(${(s.x - w / 2).toFixed(1)}px,${(s.y - d / 2).toFixed(1)}px)`;
    el.tabIndex = cls.includes('dim') ? -1 : 0;
  }
  const near = []; for (let i = 0; i < ITEMS.length; i++) { if (i === ci || ITEMS[i].deleted) continue; const info = matchInfo.get(ITEMS[i].id); if (info && !info.ok) continue; near.push([Math.hypot(shown[2 * i] - shown[2 * ci], shown[2 * i + 1] - shown[2 * ci + 1]), i]); }
  near.sort((a, b) => a[0] - b[0]);
  const disc = (k, pad, pull) => { const pts = near.slice(0, k).map(([, i]) => [shown[2 * i], shown[2 * i + 1]]); let x = shown[2 * ci], y = shown[2 * ci + 1];
    if (pts.length) { const ax = pts.reduce((s, p) => s + p[0], 0) / pts.length, ay = pts.reduce((s, p) => s + p[1], 0) / pts.length; x += (ax - x) * pull; y += (ay - y) * pull; }
    const r = (pts.length ? Math.max(...pts.map(p => Math.hypot(p[0] - x, p[1] - y))) : 80) + pad; return { x, y, r }; };
  [[districtEls[0], disc(8, 70, .35)], [districtEls[1], disc(3, 45, .25)]].forEach(([e, dd]) => { const s = toScreen(dd.x, dd.y), r = dd.r * cam.z; e.style.left = s.x + 'px'; e.style.top = s.y + 'px'; e.style.width = e.style.height = (2 * r) + 'px'; });
  const zf = (Math.log(cam.z) - Math.log(.3)) / (Math.log(2.5) - Math.log(.3));
  $('zfill').style.height = (zf * 100) + '%'; $('zknob').style.top = (100 - zf * 100) + '%';
}
let raf = 0; function requestDraw() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
let anim = null;
function animate(dur, camTo) {
  const from = Float32Array.from(shown), c0 = { ...cam }, t0 = performance.now();
  if (anim) cancelAnimationFrame(anim);
  const reduce = window.matchMedia('(prefers-reduced-motion:reduce)').matches;
  const step = now => { const t = reduce ? 1 : Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - t, 3);
    for (let k = 0; k < 2 * ITEMS.length; k++) shown[k] = from[k] + (target[k] - from[k]) * e;
    if (camTo) { cam.x = c0.x + (camTo.x - c0.x) * e; cam.y = c0.y + (camTo.y - c0.y) * e; cam.z = c0.z + ((camTo.z ?? c0.z) - c0.z) * e; }
    draw(); anim = t < 1 ? requestAnimationFrame(step) : null; };
  anim = requestAnimationFrame(step);
}
function centerCam() { const ci = idx.get(S.center.id); return { x: target[2 * ci], y: target[2 * ci + 1] }; }

/* ---------- Ziehen, Zoomen, Reisen ---------- */
const pts = new Map(); let dragMoved = false, pinch0 = null, last = null, camStart = null, zt = 0;
const stage = $('stage');
stage.addEventListener('pointerdown', e => { if (!pts.size) camStart = { ...cam }; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); dragMoved = false; last = { x: e.clientX, y: e.clientY };
  if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.z }; } });
stage.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); zoomAt(pinch0.z * d / pinch0.d, (a.x + b.x) / 2, (a.y + b.y) / 2); dragMoved = true; return; }
  const dx = e.clientX - last.x, dy = e.clientY - last.y;
  if (!dragMoved && Math.hypot(dx, dy) < 4 && !stage.classList.contains('dragging')) return;
  if (!dragMoved) { dragMoved = true; stage.classList.add('dragging'); hideVisage(); try { stage.setPointerCapture(e.pointerId); } catch (_) {} }
  cam.x -= dx / cam.z; cam.y -= dy / cam.z; last = { x: e.clientX, y: e.clientY }; dismissHint(); requestDraw(); });
const endPtr = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null; if (!pts.size) { if (dragMoved && camStart) LOG.add('pan', { dx: Math.round(cam.x - camStart.x), dy: Math.round(cam.y - camStart.y), z: +cam.z.toFixed(2), dist: Math.round(Math.hypot(cam.x - centerCam().x, cam.y - centerCam().y)) }); stage.classList.remove('dragging'); setTimeout(() => dragMoved = false, 0); } if (pts.size === 1) { last = [...pts.values()][0]; } };
stage.addEventListener('pointerup', endPtr); stage.addEventListener('pointercancel', endPtr);
stage.addEventListener('click', e => { if (dragMoved) { e.stopPropagation(); e.preventDefault(); } }, true);
function zoomAt(z, sx, sy) { clearTimeout(zt); zt = setTimeout(() => LOG.add('zoom', { z: +cam.z.toFixed(2) }), 700); const r = stage.getBoundingClientRect(); z = Math.max(.3, Math.min(2.5, z));
  const wx = (sx - r.left - r.width / 2) / cam.z + cam.x, wy = (sy - r.top - r.height / 2 - (mobile() ? 20 : 10)) / cam.z + cam.y;
  cam.z = z; cam.x = wx - (sx - r.left - r.width / 2) / z; cam.y = wy - (sy - r.top - r.height / 2 - (mobile() ? 20 : 10)) / z; requestDraw(); }
stage.addEventListener('wheel', e => { e.preventDefault(); zoomAt(cam.z * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); dismissHint(); }, { passive: false });
const zoomCenter = f => { const r = stage.getBoundingClientRect(); zoomAt(cam.z * f, r.left + r.width / 2, r.top + r.height / 2); };
$('zin').onclick = () => zoomCenter(1.25); $('zout').onclick = () => zoomCenter(.8);
$('ztrack').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); const f = 1 - (e.clientY - r.top) / r.height; const z = Math.exp(Math.log(.3) + f * (Math.log(2.5) - Math.log(.3))); const s = stage.getBoundingClientRect(); zoomAt(z, s.left + s.width / 2, s.top + s.height / 2); };
function travel(dir, via = 'button') { LOG.add('travel', { dir, via, pole: S.poles[dir] || null }); const { W, H } = stageSize(); const v = DIRS[dir]; animate(650, { x: cam.x + v.x * W * .6 / cam.z, y: cam.y + v.y * H * .6 / cam.z, z: cam.z }); dismissHint(); }
['n', 'e', 's', 'w'].forEach(d => $('pole-' + d).onclick = () => travel(d));
document.addEventListener('keydown', e => { if (e.target.closest('input,select,textarea')) return; const k = { ArrowUp: 'n', ArrowRight: 'e', ArrowDown: 's', ArrowLeft: 'w' }[e.key]; if (k && !e.target.closest('.kb-panel')) { e.preventDefault(); travel(k, 'key'); } });
let hintGone = false; function dismissHint() { if (hintGone) return; hintGone = true; $('hint').classList.add('gone'); }
setTimeout(dismissHint, 9000);

function renderPoles() { for (const d of ['n', 'e', 's', 'w']) { const p = S.poles[d], b = $('pole-' + d); b.hidden = !p; if (p) { const a = DIRS[d].arrow, l = esc(shortLabel(poleLabel(p))); b.innerHTML = d === 'e' ? `<b>${l}</b> ${a}` : `${a} <b>${l}</b>`; b.setAttribute('aria-label', `Nach ${DIRS[d].name} reisen: mehr ${poleLabel(p)}`); b.title = `Nach ${DIRS[d].name} reisen: mehr ${poleLabel(p)}`; } } }
function openCompass(on) {
  const c = $('compassPop'); if (on === undefined) on = c.hidden; if (!on) { c.hidden = true; return; }
  const opt = o => { const [k] = poleParts(o); return `${esc(propOf(k).label)}: ${esc(poleLabel(o))}`; };
  const sel = d => `<label>${DIRS[d].name}<select id="cp-${d}"><option value="">– frei –</option>${POLE_OPTIONS.map(o => `<option value="${esc(o)}"${S.poles[d] === o ? ' selected' : ''}>${opt(o)}</option>`).join('')}</select></label>`;
  c.innerHTML = `<h4>Himmelsrichtungen</h4><p>Lege fest, wohin die Karte zieht. Nach Norden reisen heißt dann: mehr von dem, was dort steht.</p>
    <div class="rose"><span></span>${sel('n')}<span></span>${sel('w')}<span class="mid"><i class="kb-i lg kb-i-compass"></i></span>${sel('e')}<span></span>${sel('s')}<span></span></div>
    <div class="row"><button class="later" id="cp-none">Alle frei</button><button class="go" id="cp-go">Karte neu ausrichten</button></div>`;
  c.hidden = false;
  $('cp-go').onclick = () => { for (const d of ['n', 'e', 's', 'w']) S.poles[d] = $('cp-' + d).value || null; store.set('poles', S.poles); LOG.add('poles_set', { poles: { ...S.poles } }); c.hidden = true; relayout(); };
  $('cp-none').onclick = () => { for (const d of ['n', 'e', 's', 'w']) $('cp-' + d).value = ''; };
}
document.addEventListener('click', e => { const c = $('compassPop'); if (!c.hidden && !e.target.closest('#compassPop') && !e.target.closest('#compassBtn')) c.hidden = true; });
function relayout() { measureBase(); relax(170, true); placeCustoms(); applyConds(); computeRegions(); renderPoles(); animate(900, { ...centerCam(), z: cam.z }); }
let base0 = null; function measureBase() { base.set(base0); }
function remeasure() { kb = makeKubun(); measure(); relax(260, false); base0 = Float32Array.from(base.slice(0, 2 * CAP)); relax(170, true); for (let i = N; i < ITEMS.length; i++) computeRow(i); placeCustoms(); applyConds(); computeRegions(); animate(900, { ...centerCam(), z: cam.z }); renderPanel(); }

/* ---------- Auswahl, Visage ---------- */
function onNode(i) { const f = ITEMS[i]; if (f !== S.center && S.sel !== f) { const ci = idx.get(S.center.id); LOG.add('select', { item: ref(f), center: ref(S.center), sim: +(1 - D[ci * CAP + i]).toFixed(3) }); } if (f === S.center) S.sel = null; else S.sel = (S.sel === f && !mobile()) ? null : f; S.open = null; hideVisage(); if (mobile()) openDrawer(true); requestDraw(); renderPanel(); }
function showVisage(i, el) {
  if (!window.matchMedia('(hover:hover) and (pointer:fine)').matches || stage.classList.contains('dragging')) return;
  const f = ITEMS[i]; if (f === S.center) return; const ci = idx.get(S.center.id);
  const rows = (DOC.subtitle || []).slice(0, 3).map(k => { const p = propOf(k); if (!p) return ''; const v = valuesOf(f, p); return `<dt>${esc(p.label)}</dt><dd>${esc(v.slice(0, 3).map(x => valueLabel(p, x)).join(', ') || '–')}</dd>`; }).join('');
  const v = $('visage');
  v.innerHTML = `<div class="kb-visage"><div class="img"></div><div><h3>${esc(f.title)}</h3><p>${esc(ITEM)}</p><dl>${rows}<dt>Ähnlich</dt><dd>${Math.round((1 - D[ci * CAP + i]) * 100)} %</dd></dl></div></div>`;
  const st = stage.getBoundingClientRect(), r = el.querySelector('.disc').getBoundingClientRect();
  let left = r.right - st.left + 14, top = r.top - st.top - 10; if (left + 380 > st.width - 10) left = r.left - st.left - 394;
  top = Math.max(80, Math.min(st.height - 210, top)); v.style.left = left + 'px'; v.style.top = top + 'px'; v.classList.add('on');
}
function hideVisage() { $('visage').classList.remove('on'); }

/* ---------- Gewichtungsleiste ---------- */
function condLabel(c) { const p = propOf(c.key); if (p.type === 'int' || p.type === 'float') return `${p.label} ${c.op} ${c.value}${p.unit ? ' ' + p.unit : ''}`; const l = valueLabel(p, c.value); if (c.kind === 'filter') return `${c.op === '≠' ? '≠ ' : ''}${l}`; return l; }
function renderWeights() {
  const w = $('weights');
  let h = `<button class="kb-iconbtn" id="compassBtn" title="Himmelsrichtungen festlegen" aria-label="Himmelsrichtungen festlegen"><i class="kb-i kb-i-compass"></i></button>`;
  if (!S.conds.length) h += `<span class="empty">No <u>weights</u> set yet.</span>`;
  else { h += S.conds.map((c, i) => `<span class="kb-chip${c.kind === 'filter' ? ' filter' : ''}"><i class="kb-i sm ${c.kind === 'filter' ? 'kb-i-filter' : 'kb-i-magnet'}"></i>${esc(condLabel(c))}<button data-rm="${i}" aria-label="${esc(condLabel(c))} entfernen"><i class="kb-i sm kb-i-cancel"></i></button></span>`).join('');
    if (S.conds.length > 1) h += `<button class="btn-text clear" id="clearAll">Alle löschen</button>`; }
  w.innerHTML = h;
  $('compassBtn').onclick = e => { e.stopPropagation(); openCompass(); };
  w.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const c = S.conds[+b.dataset.rm]; LOG.add('cond_remove', { key: c.key, value: c.value, kind: c.kind }); S.conds.splice(+b.dataset.rm, 1); condsChanged(); });
  if ($('clearAll')) $('clearAll').onclick = () => { LOG.add('conds_clear', { conds: S.conds.map(condRef) }); S.conds = []; condsChanged(); };
}
function condsChanged() { applyConds(); computeRegions(); renderWeights(); S.keepScroll = true; renderPanel(); animate(700, { ...centerCam(), z: cam.z }); }

/* ---------- Seitenleiste ---------- */
function valState(key, value) { const c = S.conds.find(c => c.key === key && String(c.value) === String(value)); return c ? c.kind : ''; }
function opsFor(p) { if (p.type === 'int' || p.type === 'float') return [['<', 'f', 'filtern: kleiner'], ['>', 'f', 'filtern: größer'], ['=', 'w', 'gewichten: genau'], ['≠', 'f', 'filtern: ungleich'], ['≈', 'w', 'gewichten: ähnlich']];
  if (p.type === 'enum' || p.type === 'bool') return [['=', 'w', 'gewichten: gleich'], ['≠', 'f', 'filtern: ausschließen']];
  if (p.type === 'string' || p.type === 'text' || p.type === 'range') return []; return [['✓', 'w', 'gewichten: heranziehen'], ['✕', 'f', 'filtern: ausschließen']]; }
function kosmosCount(metaVal) {
  const p = metaVal.split(':')[0], m = META[p]; const o = m && m.byId.get(metaVal); if (!o) return '';
  const parts = Object.entries(o.refs || {}).filter(([, l]) => l.length).map(([k, l]) => `${l.length} ${esc(kubunLabel(k))}`);
  return parts.join(' · ');
}
function jumpButtons(p, val) {
  if (p.meta) { const o = META[p.meta] && META[p.meta].byId.get(val); if (!o) return '';
    return `<button class="jump" data-jump="meta:${esc(p.meta)}" data-c="${esc(val)}" title="${esc(o.label)} im Meta-Kubun ${esc(META[p.meta].label)} öffnen"><i class="kb-i sm kb-i-cluster"></i>${esc(META[p.meta].label)}: ${esc(o.label)}<span>${kosmosCount(val)}</span></button>`; }
  if (p.type === 'kubunlink') { const [k, id] = String(val).split('/');
    return `<button class="jump" data-jump="${esc(k)}" data-c="${esc(id)}" title="In ${esc(kubunLabel(k))} öffnen"><i class="kb-i sm kb-i-target"></i>${esc(valueLabel(p, val))}<span>${esc(kubunLabel(k))}</span></button>`; }
  return '';
}
function valuesHtml(f, p) {
  const v = valuesOf(f, p);
  if (!v.length) return `<span class="pillhint${p.empty === 'dim' ? ' dimmed' : ''}">–</span>`;
  if (p.type === 'text') return `<p class="ptext">${esc(v[0])}</p>`;
  return v.map(val => {
    const id = p.key + '::' + (Array.isArray(val) ? val.join('-') : val), st = valState(p.key, val), open = S.open === id; const label = valueLabel(p, val);
    const ops = opsFor(p), jb = jumpButtons(p, val), canOpen = ops.length || jb;
    let h = `<button class="kb-val${st === 'weight' ? ' on' : ''}${st === 'filter' ? ' out' : ''}${p.meta || p.type === 'kubunlink' ? ' linked' : ''}" ${canOpen ? `data-open="${esc(id)}" aria-expanded="${open}"` : 'disabled'}><span class="radio"></span>${esc(label)}</button>`;
    if (open) {
      h += `<div class="pillrow">`;
      if (ops.length) h += `<div class="kb-oppill" role="group" aria-label="Bedingung für ${esc(label)}">` + ops.map(([o, k, t]) => `<button class="${k}" title="${t}" aria-label="${t}" data-op="${esc(o)}" data-k="${p.key}" data-v="${esc(typeof val === 'boolean' ? String(val) : val)}">${o}</button>`).join('') +
        (st ? `<button title="entfernen" aria-label="Bedingung entfernen" data-unset="${esc(id)}"><i class="kb-i sm kb-i-cancel"></i></button>` : '') +
        `</div><span class="pillhint">${p.type === 'int' || p.type === 'float' ? '≈ = gewichten · &lt; &gt; ≠ filtern' : p.type === 'enum' || p.type === 'bool' ? '= gewichten · ≠ filtern' : '✓ gewichten · ✕ ausschließen'}</span>`;
      if (jb) h += jb;
      h += `</div>`;
    }
    return h;
  }).join('');
}
function backrefsHtml(f) {
  const o = f._meta; if (!o) return '';
  const entries = Object.entries(o.refs || {}).filter(([, l]) => l.length);
  // auch Rückverweise der Unterbegriffe zusammenfassen
  const m = META[DOC.id.slice(5)]; const sub = {};
  const walk = id => { const x = m.byId.get(id); if (!x) return; for (const c of x.children || []) { const co = m.byId.get(c); if (!co) continue; for (const [k, l] of Object.entries(co.refs || {})) (sub[k] = sub[k] || new Set()), l.forEach(i => sub[k].add(i)); walk(c); } };
  walk(o.id);
  let h = sectionHead('refs', `Rückverweise (${o.countTotal})`);
  if (S.collapsed.refs) return h;
  h += `<div class="refs">`;
  const all = new Set([...entries.map(([k]) => k), ...Object.keys(sub)]);
  if (!all.size) h += `<p class="pillhint">Keine direkten Rückverweise.</p>`;
  for (const k of all) {
    const direct = (o.refs[k] || []), extra = [...(sub[k] || [])].filter(i => !direct.includes(i));
    const ids = [...direct, ...extra], titles = m.titles[k] || {};
    h += `<div class="refk"><b>${esc(kubunLabel(k))}</b><em>${ids.length}</em></div><div class="refl">` +
      ids.slice(0, 14).map(i => `<button class="kb-val linked" data-jump="${esc(k)}" data-c="${esc(i)}"><span class="radio"></span>${esc(titles[i] || i)}</button>`).join('') +
      (ids.length > 14 ? `<button class="kb-val more" data-jump="${esc(k)}" data-c="${esc(ids[0])}">+ ${ids.length - 14} weitere</button>` : '') + `</div>`;
  }
  return h + `</div>`;
}
function sectionHead(id, label) { return `<button class="kb-section" data-sec="${id}" aria-expanded="${!S.collapsed[id]}">${esc(label)}<i class="kb-i sm kb-i-chevron"></i></button>`; }
function renderPanel() {
  if (S.edit) return renderEditor();
  const f = S.sel || S.center, isC = !S.sel;
  const fav = S.favs.includes(f.id), w = S.conds.filter(c => c.kind !== 'filter').length;
  let h = `<div class="rail"><button class="kb-modebtn${w ? ' weight' : ''}" style="--y:${mobile() ? 110 : 170}px" id="modeBtn" aria-label="${w ? 'Gewichte aktiv' : 'Ansehen'}" title="${w ? 'Gewichte aktiv' : 'Ansehen'}"><i class="kb-i ${w ? 'kb-i-magnet' : 'kb-i-eye'}"></i></button></div><div class="body">`;
  h += `<div class="hero${f.kind ? ' ' + f.kind : ''}${DOC.meta ? ' metahero' : ''}"><div class="herotools">
    <button class="kb-iconbtn small" id="favBtn" aria-pressed="${fav}" aria-label="${fav ? 'Aus Favoriten entfernen' : 'Merken'}" title="${fav ? 'Gemerkt' : 'Merken'}" style="color:var(--pink)"><i class="kb-i sm kb-i-heart" style="${fav ? '' : 'opacity:.45'}"></i></button>
    ${isC ? '' : `<button class="kb-iconbtn small" id="centerBtn" aria-label="Zur Mitte machen" title="Set entry as centre"><i class="kb-i sm kb-i-target"></i></button>`}
    <button class="kb-iconbtn small" id="setBtn" aria-label="Einstellungen" title="Einstellungen"><i class="kb-i sm kb-i-gear"></i></button>
    <button class="kb-iconbtn small closebtn" id="closeBtn" aria-label="Seitenleiste schließen"><i class="kb-i sm kb-i-close"></i></button></div>${DOC.meta ? `<span class="herotag">${esc(DOC.label)}</span>` : ''}</div>`;
  const baseF = f.base != null ? byId.get(f.base) : null;
  const subBits = [isC ? 'Zentrum' : '', f.kind === 'ghost' ? 'Ghost' : '', f.kind === 'mutant' && baseF ? `Mutant von ${esc(baseF.title)}` : '', ...subtitleOf(f).map(esc)].filter(Boolean);
  h += `<h2>${esc(f.title || 'Ohne Titel')}</h2><div class="sub" style="font-weight:400;color:var(--ink-muted)">${subBits.join(' · ')}</div>`;
  h += `<div class="acts">${f.kind ? `<button class="act" id="editBtn"><i class="kb-i sm kb-i-gear"></i>Bearbeiten</button>` : ''}${DOC.meta ? '' : `<button class="act" id="mutBtn" title="Diesen Eintrag nehmen, aber mit anderen Eigenschaften"><i class="kb-i sm kb-i-plus"></i>Mutant bauen</button>`}</div>`;
  if (fav && !f.kind && !DOC.meta) h += likesHtml(f);
  if (DOC.meta) h += backrefsHtml(f);
  if (!isC) { const x = kb.distance(S.center, f), info = matchInfo.get(f.id);
    h += sectionHead('why', `Ähnlichkeit zu ${S.center.title}`);
    if (!S.collapsed.why) { h += `<div class="why">` + kb.comparable.map(q => { const d = x.parts[q.key]; if (d === null) return ''; return `<div class="bar"><span>${esc(q.label)}</span><span class="track"><i style="width:${Math.round((1 - d) * 100)}%"></i></span><em>${Math.round((1 - d) * 100)} %</em></div>`; }).join('') +
      `<div class="bar"><span><b style="color:var(--ink)">Gesamt</b></span><span class="track"><i style="width:${Math.round((1 - x.norm) * 100)}%"></i></span><em>${Math.round((1 - x.norm) * 100)} %</em></div></div>`;
      const ws = S.conds.filter(c => c.kind !== 'filter'); if (ws.length && info) h += `<div class="conds">` + ws.map((c, i) => `<span class="${info.met[i] ? 'ok' : 'no'}">${info.met[i] ? '✓' : '–'} ${esc(condLabel(c))}</span>`).join('') + `</div>`; } }
  for (const sec of SECTIONS) {
    const rows = sec.keys.map(k => propOf(k)).filter(q => q && !(q.empty === 'hide' && !valuesOf(f, q).length));
    if (!rows.length) continue;
    h += sectionHead(sec.id, sec.label); if (S.collapsed[sec.id]) continue;
    h += `<dl class="kb-props">` + rows.map(q => `<dt>${esc(q.label)}${q.provenance ? `<small title="Herkunft: ${esc(q.provenance)}">${esc(q.provenance)}</small>` : ''}</dt><dd>${valuesHtml(f, q)}</dd>`).join('') + `</dl>`;
  }
  h += `<div class="note"><p>Ziehen, um durch die Karte zu reisen; die Schilder am Rand führen in eine Himmelsrichtung. Wert antippen: gewichten, filtern oder über ein Meta-Objekt in andere Kubuns springen. Doppelklick macht einen Eintrag zur Mitte.</p><p>${esc(DOC.note || '')} ${N} ${esc(DOC.label)} im Kubun. Algorithmus: ${ALGO.soft ? 'weiche Überlappung an' : 'exakte Überlappung'}, ${ALGO.idf ? 'Seltenheit gewichtet' : 'ohne Seltenheit'}.</p></div></div>`;
  const panel = $('panel'); const top = panel.querySelector('.body')?.scrollTop || 0; panel.innerHTML = h;
  const body = panel.querySelector('.body'); if (S.keepScroll) body.scrollTop = top; S.keepScroll = false;
  $('favBtn').onclick = () => toggleFav(f.id);
  if ($('mutBtn')) $('mutBtn').onclick = () => startEdit('mutant', f);
  if ($('editBtn')) $('editBtn').onclick = () => startEdit(f.kind, null, f);
  panel.querySelectorAll('[data-like]').forEach(b => b.onclick = () => toggleLike(f, b.dataset.like));
  if ($('centerBtn')) $('centerBtn').onclick = () => setCenter(S.sel, 'panel');
  $('setBtn').onclick = e => { e.stopPropagation(); toggleSettings(); };
  $('closeBtn').onclick = () => openDrawer(false);
  $('modeBtn').onclick = () => { if (mobile()) openDrawer(false); };
  panel.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => { S.collapsed[b.dataset.sec] = !S.collapsed[b.dataset.sec]; S.keepScroll = true; renderPanel(); });
  panel.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { S.open = S.open === b.dataset.open ? null : b.dataset.open; S.keepScroll = true; renderPanel(); });
  panel.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => { if (b.dataset.jump === DOC.id) { const t = byId.get(b.dataset.c); if (t) setCenter(t, 'link'); return; } go(b.dataset.jump, b.dataset.c, DOC.meta ? 'backref' : 'value', b.textContent.trim().slice(0, 80)); });
  panel.querySelectorAll('[data-op]').forEach(b => b.onclick = () => { const q = propOf(b.dataset.k); let v = b.dataset.v; if (q.type === 'int' || q.type === 'float') v = +v; if (q.type === 'bool') v = v === 'true'; let op = b.dataset.op, kind = b.classList.contains('f') ? 'filter' : 'weight';
    if (op === '✓') op = '='; if (op === '✕') op = '≠'; S.conds = S.conds.filter(c => !(c.key === q.key && String(c.value) === String(v))); S.conds.push({ key: q.key, op, value: v, kind }); LOG.add(kind === 'filter' ? 'filter_add' : 'weight_add', { key: q.key, op, value: v, from: ref(f), center: ref(S.center) }); S.open = null; condsChanged(); });
  panel.querySelectorAll('[data-unset]').forEach(b => b.onclick = () => { const [k, v] = b.dataset.unset.split('::'); LOG.add('cond_remove', { key: k, value: v }); S.conds = S.conds.filter(c => !(c.key === k && String(c.value) === v)); S.open = null; condsChanged(); });
}

/* ---------- Favoriten ---------- */
function toggleFav(id) { LOG.add(S.favs.includes(id) ? 'fav_remove' : 'fav_add', { item: ref(byId.get(id)) }); S.favs = S.favs.includes(id) ? S.favs.filter(x => x !== id) : [...S.favs, id]; store.set('favs', S.favs); S.keepScroll = true; renderPanel(); renderFavs(); }
function renderFavs() { const b = $('favbar');
  const favs = S.favs.filter(id => byId.get(id));
  b.innerHTML = `<button class="heart" aria-label="Favoriten" title="${favs.length ? 'Favoriten' : 'Noch keine Favoriten. Herz in der Seitenleiste antippen.'}"><i class="kb-i kb-i-heart" style="width:28px;height:28px"></i></button>` +
    (favs.length ? `<div class="favs">` + favs.map(id => { const f = byId.get(id); return `<span class="kb-favchip" data-go="${esc(id)}" role="button" tabindex="0"><span class="thumb"></span>${esc(shortLabel(f.title))}<button class="x" data-unfav="${esc(id)}" aria-label="${esc(f.title)} entfernen"><i class="kb-i sm kb-i-cancel"></i></button></span>`; }).join('') + `</div>` : '');
  b.querySelectorAll('[data-go]').forEach(c => { c.onclick = e => { if (e.target.closest('[data-unfav]')) return; setCenter(byId.get(c.dataset.go), 'fav'); }; c.onkeydown = e => { if (e.key === 'Enter') setCenter(byId.get(c.dataset.go)); }; });
  b.querySelectorAll('[data-unfav]').forEach(x => x.onclick = () => toggleFav(x.dataset.unfav)); }

/* ---------- Einstellungen ---------- */
function toggleSettings(force) { const s = $('settings'); const show = force !== undefined ? force : s.hidden; if (!show) { s.hidden = true; return; }
  s.innerHTML = `<h4>Set color theme</h4><div class="swatches">` + THEMES.map(([id, n, g, d]) => `<button class="swatch" data-theme-id="${id}" aria-pressed="${S.theme === id}"><span style="background:${g};--dot:${d}"></span>${n}</button>`).join('') + `</div>
    <h4>Gewichtungsmodell</h4><div class="seg"><button data-model="magnet" aria-pressed="${S.model === 'magnet'}" title="Weich: je mehr Gewichte ein Eintrag erfüllt, desto näher rückt er">Magnet</button><button data-model="token" aria-pressed="${S.model === 'token'}" title="Stufen wie im Feldtest 2019">Token</button></div>
    <h4>Ähnlichkeit</h4><div class="seg"><button data-algo="soft" aria-pressed="${ALGO.soft}" title="Verwandte Meta-Objekte zählen teilweise (Krimi ist Thriller näher als Komödie)">Weiche Überlappung</button><button data-algo="idf" aria-pressed="${ALGO.idf}" title="Seltene gemeinsame Werte zählen mehr als häufige">Seltenheit</button></div>
    <h4>Beschriftungen</h4><div class="seg">${[[12, 'wenige'], [24, 'mittel'], [40, 'viele']].map(([k, l]) => `<button data-l="${k}" aria-pressed="${S.labels === k}">${l}</button>`).join('')}</div>
    <h4>Deine Spuren</h4><button class="act" id="insBtn" style="width:100%;justify-content:center">Was hast du gesucht? (${LOG.buf.length} Ereignisse)</button>`;
  s.hidden = false;
  s.querySelectorAll('[data-theme-id]').forEach(b => b.onclick = () => { S.theme = b.dataset.themeId; gstore.set('theme', S.theme); $('app').dataset.kubun = S.theme; toggleSettings(true); });
  s.querySelectorAll('[data-model]').forEach(b => b.onclick = () => { S.model = b.dataset.model; gstore.set('model', S.model); LOG.add('model', { model: S.model }); condsChanged(); toggleSettings(true); });
  s.querySelectorAll('[data-algo]').forEach(b => b.onclick = () => { const k = b.dataset.algo; ALGO[k] = !ALGO[k]; gstore.set('algo.' + k, ALGO[k]); LOG.add('algo', { ...ALGO }); toggleSettings(true); $('app').classList.add('busy'); setTimeout(() => { remeasure(); $('app').classList.remove('busy'); }, 20); });
  $('insBtn').onclick = () => { toggleSettings(false); openInsights(true); };
  s.querySelectorAll('[data-l]').forEach(b => b.onclick = () => { S.labels = +b.dataset.l; gstore.set('labels', S.labels); requestDraw(); toggleSettings(true); }); }
document.addEventListener('click', e => { if (!$('settings').hidden && !e.target.closest('#settings') && !e.target.closest('#setBtn')) toggleSettings(false); });

/* ---------- Suche ---------- */
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const SEARCH_KEYS = (DOC.search || ['title']).filter(k => k !== 'title' && propOf(k));
let hits = [], hi = 0;
function openSearch(on) { $('searchWrap').hidden = !on; if (on) { $('q').value = ''; $('q').placeholder = `${ITEM} suchen`; renderResults(); setTimeout(() => $('q').focus(), 0); } }
function renderResults() { const t = norm($('q').value.trim());
  hits = t ? ITEMS.filter(f => !f.deleted).filter(f => norm(f.title || '').includes(t) || SEARCH_KEYS.some(k => { const p = propOf(k); return valuesOf(f, p).some(v => norm(valueLabel(p, v)).includes(t)); })).slice(0, 8) : []; hi = 0;
  $('results').innerHTML = !t ? '' : hits.length ? hits.map((f, i) => `<li role="option" data-id="${esc(f.id)}" class="${i === hi ? 'hi' : ''}" aria-selected="${i === hi}"><span class="thumb"></span>${esc(f.title)}<small>${esc(subtitleOf(f)[0] || '')}</small></li>`).join('') : `<li class="none">Nichts gefunden.</li>`;
  $('results').querySelectorAll('[data-id]').forEach(li => li.onclick = () => { const f = byId.get(li.dataset.id); LOG.add('search', { q: $('q').value, chosen: ref(f) }); setCenter(f, 'search'); openSearch(false); }); }
$('q').addEventListener('input', renderResults);
$('q').addEventListener('keydown', e => { if (e.key === 'Escape') openSearch(false); if (!hits.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; $('results').querySelectorAll('li').forEach((li, i) => { li.classList.toggle('hi', i === hi); li.setAttribute('aria-selected', i === hi); }); }
  if (e.key === 'Enter') { LOG.add('search', { q: $('q').value, chosen: ref(hits[hi]) }); setCenter(hits[hi], 'search'); openSearch(false); } });
$('searchBtn').onclick = () => openSearch($('searchWrap').hidden);
$('searchClose').onclick = () => openSearch(false);

/* ---------- Navigation ---------- */
function setCenter(f, via = 'panel') { if (!f) return; if (f !== S.center) { LOG.add('center', { item: ref(f), via, prev: ref(S.center), conds: S.conds.map(condRef) }); S.history.push(S.center); S.center = f; history.replaceState(null, '', `?k=${encodeURIComponent(DOC.id)}&c=${encodeURIComponent(f.id)}`); } S.sel = null; S.open = null; hideVisage(); applyConds(); renderWeights(); renderPanel(); $('backBtn').disabled = !S.history.length; animate(800, { ...centerCam(), z: Math.max(cam.z, .9) }); if (mobile()) openDrawer(false); }
$('backBtn').onclick = () => { if (!S.history.length) return; S.center = S.history.pop(); LOG.add('center', { item: ref(S.center), via: 'back' }); S.sel = null; applyConds(); renderPanel(); $('backBtn').disabled = !S.history.length; animate(800, { ...centerCam(), z: cam.z }); };
$('homeBtn').onclick = () => animate(700, { ...centerCam(), z: 1 });
function openDrawer(on) { S.drawer = on; $('panelWrap').classList.toggle('open', on); $('scrim').classList.toggle('on', on); }
$('scrim').onclick = () => openDrawer(false);
let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { requestDraw(); renderPanel(); }, 120); });
$('app').dataset.kubun = S.theme;

/* ---------- Interaktionsprotokoll (lokal, nichts wird gesendet) ---------- */
const LOG = (() => {
  let pid = gstore.get('pid', null); if (!pid) { pid = 'p-' + Math.random().toString(36).slice(2, 10); gstore.set('pid', pid); }
  const sid = 's-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const buf = gstore.get('log', []); let t = 0;
  return { pid, sid, buf,
    add(type, data = {}) { buf.push({ t: Date.now(), s: sid, k: DOC.id, type, ...data }); if (buf.length > 8000) buf.splice(0, buf.length - 8000);
      clearTimeout(t); t = setTimeout(() => gstore.set('log', buf), 400); },
    clear() { buf.length = 0; gstore.set('log', buf); } };
})();
const ref = f => f ? { id: f.id, title: f.title || '', ...(f.kind ? { kind: f.kind } : {}), ...(f.base != null ? { base: f.base } : {}) } : null;
const condRef = c => ({ key: c.key, op: c.op, value: c.value, kind: c.kind });
LOG.add('session_start', { w: innerWidth, h: innerHeight, mobile: mobile(), touch: matchMedia('(pointer:coarse)').matches, theme: S.theme, lang: navigator.language, algo: { ...ALGO } });

/* ---------- Vokabular für Ghost und Mutant ---------- */
const EDIT_KEYS = SCHEMA.filter(p => p.compare && p.type !== 'kubunlink' && p.type !== 'string' && p.type !== 'range').map(p => p.key);
const VOCAB = {}, LABEL2VAL = {};
for (const k of EDIT_KEYS) { const q = propOf(k); if (q.type === 'int' || q.type === 'float') continue; const c = new Map();
  DOC.items.forEach(f => valuesOf(f, q).forEach(x => c.set(x, (c.get(x) || 0) + 1)));
  if (q.type === 'bool') { VOCAB[k] = [true, false]; continue; }
  VOCAB[k] = [...c.keys()].sort((a, b) => c.get(b) - c.get(a) || String(valueLabel(q, a)).localeCompare(valueLabel(q, b), 'de'));
  LABEL2VAL[k] = new Map(VOCAB[k].map(v => [norm(valueLabel(q, v)), v])); }
(() => { const box = document.createElement('div'); box.hidden = true;
  box.innerHTML = EDIT_KEYS.filter(k => VOCAB[k] && propOf(k).type === 'links').map(k => `<datalist id="dl-${k}">${VOCAB[k].map(v => `<option value="${esc(valueLabel(propOf(k), v))}">`).join('')}</datalist>`).join('');
  document.body.appendChild(box); })();

/* ---------- Ghosts und Mutanten ---------- */
let customSeq = store.get('customSeq', 100000);
const blank = () => Object.fromEntries([['title', ''], ...SCHEMA.map(p => [p.key, p.type === 'links' || p.type === 'kubunlink' ? [] : null])]);
function computeRow(i) { const f = ITEMS[i]; for (let j = 0; j < ITEMS.length; j++) { const d = j === i ? 0 : kb.distance(f, ITEMS[j]).norm; D[i * CAP + j] = d; D[j * CAP + i] = d; } }
function placeCustom(i) {
  const row = []; for (let j = 0; j < N; j++) row.push([D[i * CAP + j], j]); row.sort((a, b) => a[0] - b[0]);
  let x = 0, y = 0, w = 0; for (const [d, j] of row.slice(0, 6)) { const k = 1 / (d + .03); x += base[2 * j] * k; y += base[2 * j + 1] * k; w += k; }
  const jit = (+String(ITEMS[i].id).replace(/\D/g, '') % 7) * 9;
  base[2 * i] = x / w + jit; base[2 * i + 1] = y / w - jit * .6;
}
function placeCustoms() { for (let i = N; i < ITEMS.length; i++) if (!ITEMS[i].deleted) placeCustom(i); }
function saveCustoms() { store.set('customs', ITEMS.slice(N).filter(f => !f.deleted)); store.set('customSeq', customSeq); }
function addCustom(entry) {
  if (ITEMS.length >= CAP) { alertNote('Platz für eigene Einträge ist voll. Lösche einen Ghost oder Mutanten.'); return null; }
  ITEMS.push(entry); const i = ITEMS.length - 1; byId.set(entry.id, entry); idx.set(entry.id, i);
  computeRow(i); placeCustom(i); target[2 * i] = shown[2 * i] = base[2 * i]; target[2 * i + 1] = shown[2 * i + 1] = base[2 * i + 1];
  if (els[0]) makeNode(i);
  return entry;
}
function loadCustoms() { for (const e of store.get('customs', [])) { if (ITEMS.length >= CAP) break; ITEMS.push(e); const i = ITEMS.length - 1; byId.set(e.id, e); idx.set(e.id, i); }
  for (let i = N; i < ITEMS.length; i++) computeRow(i); placeCustoms(); }
function alertNote(t) { const h = $('hint'); h.textContent = t; h.classList.remove('gone'); clearTimeout(alertNote.t); alertNote.t = setTimeout(() => h.classList.add('gone'), 4000); }
function diffOf(b, d) {
  const out = { added: [], removed: [], changed: [] };
  for (const k of EDIT_KEYS) { const q = propOf(k);
    if (q.type === 'links') { const a = new Set(b[k] || []), c = new Set(d[k] || []);
      c.forEach(v => { if (!a.has(v)) out.added.push([k, v]); }); a.forEach(v => { if (!c.has(v)) out.removed.push([k, v]); }); }
    else if (String(b[k] ?? '') !== String(d[k] ?? '')) out.changed.push([k, b[k] ?? null, d[k] ?? null]); }
  return out;
}
const filled = d => EDIT_KEYS.filter(k => { const v = d[k]; return Array.isArray(v) ? v.length : (v !== null && v !== '' && v !== undefined); });
function startEdit(kind, from, existing) {
  let draft;
  if (existing) draft = JSON.parse(JSON.stringify(existing));
  else if (kind === 'mutant') { const b = from; draft = { ...JSON.parse(JSON.stringify(b)), kind: 'mutant', base: b.kind === 'mutant' ? b.base : (b.kind ? null : b.id), title: (b.title || 'Ohne Titel') + ' (Mutant)' }; delete draft.id; delete draft.deleted; }
  else draft = { ...blank(), kind: 'ghost' };
  S.edit = { kind, draft, id: existing ? existing.id : null, open: null };
  hideVisage(); if (mobile()) openDrawer(true);
  LOG.add(kind + '_start', { from: ref(from || existing) });
  renderPanel();
}
function renderEditor() {
  const e = S.edit, d = e.draft, baseF = d.base != null ? byId.get(d.base) : null, isM = d.kind === 'mutant';
  const df = isM && baseF ? diffOf(baseF, d) : null;
  const added = new Set(df ? df.added.map(([k, v]) => k + '::' + v) : []), changed = new Set(df ? df.changed.map(([k]) => k) : []);
  let h = `<div class="rail"><button class="kb-modebtn" style="--y:${mobile() ? 110 : 170}px;background:var(--pink)" aria-label="${isM ? 'Mutant bauen' : 'Ghost bauen'}" title="${isM ? 'Mutant bauen' : 'Ghost bauen'}"><i class="kb-i kb-i-plus"></i></button></div><div class="body editor">`;
  h += `<div class="hero ${d.kind}"><div class="herotools"><button class="kb-iconbtn small closebtn" id="closeBtn" aria-label="Seitenleiste schließen"><i class="kb-i sm kb-i-close"></i></button></div></div>`;
  h += `<label class="ed-title"><span>${isM ? 'Mutant' : 'Ghost'}</span><input id="edTitle" value="${esc(d.title || '')}" placeholder="${isM ? 'Name für deinen Mutanten' : 'Wie heißt dein Ghost?'}" maxlength="80"></label>`;
  h += `<p class="ed-intro">${isM && baseF ? `<b>${esc(baseF.title)}</b>, aber anders. Nimm weg, was dich stört, und füge hinzu, was dir fehlt. Kubun holt dir dann das Ähnlichste heran.` : `Ein ${esc(ITEM)}, den es (noch) nicht gibt. Wähle nur aus, was dir wichtig ist; leere Felder zählen nicht.`}</p>`;
  for (const sec of SECTIONS) { const keys = sec.keys.filter(k => EDIT_KEYS.includes(k)); if (!keys.length) continue;
    h += `<div class="kb-section" style="cursor:default">${esc(sec.label)}</div><dl class="kb-props">`;
    for (const k of keys) { const q = propOf(k); h += `<dt>${esc(q.label)}</dt><dd>`;
      if (q.type === 'int' || q.type === 'float') h += `<input class="ed-in${changed.has(k) ? ' chg' : ''}" type="number" inputmode="numeric" data-num="${k}" value="${d[k] ?? ''}" ${typeof q.min === 'number' ? `min="${q.min}"` : ''} ${typeof q.max === 'number' ? `max="${q.max}"` : ''}>`;
      else if (q.type === 'enum' || q.type === 'bool') h += `<select class="ed-in${changed.has(k) ? ' chg' : ''}" data-enum="${k}"><option value="">– egal –</option>${VOCAB[k].map(v => `<option value="${esc(String(v))}"${String(d[k]) === String(v) && d[k] !== null ? ' selected' : ''}>${esc(valueLabel(q, v))}</option>`).join('')}</select>`;
      else { h += (d[k] || []).map(v => `<span class="kb-val on ed-chip${added.has(k + '::' + v) ? ' added' : ''}"><span class="radio"></span>${esc(valueLabel(q, v))}<button data-rmv="${k}" data-v="${esc(v)}" aria-label="${esc(valueLabel(q, v))} entfernen"><i class="kb-i xs kb-i-cancel"></i></button></span>`).join('');
        if (df) h += df.removed.filter(([kk]) => kk === k).map(([, v]) => `<button class="kb-val removed" data-restore="${k}" data-v="${esc(v)}" title="Wieder hinzufügen"><span class="radio"></span>${esc(valueLabel(q, v))}</button>`).join('');
        h += `<input class="ed-add" list="dl-${k}" data-add="${k}" placeholder="+ hinzufügen" aria-label="${esc(q.label)} hinzufügen">`; }
      h += `</dd>`; }
    h += `</dl>`; }
  const ok = filled(d).length > 0;
  h += `<div class="ed-foot">${e.id ? `<button class="act danger" id="edDel">Löschen</button>` : ''}<button class="act" id="edCancel">Abbrechen</button><button class="go" id="edGo" ${ok ? '' : 'disabled title="Wähle mindestens eine Eigenschaft"'}>In die Mitte setzen</button></div>`;
  if (df) h += `<p class="ed-diff">${df.added.length} hinzugefügt · ${df.removed.length} entfernt · ${df.changed.length} geändert</p>`;
  h += `</div>`;
  const panel = $('panel'); const top = panel.querySelector('.body')?.scrollTop || 0; panel.innerHTML = h; panel.querySelector('.body').scrollTop = S.keepScroll ? top : 0; S.keepScroll = false;
  $('closeBtn').onclick = () => openDrawer(false);
  $('edTitle').oninput = ev => { d.title = ev.target.value; };
  panel.querySelectorAll('[data-num]').forEach(i => i.onchange = () => { const v = parseFloat(i.value); d[i.dataset.num] = Number.isFinite(v) ? v : null; S.keepScroll = true; renderEditor(); });
  panel.querySelectorAll('[data-enum]').forEach(i => i.onchange = () => { const q = propOf(i.dataset.enum); d[i.dataset.enum] = i.value === '' ? null : q.type === 'bool' ? i.value === 'true' : i.value; S.keepScroll = true; renderEditor(); });
  panel.querySelectorAll('[data-rmv]').forEach(b => b.onclick = () => { const k = b.dataset.rmv; d[k] = d[k].filter(x => x !== b.dataset.v); S.keepScroll = true; renderEditor(); });
  panel.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => { const k = b.dataset.restore; d[k] = [...(d[k] || []), b.dataset.v]; S.keepScroll = true; renderEditor(); });
  panel.querySelectorAll('[data-add]').forEach(i => { const add = () => { const raw = i.value.trim(); const k = i.dataset.add; if (!raw) return; const v = (LABEL2VAL[k] && LABEL2VAL[k].get(norm(raw))) || raw; if (!(d[k] || []).includes(v)) d[k] = [...(d[k] || []), v]; S.keepScroll = true; renderEditor(); const n = $('panel').querySelector(`[data-add="${k}"]`); n && n.focus(); };
    i.onchange = add; i.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } }; });
  $('edCancel').onclick = () => { LOG.add(d.kind + '_cancel', { fields: filled(d) }); S.edit = null; renderPanel(); };
  if ($('edDel')) $('edDel').onclick = () => { const f = byId.get(e.id); f.deleted = true; LOG.add(d.kind + '_delete', { item: ref(f) }); S.favs = S.favs.filter(x => x !== f.id); store.set('favs', S.favs); saveCustoms(); S.edit = null;
    if (S.center === f) { S.center = S.history.filter(x => !x.deleted).pop() || ITEMS[0]; } S.history = S.history.filter(x => !x.deleted); S.sel = null; renderFavs(); setCenter(S.center, 'delete'); };
  $('edGo').onclick = () => { if (!filled(d).length) return;
    const facets = filled(d).flatMap(k => Array.isArray(d[k]) ? d[k].map(v => [k, v]) : [[k, d[k]]]);
    let f;
    if (e.id) { f = byId.get(e.id); Object.assign(f, d); const i = idx.get(f.id); computeRow(i); placeCustom(i); nodeLabel(i);
      LOG.add(d.kind + '_edit', { item: ref(f), facets, ...(df ? { diff: df } : {}) }); }
    else { f = addCustom({ ...d, id: 'x' + (++customSeq), created: Date.now() }); if (!f) return;
      LOG.add(d.kind + '_create', { item: ref(f), facets, ...(df ? { diff: df, base: ref(baseF) } : {}) }); }
    if (!f.title) f.title = d.kind === 'ghost' ? 'Mein Ghost' : 'Mutant';
    nodeLabel(idx.get(f.id)); saveCustoms(); S.edit = null; computeRegions(); setCenter(f, d.kind); };
}
$('ghostBtn').onclick = () => { if (DOC.meta) { alertNote('Ghosts gibt es in Inhalts-Kubuns, nicht in Meta-Kubuns.'); return; } startEdit('ghost'); };

/* ---------- Was gefällt dir daran? ---------- */
S.likes = store.get('likes', {});
function likesHtml(f) {
  const have = new Set(S.likes[f.id] || []);
  const opts = [];
  for (const p of SCHEMA) { if (!p.compare || p.type === 'string' || p.type === 'text') continue; if (p.type === 'int' || p.type === 'float') continue;
    for (const v of valuesOf(f, p).slice(0, 3)) opts.push([p, v]); if (opts.length > 16) break; }
  return `<div class="likes"><h4>Was gefällt dir daran?</h4><p>Tippe an, was diesen Eintrag für dich ausmacht. Das hilft Kubun zu verstehen, was du suchst.</p><div>` +
    opts.map(([p, v]) => { const id = p.key + '::' + v; return `<button class="kb-val like${have.has(id) ? ' on' : ''}" data-like="${esc(id)}" aria-pressed="${have.has(id)}"><span class="radio"></span>${esc(valueLabel(p, v))}</button>`; }).join('') + `</div></div>`;
}
function toggleLike(f, id) { const a = new Set(S.likes[f.id] || []); const on = !a.has(id); on ? a.add(id) : a.delete(id); S.likes[f.id] = [...a]; store.set('likes', S.likes);
  const i = id.indexOf('::'); LOG.add(on ? 'facet_like' : 'facet_unlike', { item: ref(f), key: id.slice(0, i), value: id.slice(i + 2) }); S.keepScroll = true; renderPanel(); }

/* ---------- Auswertung: Deine Spuren ---------- */
function aggregate() {
  const want = {}, avoid = {}, byKey = {}, cnt = {}; const bump = (o, k, n = 1) => o[k] = (o[k] || 0) + n;
  const events = LOG.buf.filter(e => !e.k || e.k === DOC.id);
  const label = k => propOf(k)?.label || k;
  const lv = (k, v) => { const p = propOf(k); return p ? valueLabel(p, v) : v; };
  for (const e of events) { bump(cnt, e.type);
    if (e.type === 'weight_add') { bump(want, label(e.key) + ': ' + lv(e.key, e.value)); bump(byKey, label(e.key)); }
    if (e.type === 'filter_add') { if (e.op === '≠') bump(avoid, label(e.key) + ': ' + lv(e.key, e.value)); bump(byKey, label(e.key)); }
    if (e.type === 'facet_like') { bump(want, label(e.key) + ': ' + lv(e.key, e.value), 2); bump(byKey, label(e.key), 2); }
    if (e.type === 'facet_unlike') { bump(want, label(e.key) + ': ' + lv(e.key, e.value), -2); bump(byKey, label(e.key), -2); }
    if (/_(create|edit)$/.test(e.type)) {
      if (e.diff) { e.diff.added.forEach(([k, v]) => { bump(want, label(k) + ': ' + lv(k, v), 2); bump(byKey, label(k), 2); }); e.diff.removed.forEach(([k, v]) => { bump(avoid, label(k) + ': ' + lv(k, v), 2); bump(byKey, label(k)); }); e.diff.changed.forEach(([k, , v]) => { if (v != null) bump(want, label(k) + ': ' + lv(k, v)); bump(byKey, label(k)); }); }
      else (e.facets || []).forEach(([k, v]) => { bump(want, label(k) + ': ' + lv(k, v)); bump(byKey, label(k)); }); }
  }
  const jumps = LOG.buf.filter(e => e.type === 'kubun_jump').length;
  const top = (o, n) => Object.entries(o).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n);
  return { cnt, jumps, keys: top(byKey, 8), want: top(want, 10), avoid: top(avoid, 6), sessions: new Set(LOG.buf.map(e => e.s)).size };
}
function openInsights(on) {
  const box = $('insights'); if (!on) { box.hidden = true; return; }
  const a = aggregate(), mx = Math.max(1, ...a.keys.map(([, v]) => v));
  const bars = list => list.length ? list.map(([k, v]) => `<div class="bar"><span>${esc(k)}</span><span class="track"><i style="width:${Math.round(v / mx * 100)}%"></i></span><em>${v}</em></div>`).join('') : `<p class="muted">Noch nichts. Gewichte etwas, markiere Facetten an Favoriten oder baue einen Ghost.</p>`;
  const pills = list => list.length ? list.map(([k, v]) => `<span class="pill">${esc(k)} <b>${v}</b></span>`).join('') : '<span class="muted">–</span>';
  const c = a.cnt;
  box.innerHTML = `<div class="ins-card"><div class="ins-head"><h3>Deine Spuren in ${esc(DOC.label)}</h3><button class="kb-iconbtn small" id="insClose" aria-label="Schließen"><i class="kb-i sm kb-i-close"></i></button></div>
    <p class="muted">Kubun merkt sich, wonach du suchst: was du gewichtest, welche Facetten dir an Favoriten gefallen, was du an Mutanten änderst und wohin du im Kosmos springst. Alles bleibt in diesem Browser; nichts wird gesendet.</p>
    <div class="stats"><span><b>${a.sessions}</b> Sitzungen</span><span><b>${c.center || 0}</b> Zentren</span><span><b>${(c.travel || 0) + (c.pan || 0)}</b> Reisen</span><span><b>${(c.weight_add || 0) + (c.filter_add || 0)}</b> Gewichte</span><span><b>${c.ghost_create || 0}</b> Ghosts</span><span><b>${c.mutant_create || 0}</b> Mutanten</span><span><b>${a.jumps}</b> Kosmos-Sprünge</span></div>
    <h4>Welche Facetten zählen für dich?</h4><div class="why">${bars(a.keys)}</div>
    <h4>Was du dir wünschst</h4><div class="pills">${pills(a.want)}</div>
    <h4>Was du meidest</h4><div class="pills">${pills(a.avoid)}</div>
    <div class="ed-foot"><button class="act danger" id="insClear">Spuren löschen</button><button class="act" id="insCopy">Kopieren</button><button class="go" id="insExport">Als JSON exportieren</button></div>
    <p class="muted small">Teilnehmer-ID ${esc(LOG.pid)} · ${LOG.buf.length} Ereignisse (alle Kubuns)</p></div>`;
  box.hidden = false;
  const payload = () => JSON.stringify({ schema: 'kubun.interactions/v1', exported: new Date().toISOString(), participant: LOG.pid, dataset: { name: DOC.id, items: N, kosmos: KOSMOS.generated }, customs: ITEMS.slice(N).filter(f => !f.deleted), likes: S.likes, events: LOG.buf }, null, 1);
  $('insClose').onclick = () => openInsights(false);
  $('insExport').onclick = () => { try { const u = URL.createObjectURL(new Blob([payload()], { type: 'application/json' })); const l = document.createElement('a'); l.href = u; l.download = `kubun-spuren-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); LOG.add('export', {}); } catch (err) { alertNote('Export hier nicht möglich. Nutze „Kopieren“.'); } };
  $('insCopy').onclick = async () => { try { await navigator.clipboard.writeText(payload()); $('insCopy').textContent = 'Kopiert'; } catch (err) { $('insCopy').textContent = 'Nicht erlaubt'; } };
  $('insClear').onclick = () => { if ($('insClear').dataset.sure) { LOG.clear(); S.likes = {}; store.set('likes', {}); openInsights(true); } else { $('insClear').dataset.sure = 1; $('insClear').textContent = 'Wirklich löschen?'; } };
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('insights').hidden) openInsights(false); $('kosmosPop').hidden = true; } });
$('insights').addEventListener('click', e => { if (e.target.id === 'insights') openInsights(false); });
window.addEventListener('pagehide', () => { LOG.add('session_end', {}); gstore.set('log', LOG.buf); });

// Start: erst Oberfläche, dann vermessen
document.title = `${DOC.label} · Kubun-Kosmos`;
renderCrumbs(); renderWeights(); renderPanel(); renderFavs(); renderPoles();
$('loading').textContent = `${DOC.label} wird vermessen …`;
setTimeout(() => {
  measure(); relax(260, false); base0 = Float32Array.from(base); relax(170, true);
  loadCustoms(); applyConds(); shown.set(target); computeRegions(); buildNodes();
  const c = centerCam(); cam.x = c.x; cam.y = c.y; cam.z = 1;
  $('loading').remove(); draw();
  window.__kubunReady = true;
}, 30);
})();
