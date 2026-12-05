"""Reader je Datenquelle.

Jeder Reader bekommt den Rohdaten-Ordner und das source-Objekt aus dem Schema und liefert eine Liste
von Zeilen (dicts). Die Schlüssel der Zeilen sind die Spaltennamen, auf die das Schema über `column`
verweist. Reader dürfen Tabellen verbinden und Freitext vorbereiten, aber keine Typumwandlung machen:
das übernimmt der generische Teil in kosmos_import.py anhand des Schemas.
"""
import csv
import json
import math
import os
import re
from collections import defaultdict

import openpyxl


def _clean(v):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def _xlsx_rows(path, sheet, header_row=1, skip=0):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb[sheet]
    rows = list(ws.iter_rows(values_only=True))
    header = [(_clean(h) if h is not None else f"col{i}") for i, h in enumerate(rows[header_row - 1])]
    out = []
    for r in rows[header_row + skip:]:
        d = {}
        for h, v in zip(header, r):
            if h not in d or d[h] is None:
                d[h] = _clean(v)
        out.append(d)
    return out


def _csv(path):
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def _num(v):
    try:
        f = float(v)
        return int(f) if f == int(f) else f
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- Filme
def films_json(raw, src, ctx):
    return json.load(open(os.path.join(raw, src["file"]), encoding="utf-8"))


# ---------------------------------------------------------------- ludov
def ludov_csv(raw, src, ctx):
    d = os.path.join(raw, src["dir"])
    t = lambda n: _csv(os.path.join(d, n + ".csv"))
    countries = {r["countryId"]: r["country"] for r in t("countries")}
    platforms = {r["platformId"]: r["platform"] for r in t("platforms")}
    publishers = {r["publisherId"]: r["publisher"] for r in t("publishers")}
    moby = {r["mobyGenreId"]: r["mobyGenre"] for r in t("mobygenres")}
    cats = {r["categoryId"]: r["category"] for r in t("categories")}
    players = {r["playerConfigId"]: r["configurationName"] for r in t("playerconfigurations")}
    crit = {r["selectionCriteriaId"]: r["criteria"] for r in t("selectioncriteria")}

    def multi(table, key, lookup):
        m = defaultdict(list)
        for r in t(table):
            v = lookup.get(r[key])
            if v and v not in m[r["gameId"]]:
                m[r["gameId"]].append(v)
        return m

    g_pub = multi("gamespublishers", "publisherId", publishers)
    g_moby = multi("gamesmobygenres", "mobyGenreId", moby)
    g_cat = multi("gamescategories", "categoryId", cats)
    g_pl = multi("gamesplayerconfigs", "playerConfigId", players)

    genre, ort = ctx["meta"]["genre"], ctx["meta"]["ort"]
    rows, seen = [], set()
    for g in t("games"):
        gid = g["gameId"]
        if gid in seen:
            continue
        seen.add(gid)
        genres, setting, style = [], [], []
        for v in g_cat.get(gid, []) + g_moby.get(gid, []):
            if v == "VVV":
                continue
            if genre.lookup(v):
                genres.append(v)
            elif ort.lookup(v):
                setting.append(v)
            else:
                style.append(v)
        rd = g.get("releaseDate") or ""
        rows.append({
            "gameId": gid, "title": g["title"],
            "year": _num(rd[:4]) if rd else None,
            "averagePlaytime": _num(g.get("averagePlaytime")),
            "country": [countries[g["countryId"]]] if g.get("countryId") in countries else [],
            "platform": platforms.get(g.get("platformId")),
            "publishers": g_pub.get(gid, []),
            "genres": genres, "setting": setting, "style": style,
            "players": g_pl.get(gid, []),
            "selection": crit.get(g.get("selectionCriteriaId")),
        })
    return rows


# ---------------------------------------------------------------- O-Nio
def _strip_paren(s):
    return re.sub(r"\s*\([^)]*\)", "", s).strip() if s else s


