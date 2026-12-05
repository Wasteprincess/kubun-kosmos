#!/usr/bin/env python3
"""Kubun-Kosmos Importer (Phase 0).

Liest Rohdaten (aus Gretas Google Drive exportiert, siehe `fetch`) und erzeugt statische JSON-Dateien:

  data/kosmos.json            Index: alle Kubuns und Meta-Kubuns
  data/k/<kubun>.json         Schema + Objekte je Kubun
  data/meta/<meta>.json       Meta-Objekte mit Hierarchie, Rückverweisen und Ähnlichkeiten
  data/pruefliste.json        Werte, die keinem Meta-Objekt zugeordnet werden konnten

Aufruf:
  python importer/kosmos_import.py fetch --raw ../raw        # Drive lesen (nur Lesen), braucht Zugangsdaten
  python importer/kosmos_import.py build --raw ../raw        # JSON erzeugen
  python importer/kosmos_import.py build --raw ../raw --only filme,spiele --skip-private

Drive wird nie verändert. Rohdaten gehören nicht ins Repo (.gitignore).
"""
import argparse
import glob
import json
import math
import os
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone

import yaml

sys.path.insert(0, os.path.dirname(__file__))
from readers import READERS  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TYPES = {"int", "float", "range", "enum", "bool", "string", "text", "links", "kubunlink"}
NEGATION = re.compile(r"^(nicht|kein|keine|ohne|un)\b", re.I)


