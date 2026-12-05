/* Kubun core – similarity & weighting (re-implementation after R. Martin, KIT 2019, Kap. 3.3.3–3.3.7)
 * Pure functions, no DOM. Works in browser (window.KubunCore) and Node (module.exports).
 */
(function (root) {
  'use strict';

  // ---------- Delta functions per Kubun type (MA Tabelle 3) ----------
  // Ratcliff/Obershelp gestalt pattern matching -> similarity 0..1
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
    return m.len + matches(a.slice(0, m.ai), b.slice(0, m.bi)) +
      matches(a.slice(m.ai + m.len), b.slice(m.bi + m.len));
  }
  function ratcliff(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase();
    if (!a.length && !b.length) return 1;
    return (2 * matches(a, b)) / (a.length + b.length);
  }

  const TYPES = {
    int:    { delta: (a, b) => Math.abs(a - b), ordered: true,  ops: ['≈', '≤', '≥', '='] },
    string: { delta: (a, b) => 1 - ratcliff(a, b), ordered: false, ops: [] },
    enum:   { delta: (a, b) => (a === b ? 0 : 1), ordered: false, ops: ['=', '≠'] },
    // Overlap coefficient. In der MA steht |a∩b|/min(|a|,|b|) – das ist eine Ähnlichkeit;
    // als Distanz verwenden wir 1 − Overlap (sonst wären Filme mit gleichen Genres "weit weg").
    links:  { delta: (a, b) => {
      const s = new Set(a); let n = 0; for (const x of b) if (s.has(x)) n++;
      return 1 - n / Math.min(a.length, b.length);
    }, ordered: false, ops: ['=', '≠'] }
  };

  const MISSING = 0.5; // MA: fehlender Wert -> statische Distanz 0,5

  function isMissing(type, v) {
    if (v === null || v === undefined || v === '') return true;
    if (type === 'links') return !Array.isArray(v) || v.length === 0;
    if (type === 'int') return !(v > 0);
    return false;
  }

  // ---------- Kubun instance ----------
  // schema: [{key, label, type, compare:true/false}]
  function createKubun(items, schema) {
    // Min/Max-Cache je Eigenschaft (MA: Normalisierung auf [0..1])
    const range = {};
    for (const p of schema) {
      if (p.type === 'int') {
        let mn = Infinity, mx = -Infinity;
        for (const it of items) { const v = it[p.key]; if (!isMissing('int', v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); } }
        range[p.key] = Math.max(1e-9, mx - mn); // max. mögliche Distanz
      } else range[p.key] = 1; // string/enum/links liefern bereits 0..1
    }
    const comparable = schema.filter(p => p.compare);

    function propDistance(p, a, b) {
      const va = a[p.key], vb = b[p.key];
      if (isMissing(p.type, va) || isMissing(p.type, vb)) return MISSING;
      const d = TYPES[p.type].delta(va, vb) / range[p.key];
      return Math.min(1, Math.max(0, d));
    }

    // Manhattan-Summe der normalisierten Einzeldistanzen
    function distance(a, b) {
      let s = 0; const parts = {};
      for (const p of comparable) { const d = propDistance(p, a, b); parts[p.key] = d; s += d; }
      return { total: s, norm: s / comparable.length, parts };
    }

    // ---------- Bedingungen: Gewichte (weich) und Filter (hart) ----------
    // cond: {key, op, value, kind:'weight'|'filter'}
    function condMet(cond, item) {
      const p = schema.find(s => s.key === cond.key);
      const v = item[cond.key];
      if (isMissing(p.type, v)) return cond.op === '≠';
      switch (p.type) {
        case 'links': return cond.op === '≠' ? !v.includes(cond.value) : v.includes(cond.value);
        case 'enum':  return cond.op === '≠' ? v !== cond.value : v === cond.value;
        case 'string': return cond.op === '≠' ? v !== cond.value : v === cond.value;
        case 'int':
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
    function neighbours(center, conds, opts) {
      opts = opts || {};
      const k = opts.k || 20, model = opts.model || 'magnet';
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

    return { items, schema, comparable, range, distance, propDistance, condMet, neighbours };
  }

  const api = { createKubun, ratcliff, TYPES, MISSING };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KubunCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