def onio_villager(raw, src, ctx):
    rows = _xlsx_rows(os.path.join(raw, src["file"]), src["sheet"])
    out = []
    for r in rows:
        plant = r.get("Pflanze (aktuell)")
        nr = str(r.get("Nr") or "").strip()
        if re.fullmatch(r"\d+(\.0)?", nr):
            nr = str(int(float(nr)))
        if not plant or not re.fullmatch(r"\d+(\.[a-z0-9]+)?", nr):
            continue
        plant = re.split(r",\s*identisch", plant)[0]
        status = (r.get("Status") or "").lower()
        god_raw = r.get("Gott") or ""
        facet = status.startswith(("facette", "bonus")) or "›" in god_raw
        parts = [x.strip() for x in god_raw.split("›")]
        god = parts[0] if parts[0] and parts[0] != "BONUS" else None
        facet_name = parts[1] if len(parts) > 1 else None
        latin = r.get("Lateinischer Name")
        region = r.get("Region Gott (Götter Master)") or r.get("Herkunft Pflanze")
        pests = r.get("Schädlinge (Gegner, geprüft)") or ""
        pest_parts = [p.strip(" .") for p in re.split(r",|;| und | sowie ", pests) if p.strip(" .")]
        kw = r.get("Schlagworte (2, als Gesichtsausdruck lesbar)") or next(
            (v for k, v in r.items() if k and k.startswith("Schlagworte")), None)
        defense = r.get("Wehrhaftigkeit")
        poll = r.get("Bestäubung")
        out.append({
            **r,
            "nr": nr,
            "title": plant + (f" ({facet_name or god})" if (facet_name or god) else ""),
            "plant_meta": [plant + (f"|{latin}" if latin else "")],
            "latin": latin,
            "god": [god] if god else [],
            "region": [region] if region else [],
            "head": _strip_paren(r.get("Kopf-Typ (Wuchsform-Facette)")),
            "keywords": [k.strip().capitalize() for k in (kw or "").split(",") if k.strip()],
            "defense": _strip_paren(defense.split(":")[0]) if defense else None,
            "pollination": poll.split()[0].strip("(") if poll else None,
            "pests": pest_parts,
            "facet": facet,
        })
    return out


def onio_gegner(raw, src, ctx):
    rows = _xlsx_rows(os.path.join(raw, src["file"]), src["sheet"])
    out = []
    for r in rows:
        if not r.get("Name") or not r.get("ID"):
            continue
        pest = (r.get("Pflanzenschädling (real)") or "").lower()
        kind = r.get("Gegnertyp") or ""
        out.append({
            **r,
            "creature": [f"{r['Name']} | {r.get('Wiss. Name') or ''}"],
            "kind": [k.strip(" ?").capitalize() for k in re.split(r"/|,", kind) if k.strip(" ?")],
            "pest": True if pest.startswith(("ja", "teils")) else False if pest.startswith(("nein", "kaum")) else None,
        })
    return out


def onio_goetter(raw, src, ctx):
    path = os.path.join(raw, src["file"])
    rows = _xlsx_rows(path, src["sheet"])
    rel = defaultdict(list)
    for b in _xlsx_rows(path, "Beziehungen"):
        a, z = b.get("Von"), b.get("Zu")
        if a and z and a != z:
            if z not in rel[a]:
                rel[a].append(z)
            if a not in rel[z]:
                rel[z].append(a)
    out = []
    for r in rows:
        code = r.get("Codename")
        if not code or not r.get("Gruppe"):
            continue
        tropes = r.get("Tropes (Trope-Table)") or ""
        out.append({
            **r, "id": code,
            "tropes": [t.strip() for t in re.split(r"\n|;", tropes) if t.strip()],
            "relations": rel.get(code, []),
        })
    return out