def norm(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def slug(s):
    return norm(s).replace(" ", "-")[:48] or "x"


# ------------------------------------------------------------------ Meta-Kubun
class Meta:
    def __init__(self, path):
        self.raw = yaml.safe_load(open(path, encoding="utf-8"))
        self.id = self.raw["id"]
        self.objects = {}
        self.alias = {}
        self.patterns = []
        self.review = []
        for o in self.raw["objects"]:
            self._add(o)

    def _add(self, o):
        o = dict(o)
        o.setdefault("aliases", [])
        self.objects[o["id"]] = o
        for a in [o["label"], *o["aliases"]]:
            self.alias.setdefault(norm(a), o["id"])
        for p in o.get("patterns", []):
            self.patterns.append((re.compile(p, re.I), o["id"]))
        return o["id"]

    def lookup(self, v):
        return self.alias.get(norm(v))

    def match_patterns(self, text):
        hits = []
        for rx, oid in self.patterns:
            if rx.search(text) and oid not in hits:
                hits.append(oid)
        # nur die spezifischsten Treffer behalten (Kind schlägt Elternteil)
        return [h for h in hits if not any(h in self.ancestors(o) for o in hits if o != h)]

    def ancestors(self, oid):
        out, p = [], self.objects.get(oid, {}).get("parent")
        while p and p not in out:
            out.append(p)
            p = self.objects.get(p, {}).get("parent")
        return out

    def label_of(self, oid):
        return self.objects[oid]["label"]

    def resolve(self, value, ctx_info, autocreate=None, parent=None):
        """Wert -> Liste von Meta-IDs. Reihenfolge: exakt/Alias, Muster, Neuanlage, Prüfliste."""
        if value is None or value == "":
            return []
        label, *alias = str(value).split("|")
        oid = self.lookup(label) or next((self.lookup(a) for a in alias if self.lookup(a)), None)
        if oid:
            return [oid]
        hits = self.match_patterns(str(value))
        if hits:
            return hits
        if autocreate if autocreate is not None else self.raw.get("autocreate"):
            nid = slug(label)
            while nid in self.objects and norm(self.objects[nid]["label"]) != norm(label):
                nid += "-2"
            if nid not in self.objects:
                self._add({"id": nid, "label": label.strip(), "aliases": [a.strip() for a in alias if a.strip()],
                           "parent": parent or self.raw.get("autocreate_parent"), "auto": True})
            return [nid]
        self.review.append({"meta": self.id, "wert": str(value)[:160], **ctx_info})
        return []


# ------------------------------------------------------------------ Umwandlung
def to_num(v, as_int):
    if v is None or v == "":
        return None
    if isinstance(v, bool):
        return int(v)
    try:
        f = float(str(v).replace(",", ".").strip().rstrip("%"))
    except ValueError:
        m = re.search(r"-?\d+(?:[.,]\d+)?", str(v))
        if not m:
            return None
        f = float(m.group(0).replace(",", "."))
    return int(round(f)) if as_int else round(f, 3)


def as_list(v, sep):
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        return [x for x in v if x not in (None, "")]
    return [x.strip() for x in re.split(sep, str(v)) if x.strip()]


def convert(p, v):
    t = p["type"]
    if t in ("int", "float"):
        n = to_num(v, t == "int")
        return None if n is None or n in p.get("empty_values", []) else n
    if t == "range":
        if isinstance(v, (list, tuple)):
            a, b = (to_num(x, False) for x in v[:2])
        else:
            parts = re.split(r"\s*(?:-|bis|to|–)\s*", str(v)) if v is not None else []
            a = to_num(parts[0], False) if parts else None
            b = to_num(parts[1], False) if len(parts) > 1 else a
        return None if a is None else [a, b if b is not None else a]
    if t == "bool":
        if v is None or v == "":
            return None
        if isinstance(v, bool):
            return v
        s = norm(v)
        tv = [norm(x) for x in p.get("true_values", ["ja", "yes", "true", "1", "x"])]
        fv = [norm(x) for x in p.get("false_values", ["nein", "no", "false", "0"])]
        return True if s in tv else False if s in fv else None
    if t in ("enum", "string", "text"):
        if v is None or v == "":
            return None
        if isinstance(v, (list, tuple)):
            v = v[0] if v else None
        return str(v).strip() if v is not None else None
    if t in ("links", "kubunlink"):
        return as_list(v, p.get("split", r"\s*[,;\n]\s*"))
    raise ValueError(t)


def lint_schema(s, metas):
    probs = []
    for p in s["properties"]:
        if p["type"] not in TYPES:
            probs.append(f"{s['id']}.{p['key']}: unbekannter Typ {p['type']}")
        if NEGATION.search(p["label"]):
            probs.append(f"{s['id']}.{p['key']}: verneinender Parameter '{p['label']}' (Regel: positiv formulieren)")
        if p.get("meta") and p["meta"] not in metas:
            probs.append(f"{s['id']}.{p['key']}: Meta-Kubun {p['meta']} fehlt")
        if p["type"] == "kubunlink" and not p.get("target"):
            probs.append(f"{s['id']}.{p['key']}: kubunlink ohne target")
        if s.get("groups") and p.get("weight", 1) > 0 and p["type"] not in ("text", "string") and p.get("group") not in s["groups"]:
            probs.append(f"{s['id']}.{p['key']}: Gruppe {p.get('group')} fehlt in groups")
    probs += lint_groups(s)
    keys = {p["key"] for p in s["properties"]}
    for sec in s.get("sections", []):
        for k in sec["keys"]:
            if k not in keys:
                probs.append(f"{s['id']}: Abschnitt {sec['id']} nennt unbekannte Eigenschaft {k}")
    return probs


def lint_groups(s):
    """kubun-core v2: Gruppengewichte summieren sich zu 1, Anteile je Gruppe höchstens 1."""
    probs = []
    g = s.get("groups")
    if not g:
        return probs
    tot = sum(x["weight"] for x in g.values())
    if abs(tot - 1) > 1e-6:
        probs.append(f"{s['id']}: Gruppengewichte ergeben {tot:.3f} statt 1")
    for gid in g:
        shares = [p["share"] for p in s["properties"] if p.get("group") == gid and "share" in p]
        if sum(shares) > 1 + 1e-6:
            probs.append(f"{s['id']}: Anteile in Gruppe {gid} ergeben {sum(shares):.3f} (> 1)")
        if not any(p.get("group") == gid for p in s["properties"]):
            probs.append(f"{s['id']}: Gruppe {gid} hat keine Facette")
    return probs


V2_FIELDS = ["core", "curation", "groups", "defaults", "magnet", "serendipity"]


def schema_fields(s):
    """Schema-Teil einer Kubun-Datei (data/k/<id>.json), ohne die Objekte."""
    d = {
        "id": s["id"], "label": s["label"], "itemLabel": s.get("item_label", "Eintrag"), "group": s.get("group"),
        "note": s.get("note"), "subtitle": s.get("subtitle", []), "search": s.get("search", ["title"]),
        "center": s.get("center"),
        "schema": [public_prop(p) for p in s["properties"]],
        "sections": s.get("sections", []), "regions": s.get("regions"), "poles": s.get("poles", {}),
    }
    for k in V2_FIELDS:
        if k in s:
            d[k] = json.loads(json.dumps(s[k], default=str))
    return d


def refresh_schemas(out, only=None):
    """Schreibt nur den Schema-Teil der vorhandenen data/k/*.json neu (ohne Rohdaten aus dem Drive).
    Für Änderungen an Gewichten, Gruppen, tau und Beschriftungen; neue Spalten brauchen weiter „build“."""
    metas = {os.path.splitext(os.path.basename(f))[0] for f in glob.glob(os.path.join(ROOT, "importer/meta/*.yaml"))}
    problems = []
    for f in sorted(glob.glob(os.path.join(ROOT, "schemas/*.yaml"))):
        s = yaml.safe_load(open(f, encoding="utf-8"))
        if only and s["id"] not in only:
            continue
        target = os.path.join(out, "k", s["id"] + ".json")
        if not os.path.exists(target):
            print(f"  {s['id']}: keine Daten, übersprungen (erst build)")
            continue
        problems += lint_schema(s, metas)
        doc = json.load(open(target, encoding="utf-8"))
        old_keys = [p["key"] for p in doc["schema"]]
        new = schema_fields(s)
        if [p["key"] for p in new["schema"]] != old_keys:
            raise SystemExit(f"{s['id']}: Spalten haben sich geändert, bitte „build“ mit Rohdaten")
        for k in V2_FIELDS:
            doc.pop(k, None)
        items = doc.pop("items")
        doc.update(new)
        doc["items"] = items
        json.dump(doc, open(target, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print(f"  {s['id']}: Schema aufgefrischt ({len(items)} Objekte unverändert)")
    for p in problems:
        print("  Hinweis:", p)
    return problems


# ------------------------------------------------------------------ Build
def build(raw, out, only=None, skip_private=False):
    metas = {os.path.splitext(os.path.basename(f))[0]: Meta(f) for f in sorted(glob.glob(os.path.join(ROOT, "importer/meta/*.yaml")))}
    schemas = [yaml.safe_load(open(f, encoding="utf-8")) for f in sorted(glob.glob(os.path.join(ROOT, "schemas/*.yaml")))]
    if only:
        schemas = [s for s in schemas if s["id"] in only]
    if skip_private:
        schemas = [s for s in schemas if not s.get("private")]
    problems = [x for s in schemas for x in lint_schema(s, metas)]
    ctx = {"meta": metas}
    kubuns = {}
    for s in schemas:
        rows = READERS[s["source"]["reader"]](raw, s["source"], ctx)
        items, seen = [], set()
        for r in rows:
            iid = str(r.get(s["id_column"]))
            if iid in seen or iid in ("None", ""):
                continue
            seen.add(iid)
            it = {"id": iid, "title": str(r.get(s["title"]) or "Ohne Titel")}
            for p in s["properties"]:
                v = convert(p, r.get(p.get("column", p["key"])))
                if p.get("meta") and p["type"] == "links":
                    m = metas[p["meta"]]
                    ids = []
                    for x in v:
                        for oid in m.resolve(x, {"kubun": s["id"], "objekt": it["title"], "eigenschaft": p["label"]},
                                             p.get("autocreate"), p.get("meta_parent")):
                            if f"{m.id}:{oid}" not in ids:
                                ids.append(f"{m.id}:{oid}")
                    v = ids
                it[p["key"]] = v
            items.append(it)
        kubuns[s["id"]] = {"schema": s, "items": items}
        print(f"  {s['id']}: {len(items)} Objekte")

    derive_links(kubuns)
    resolve_kubunlinks(kubuns, problems)

    # Rückverweise
    refs = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))  # meta -> obj -> kubun -> [ids]
    via = defaultdict(lambda: defaultdict(set))                           # meta -> obj -> {kubun.prop}
    for kid, k in kubuns.items():
        for p in k["schema"]["properties"]:
            if not p.get("meta"):
                continue
            for it in k["items"]:
                for v in it.get(p["key"]) or []:
                    mid, oid = v.split(":", 1)
                    if it["id"] not in refs[mid][oid][kid]:
                        refs[mid][oid][kid].append(it["id"])
                    via[mid][oid].add(f"{kid}.{p['key']}")

    os.makedirs(os.path.join(out, "k"), exist_ok=True)
    os.makedirs(os.path.join(out, "meta"), exist_ok=True)
    index = {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "kubuns": [], "metas": []}
    for kid, k in kubuns.items():
        s = k["schema"]
        doc = {**schema_fields(s), "items": k["items"]}
        json.dump(doc, open(os.path.join(out, "k", kid + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        index["kubuns"].append({"id": kid, "label": s["label"], "itemLabel": doc["itemLabel"], "group": s.get("group"),
                                "count": len(k["items"]), "metas": sorted({p["meta"] for p in s["properties"] if p.get("meta")})})
    labels = {kid: k["schema"]["label"] for kid, k in kubuns.items()}
    titles = {kid: {it["id"]: it["title"] for it in k["items"]} for kid, k in kubuns.items()}
    for mid, m in metas.items():
        objs = []
        r = refs[mid]
        totals = {}
        for oid in m.objects:  # Zähler inkl. Unterobjekte
            totals[oid] = sum(len(x) for x in r[oid].values())
        for oid, o in m.objects.items():
            for a in m.ancestors(oid):
                totals[a] = totals.get(a, 0) + sum(len(x) for x in r[oid].values())
        sims = meta_similarity(m, r)
        for oid, o in m.objects.items():
            direct = {kid: ids for kid, ids in r[oid].items()}
            children = [c for c, co in m.objects.items() if co.get("parent") == oid]
            if not direct and not totals.get(oid) and o.get("auto"):
                continue
            objs.append({
                "id": f"{mid}:{oid}", "label": o["label"], "parent": f"{mid}:{o['parent']}" if o.get("parent") else None,
                "children": [f"{mid}:{c}" for c in children], "aliases": o.get("aliases", []),
                "refs": direct, "count": sum(len(x) for x in direct.values()), "countTotal": totals.get(oid, 0),
                "via": sorted(via[mid][oid]), "sim": sims.get(oid, {}), **({"auto": True} if o.get("auto") else {}),
            })
        doc = {"id": mid, "label": m.raw["label"], "itemLabel": m.raw.get("item_label", "Objekt"), "objects": objs,
               "kubunLabels": labels, "titles": {kid: {i: titles[kid][i] for ids in r.values() for i in ids.get(kid, [])} for kid in kubuns}}
        json.dump(doc, open(os.path.join(out, "meta", mid + ".json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        used = [o for o in objs if o["countTotal"]]
        index["metas"].append({"id": mid, "label": m.raw["label"], "count": len(objs), "used": len(used),
                               "kubuns": sorted({k for o in objs for k in o["refs"]})})
        print(f"  meta {mid}: {len(objs)} Objekte, {len(used)} mit Rückverweisen, {len(m.review)} in der Prüfliste")
    json.dump(index, open(os.path.join(out, "kosmos.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    review = [x for m in metas.values() for x in m.review]
    json.dump({"hinweis": "Werte ohne Meta-Objekt. Lösung: Alias oder Muster in importer/meta/<meta>.yaml ergänzen.",
               "schema_probleme": problems, "eintraege": review},
              open(os.path.join(out, "pruefliste.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"  Prüfliste: {len(review)} Werte, {len(problems)} Schema-Hinweise")


def public_prop(p):
    keep = ["key", "label", "type", "unit", "min", "max", "weight", "meta", "target", "empty", "order", "label_true",
            "label_false", "provenance", "empty_values",
            # kubun-core v2
            "group", "share", "tau", "alpha", "beta", "idf", "phrase"]
    d = {k: p[k] for k in keep if k in p}
    d["compare"] = p.get("weight", 1) > 0 and p["type"] != "text"
    return d


def meta_similarity(m, r, top=16, floor=0.15):
    """Ähnlichkeit zwischen Meta-Objekten: Hierarchie (Eltern/Kind 0,7, Geschwister 0,6, Cousins 0,3)
    und Ko-Vorkommen in denselben Objekten (Kosinus, halb gewichtet)."""
    ids = list(m.objects)
    anc = {o: [o] + m.ancestors(o) for o in ids}
    items = {o: {f"{k}/{i}" for k, l in r[o].items() for i in l} for o in ids}

    def hier(a, b):
        if b in anc[a][1:2] or a in anc[b][1:2]:
            return 0.7
        common = [x for x in anc[a][1:] if x in anc[b][1:]]
        if not common:
            return 0.0
        da, db = anc[a].index(common[0]), anc[b].index(common[0])
        return {(1, 1): 0.6, (1, 2): 0.35, (2, 1): 0.35, (2, 2): 0.3}.get((da, db), 0.15 if max(da, db) <= 3 else 0)

    out = {}
    for a in ids:
        row = {}
        for b in ids:
            if a == b:
                continue
            s = hier(a, b)
            ia, ib = items[a], items[b]
            if len(ia) >= 2 and len(ib) >= 2:
                s = max(s, 0.5 * len(ia & ib) / math.sqrt(len(ia) * len(ib)))
            if s >= floor:
                row[f"{m.id}:{b}"] = round(s, 2)
        if row:
            out[a] = dict(sorted(row.items(), key=lambda x: -x[1])[:top])
    return out


# ------------------------------------------------------------------ Links zwischen Kubuns
def derive_links(K):
    """Abgeleitete Verknüpfungen innerhalb von O-Nio (Herkunft im Schema als provenance markiert)."""
    vil, geg, got = K.get("onio-villager"), K.get("onio-gegner"), K.get("onio-goetter")
    generic = {"lebewesen:tiere", "lebewesen:insekten", "lebewesen:pflanzen"}
    if vil and geg:
        prey = defaultdict(list)
        for v in vil["items"]:
            pests = set(v.get("pests") or []) - generic
            v["enemies"] = [g["id"] for g in geg["items"] if pests & (set(g.get("creature") or []) - generic)]
            for gid in v["enemies"]:
                prey[gid].append(v["id"])
        for g in geg["items"]:
            g["prey"] = prey.get(g["id"], [])
    if vil and got:
        back = defaultdict(list)
        for v in vil["items"]:
            for code in v.get("god") or []:
                back[code].append(v["id"])
        for g in got["items"]:
            g["villagers"] = back.get(g["id"], [])
    if geg and got:
        for g in geg["items"]:
            g["gods"] = [t["id"] for t in got["items"] if t.get("group") and t.get("group") == g.get("group")]


def resolve_kubunlinks(K, problems):
    for kid, k in K.items():
        for p in k["schema"]["properties"]:
            if p["type"] != "kubunlink":
                continue
            tgt = K.get(p["target"])
            if not tgt:
                for it in k["items"]:
                    it[p["key"]] = []
                continue
            by_id = {it["id"]: it for it in tgt["items"]}
            by_title = {norm(it["title"]): it for it in tgt["items"]}
            for it in k["items"]:
                out = []
                for v in it.get(p["key"]) or []:
                    t = by_id.get(str(v)) or by_title.get(norm(v))
                    alts = [] if t else [by_id.get(x.strip()) for x in re.split(r"[/,]", (re.findall(r"\(([^)]*)\)", str(v)) or [""])[0])]
                    alts = [a for a in alts if a]
                    for t in ([t] if t else alts):
                        if f"{p['target']}/{t['id']}" not in out:
                            out.append(f"{p['target']}/{t['id']}")
                    if not t and not alts:
                        problems.append(f"{kid}.{p['key']}: '{v}' nicht in {p['target']} gefunden ({it['title']})")
                it[p["key"]] = out


# ------------------------------------------------------------------ Fetch (Drive lesen)
def fetch(raw, creds):
    """Liest die Quellen aus Google Drive (nur Lesen, Scope drive.readonly).

    Zugangsdaten: Service-Account-JSON (Datei mit Greta teilen) oder OAuth-Token einer Desktop-App.
    pip install google-api-python-client google-auth
    """
    from google.oauth2 import service_account
    from googleapiclient.discovery import build as gbuild

    sc = ["https://www.googleapis.com/auth/drive.readonly"]
    cr = service_account.Credentials.from_service_account_file(creds, scopes=sc)
    drive = gbuild("drive", "v3", credentials=cr)
    xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    for f in sorted(glob.glob(os.path.join(ROOT, "schemas/*.yaml"))):
        s = yaml.safe_load(open(f, encoding="utf-8"))["source"]
        if s.get("drive_id"):
            os.makedirs(os.path.join(raw, os.path.dirname(s["file"])), exist_ok=True)
            data = drive.files().export(fileId=s["drive_id"], mimeType=xlsx).execute()
            open(os.path.join(raw, s["file"]), "wb").write(data)
            print("  ", s["file"])
        if s.get("drive_folder"):
            os.makedirs(os.path.join(raw, s["dir"]), exist_ok=True)
            res = drive.files().list(q=f"'{s['drive_folder']}' in parents and trashed=false", pageSize=200,
                                     fields="files(id,name)").execute()
            for fi in res["files"]:
                m = re.match(r"ludov_gamexperience_table_(.+)\.csv", fi["name"])
                if m:
                    open(os.path.join(raw, s["dir"], m.group(1) + ".csv"), "wb").write(drive.files().get_media(fileId=fi["id"]).execute())
            print("  ", s["dir"])


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["build", "fetch", "schemas"])
    ap.add_argument("--raw", default=os.path.join(ROOT, "..", "raw"))
    ap.add_argument("--out", default=os.path.join(ROOT, "data"))
    ap.add_argument("--only", default="")
    ap.add_argument("--skip-private", action="store_true")
    ap.add_argument("--creds", default=os.environ.get("KUBUN_DRIVE_CREDS", ""))
    a = ap.parse_args()
    if a.cmd == "fetch":
        fetch(a.raw, a.creds)
    elif a.cmd == "schemas":
        refresh_schemas(a.out, set(filter(None, a.only.split(","))))
    else:
        build(a.raw, a.out, set(filter(None, a.only.split(","))), a.skip_private)
