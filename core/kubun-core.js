/* Kubun core – Ähnlichkeit, Gewichte und Filter
 * Nachbau nach R. Martin, Masterarbeit KIT 2019 (Kap. 3.3.3 bis 3.3.7), erweitert für den Kubun-Kosmos:
 *   - Eigenschafts-Gewichte aus dem Schema (weight 0 bis 3; 0 = wird nicht verglichen)
 *   - Datentypen int, float, range, enum (optional geordnet), bool, string, text, links, kubunlink
 *   - weiche Überlappung über Meta-Kubuns (opts.soft) und Seltenheitsgewicht IDF (opts.idf), beide abschaltbar
 * Sind soft und idf aus und alle Gewichte 1, rechnet der Kern exakt wie der Demonstrator (siehe tests/).
 * Reine Funktionen ohne DOM. Läuft im Browser (window.KubunCore) und in Node (module.exports).
 */
(function (root) {
  'use strict';

  // ---------- Ratcliff/Obershelp (Gestalt Pattern Matching) -> Ähnlichkeit 0..1 ----------
  function lcs(a, b) {
    let best = 0, ai = 0, bi = 0;
    const prev = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      let diag = 0;
      for (let j = 1; j <= b.length; j++) {
        const tmp = prev[j];
        if (a[i - 1] === b[j - 1]) {
          prev[j] = diag + 1;
          if (prev[j] > best) { best = prev[j]; ai = i - best; bi = j - best; }
        } else prev[j] = 0;
        diag = tmp;
      }
    }
    return { len: best, ai, bi };
  }
  function matches(a, b) {
    if (!a.length || !b.length) return 0;
    const m = lcs(a, b);
    if (m.len === 0) return 0;
    return m.len + matches(a.slice(0, m.ai), b.slice(0, m.bi)) + matches(a.slice(m.ai + m.len), b.slice(m.bi + m.len));
  }
  function ratcliff(a, b) {
    a = String(a).toLowerCase(); b = String(b).toLowerCase();
    if (!a.length && !b.length) return 1;
    return (2 * matches(a, b)) / (a.length + b.length);
  }

  // ---------- Listen-Überlappung ----------
  // Allgemeine Form: dir(A→B) = Σ_a w(a)·max_b s(a,b) / Σ_a w(a); Ähnlichkeit = max(dir(A→B), dir(B→A)).
  // Mit s = exakt und w = 1 ist das genau der Überlappungskoeffizient |A∩B| / min(|A|,|B|) aus der MA.
  // direction 'mean' nimmt stattdessen den Mittelwert beider Richtungen (strenger bei ungleich langen Listen).
  function listSimilarity(a, b, sim, w, direction) {
    if (!a.length || !b.length) return 0;
    const dir = (x, y) => {
      let num = 0, den = 0;
      for (const u of x) {
        const wu = w ? w(u) : 1; let best = 0;
        for (const v of y) {
          const s = u === v ? 1 : (sim ? (sim(u, v) || 0) : 0);
          if (s > best) { best = s; if (best === 1) break; }
        }
        num += wu * best; den += wu;
      }
      return den ? num / den : 0;
    };
    const ab = dir(a, b), ba = dir(b, a);
    return direction === 'mean' ? (ab + ba) / 2 : Math.max(ab, ba);
  }
  // Exakte Variante des Demonstrators (für den Regressionstest und als schneller Pfad)
  function overlapExact(a, b) {
    const s = new Set(a); let n = 0; for (const x of b) if (s.has(x)) n++;
    return n / Math.min(a.length, b.length);
  }

  const TYPES = {
    int:       { ordered: true,  ops: ['≈', '≤', '≥', '='] },
    float:     { ordered: true,  ops: ['≈', '≤', '≥', '='] },
    range:     { ordered: true,  ops: ['≈'] },
    enum:      { ordered: false, ops: ['=', '≠'] },
    bool:      { ordered: false, ops: ['=', '≠'] },
    string:    { ordered: false, ops: [] },
    text:      { ordered: false, ops: [] },
    links:     { ordered: false, ops: ['=', '≠'] },
    kubunlink: { ordered: false, ops: ['=', '≠'] }
  };

  const MISSING = 0.5; // MA: fehlender Wert -> statische Distanz 0,5

  function isMissing(type, v) {
    if (v === null || v === undefined || v === '') return true;
    if (type === 'links' || type === 'kubunlink') return !Array.isArray(v) || v.length === 0;
    if (type === 'int' || type === 'float') return typeof v !== 'number' || Number.isNaN(v);
    if (type === 'range') return !Array.isArray(v) || typeof v[0] !== 'number';
    return false;
  }

  // ---------- Kubun-Instanz ----------
  // schema: [{key, label, type, compare, weight?, min?, max?, order?, missing?}]
  // opts:   {soft:false, idf:false, sim:(key)=>((a,b)=>0..1)|null, direction:'max'|'mean', legacyInt:false}
  function createKubun(items, schema, opts) {
    opts = Object.assign({ soft: false, idf: false, sim: null, direction: 'max', legacyInt: false }, opts || {});
    const range = {}, lo = {};
    for (const p of schema) {
      if (p.type === 'int' || p.type === 'float' || p.type === 'range') {
        let mn = Infinity, mx = -Infinity;
        for (const it of items) {
          const v = it[p.key]; if (isMissing(p.type, v)) continue;
          if (opts.legacyInt && p.type === 'int' && !(v > 0)) continue;
          const vs = p.type === 'range' ? v : [v];
          for (const x of vs) if (typeof x === 'number') { mn = Math.min(mn, x); mx = Math.max(mx, x); }
        }
        // Schema-Min/Max geht vor (offener Schema-Punkt: Min/Max im Schema speichern)
        if (typeof p.min === 'number' && !opts.legacyInt) mn = Math.min(mn, p.min);
        if (typeof p.max === 'number' && !opts.legacyInt) mx = Math.max(mx, p.max);
        range[p.key] = Math.max(1e-9, mx - mn); lo[p.key] = mn;
      } else if (p.type === 'enum' && Array.isArray(p.order) && p.order.length > 1) {
        range[p.key] = p.order.length - 1;
      } else range[p.key] = 1;
    }
    const comparable = schema.filter(p => p.compare !== false && p.type !== 'text' && (p.weight === undefined || p.weight > 0));
    const wOf = p => (typeof p.weight === 'number' ? p.weight : 1);
    const wSum = comparable.reduce((s, p) => s + wOf(p), 0) || 1;

    // Dokumenthäufigkeit je Listenwert -> IDF (Seltenheitsgewicht), je Eigenschaft
    const idf = {};
    for (const p of schema) {
      if (p.type !== 'links' && p.type !== 'kubunlink') continue;
      const df = new Map(); let n = 0;
      for (const it of items) { const v = it[p.key]; if (!Array.isArray(v) || !v.length) continue; n++; for (const x of new Set(v)) df.set(x, (df.get(x) || 0) + 1); }
      const m = new Map(); for (const [x, c] of df) m.set(x, Math.log((n + 1) / (c + 1)) + 1);
      idf[p.key] = m;
    }
    const idfOf = key => x => idf[key].get(x) || 1;

    function delta(p, a, b) {
      switch (p.type) {
        case 'int': case 'float': return Math.abs(a - b) / range[p.key];
        case 'range': { // Abstand der Mittelpunkte plus Anteil, der sich nicht überlappt
          const [a0, a1 = a0] = a, [b0, b1 = b0] = b;
          const mid = Math.abs((a0 + a1) / 2 - (b0 + b1) / 2) / range[p.key];
          const inter = Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)), uni = Math.max(a1, b1) - Math.min(a0, b0);
          const jac = uni > 0 ? inter / uni : (a0 === b0 ? 1 : 0);
          return 0.5 * mid + 0.5 * (1 - jac);
        }
        case 'enum':
          if (Array.isArray(p.order) && p.order.length > 1) {
            const i = p.order.indexOf(a), j = p.order.indexOf(b);
            if (i >= 0 && j >= 0) return Math.abs(i - j) / range[p.key];
          }
          return a === b ? 0 : 1;
        case 'bool': return a === b ? 0 : 1;
        case 'string': return 1 - ratcliff(a, b);
        case 'links': case 'kubunlink': {
          if (!opts.soft && !opts.idf && opts.direction === 'max') return 1 - overlapExact(a, b);
          const sim = opts.soft && opts.sim ? opts.sim(p.key) : null;
          return 1 - listSimilarity(a, b, sim, opts.idf ? idfOf(p.key) : null, opts.direction);
        }
      }
      return 1;
    }

    function propDistance(p, a, b) {
      const va = a[p.key], vb = b[p.key];
      if (isMissing(p.type, va) || isMissing(p.type, vb)) return p.missing === 'skip' ? null : (typeof p.missing === 'number' ? p.missing : MISSING);
      if (opts.legacyInt && p.type === 'int' && (!(va > 0) || !(vb > 0))) return MISSING;
      return Math.min(1, Math.max(0, delta(p, va, vb)));
    }

    // Gewichtete Manhattan-Summe der normalisierten Einzeldistanzen
    function distance(a, b) {
      let s = 0, ws = 0; const parts = {};
      for (const p of comparable) {
        const d = propDistance(p, a, b); parts[p.key] = d;
        if (d === null) continue;
        s += wOf(p) * d; ws += wOf(p);
      }
      return { total: s, norm: ws ? s / ws : 1, parts };
    }

    // ---------- Bedingungen: Gewichte (weich) und Filter (hart) ----------
    function condMet(cond, item) {
      const p = schema.find(s => s.key === cond.key);
      if (!p) return false;
      const v = item[cond.key];
      if (isMissing(p.type, v)) return cond.op === '≠';
      switch (p.type) {
        case 'links': case 'kubunlink': return cond.op === '≠' ? !v.includes(cond.value) : v.includes(cond.value);
        case 'enum': case 'string': case 'bool': return cond.op === '≠' ? String(v) !== String(cond.value) : String(v) === String(cond.value);
        case 'range': { const x = +cond.value; return cond.op === '≠' ? !(x >= v[0] && x <= v[1]) : (x >= v[0] - 0.1 * range[p.key] && x <= v[1] + 0.1 * range[p.key]); }
        case 'int': case 'float':
          if (cond.op === '<') return v < cond.value;
          if (cond.op === '>') return v > cond.value;
          if (cond.op === '≤') return v <= cond.value;
          if (cond.op === '≥') return v >= cond.value;
          if (cond.op === '=') return v === cond.value;
          if (cond.op === '≠') return v !== cond.value;
          if (cond.op === '≈') return Math.abs(v - cond.value) <= 0.1 * range[cond.key];
      }
      return false;
    }

    const MAGNET_PENALTY = 1.5;
    // model: 'magnet' (weich, Diss) | 'token' (Stufen, MA 2019)
    function neighbours(center, conds, o) {
      o = o || {};
      const k = o.k || 20, model = o.model || 'magnet';
      const weights = conds.filter(c => c.kind !== 'filter');
      const filters = conds.filter(c => c.kind === 'filter');
      const out = []; let excluded = 0;
      for (const it of items) {
        if (it === center) continue;
        if (filters.length && !filters.every(f => condMet(f, it))) { excluded++; continue; }
        const d = distance(center, it);
        let tokens = 0; const met = [];
        for (const c of weights) { const ok = condMet(c, it); met.push(ok); if (ok) tokens++; }
        const score = model === 'magnet' ? d.total + (weights.length - tokens) * MAGNET_PENALTY : d.total;
        out.push({ item: it, dist: d, tokens, met, score });
      }
      if (model === 'token') out.sort((a, b) => (b.tokens - a.tokens) || (a.score - b.score));
      else out.sort((a, b) => a.score - b.score);
      const res = out.slice(0, k); res.excluded = excluded; res.weights = weights.length;
      return res;
    }

    return { items, schema, comparable, range, opts, idf, distance, propDistance, condMet, neighbours, weightSum: wSum };
  }

  // Ähnlichkeitstabelle aus einem Meta-Kubun-JSON ({objects:[{id, sim:{id:s}}]}) -> (a,b) => s
  function metaSim(metaDocs) {
    const m = new Map();
    for (const doc of metaDocs) for (const o of doc.objects || []) {
      for (const [b, s] of Object.entries(o.sim || {})) {
        if (!m.has(o.id)) m.set(o.id, new Map());
        if (!m.has(b)) m.set(b, new Map());
        const x = Math.max(s, m.get(o.id).get(b) || 0);
        m.get(o.id).set(b, x); m.get(b).set(o.id, Math.max(x, m.get(b).get(o.id) || 0));
      }
    }
    return (a, b) => { const r = m.get(a); return r ? (r.get(b) || 0) : 0; };
  }

  const api = { createKubun, ratcliff, listSimilarity, overlapExact, metaSim, TYPES, MISSING, isMissing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KubunCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