# ---------------------------------------------------------------- Müll AG
CITY_COLS = ["Karlsruhe", "Kassel", "Hamm", "Duisburg", "Essen", "Kleve", "Velbert", "Neuss", "Viersen", "Wesel",
             "Mönchengladbach", "Remscheid", "Solingen", "Wuppertal", "Hilden", "Ratingen", "Langenfeld", "Wülfrath"]


def _bin(v):
    if not v:
        return None
    v = str(v).strip()
    if v.startswith("Papiertonne"):
        return "Papiertonne"
    if v in ("Wertstofftonne", "Gelbe/Wertstofftonne"):
        return "Gelbe Tonne"
    if v.startswith("Restmüll"):
        return "Restabfalltonne"
    return v


def muell_ag(raw, src, ctx):
    rows = _xlsx_rows(os.path.join(raw, src["file"]), src["sheet"], header_row=1, skip=1)
    by = {}
    for r in rows:
        name, i = r.get("name"), _num(r.get("ID"))
        if not name or i is None:
            continue
        it = by.setdefault(i, {"id": str(i), "name": name, "bin": None, "other_bins": [], "agreement": None,
                               "deviating": [], "cities": 0})
        nb, ob = _bin(r.get("neutralBin")), _bin(r.get("other bin"))
        if nb:
            it["bin"] = nb
            la = _num(r.get("Level of Agreement"))
            it["agreement"] = round(la * 100) if la is not None else None
            vals = [(c, _bin(r.get(c))) for c in CITY_COLS if r.get(c)]
            it["cities"] = len(vals)
            it["deviating"] = [c for c, v in vals if v and v != nb]
        if ob and ob not in it["other_bins"] and ob != it["bin"]:
            it["other_bins"].append(ob)
    mat = ctx["meta"]["material"]
    out = []
    for it in by.values():
        m = mat.match_patterns(it["name"])
        if not m and it["bin"] in mat.raw.get("bin_fallback", {}):
            m = [mat.raw["bin_fallback"][it["bin"]]]
        it["material"] = [mat.label_of(x) for x in m]
        out.append(it)
    return out


# ---------------------------------------------------------------- HEYA
COLOR_DE = {"grey": "grau", "black": "schwarz", "green": "grün", "red": "rot", "blue": "blau", "bluegrey": "blaugrau",
            "white": "weiß", "orange": "orange", "yellow": "gelb", "pink": "pink", "purple": "lila", "brown": "braun",
            "beige": "beige", "gold": "gold", "silver": "silber", "turquoise": "türkis"}


def heya(raw, src, ctx):
    rows = _xlsx_rows(os.path.join(raw, src["file"]), src["sheet"], header_row=1, skip=1)
    out = []
    for r in rows:
        fn = r.get("File Name")
        if not fn or r.get("Type") != "Object":
            continue
        parts = fn.split("-")[1:]
        title = " ".join(p for p in parts if p.lower() not in ("neutral", "xxx")) or fn
        g = lambda *ks: [r.get(k) for k in ks if r.get(k)]
        colors = [COLOR_DE.get(c.lower(), c) for c in g("Dominant Color1", "ColorA")]
        out.append({
            **r, "id": fn, "title": title,
            "subtypes": g("Subtype 1", "Subtype 2", "Subtype 3"),
            "combined": g("Combined with SubtypeA", "Combined with SubtypeB", "Combined with SubtypeC"),
            "archetype": r.get("Archetype Subtype 1"),
            "household": list(dict.fromkeys(g("Toplevel Domain (Household Items) Subtype 1",
                                                "Toplevel Domain (Household Items) Subtype A"))),
            "domain": list(dict.fromkeys(g("Domain Subtype 1", "Domain Subcategory Subtype 1"))),
            "color": colors,
            "material": g("Material1", "MaterialA"),
        })
    return out


READERS = {f.__name__: f for f in [films_json, ludov_csv, onio_villager, onio_gegner, onio_goetter, muell_ag, heya]}
