"""Tests für den Importer, ohne Drive-Zugriff (nur Meta-Auflösung und Typumwandlung)."""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "importer"))
import kosmos_import as ki  # noqa: E402


def meta(name):
    return ki.Meta(os.path.join(ROOT, "importer/meta", name + ".yaml"))


def test_alias_verbindet_film_und_spiel_genre():
    g = meta("genre")
    assert g.resolve("Science-Fiction", {}) == g.resolve("Sci-Fi / Futuristic", {}) == ["scifi"]
    assert g.resolve("Komödie", {}) == g.resolve("Comedy", {}) == ["komoedie"]


def test_muster_fuer_freitext_und_spezifischster_treffer():
    o = meta("ort")
    assert set(o.resolve("Iran / Central Asia", {})) == {"ir", "zentralasien"}
    # Kind schlägt Elternteil: Andes (Peru) -> nur Peru, nicht zusätzlich Anden
    assert o.resolve("Andes (Peru–Ecuador)", {}) == ["pe"]
    assert o.resolve("NO", {}) == ["no"]   # YAML-Falle: 'no' darf nicht False werden


def test_unbekannter_wert_landet_in_der_pruefliste():
    g = meta("genre")
    assert g.resolve("Unsinn-Genre", {"kubun": "x"}) == []
    assert g.review[-1]["wert"] == "Unsinn-Genre"


def test_autocreate_legt_objekt_an():
    t = meta("thema")
    ids = t.resolve("Zeitreise", {})
    assert ids and t.objects[ids[0]]["label"] == "Zeitreise" and t.objects[ids[0]].get("auto")


def test_typumwandlung():
    assert ki.convert({"type": "int"}, "4.0") == 4
    assert ki.convert({"type": "int", "empty_values": [0]}, "0") is None
    assert ki.convert({"type": "range"}, "3 bis 5") == [3.0, 5.0]
    assert ki.convert({"type": "bool", "true_values": ["braucht Halt"], "false_values": ["frei"]}, "frei") is False
    assert ki.convert({"type": "links"}, "a, b;c") == ["a", "b", "c"]


def test_schema_lint_meldet_verneinung():
    s = {"id": "x", "properties": [{"key": "k", "label": "Nicht vegan", "type": "bool"}], "sections": []}
    assert any("verneinend" in p for p in ki.lint_schema(s, {}))


# ---------- kubun-core v2: Gruppen, share, tau ----------
def _schema(**kw):
    s = {"id": "x", "groups": {"a": {"weight": 0.6}, "b": {"weight": 0.4}},
         "properties": [{"key": "p", "label": "P", "type": "int", "group": "a", "tau": 3},
                        {"key": "q", "label": "Q", "type": "links", "group": "b"}]}
    s.update(kw)
    return s


def test_gruppen_pruefung():
    assert ki.lint_groups(_schema()) == []
    bad = _schema(groups={"a": {"weight": 0.6}, "b": {"weight": 0.6}})
    assert any("ergeben 1.200" in p for p in ki.lint_groups(bad))
    s = _schema()
    s["properties"][1]["group"] = "c"
    assert any("Gruppe c fehlt" in p for p in ki.lint_schema(s, set()))


def test_v2_felder_gehen_in_die_kubun_datei():
    s = _schema(label="X", core=2, serendipity={"detour_share": 0.1})
    s["properties"][0].update({"share": 1, "phrase": "das P"})
    d = ki.schema_fields(s)
    assert d["core"] == 2 and d["groups"]["a"]["weight"] == 0.6 and d["serendipity"]["detour_share"] == 0.1
    p = d["schema"][0]
    assert (p["group"], p["share"], p["tau"], p["phrase"]) == ("a", 1, 3, "das P")


def test_alle_schemas_sind_v2_und_stimmig():
    import glob
    import yaml
    metas = {os.path.splitext(os.path.basename(f))[0] for f in glob.glob(os.path.join(ROOT, "importer/meta/*.yaml"))}
    for f in glob.glob(os.path.join(ROOT, "schemas/*.yaml")):
        s = yaml.safe_load(open(f, encoding="utf-8"))
        assert s["core"] == 2 and s["curation"]["status"] == "vorläufig", f
        assert ki.lint_schema(s, metas) == [], f


def test_schemas_auffrischen_laesst_objekte_unveraendert(tmp_path):
    import json
    import shutil
    (tmp_path / "k").mkdir()
    src = os.path.join(ROOT, "data/k/onio-gegner.json")
    shutil.copy(src, tmp_path / "k" / "onio-gegner.json")
    before = json.load(open(src, encoding="utf-8"))
    ki.refresh_schemas(str(tmp_path), {"onio-gegner"})
    after = json.load(open(tmp_path / "k" / "onio-gegner.json", encoding="utf-8"))
    assert after["items"] == before["items"]
    assert after["core"] == 2 and "groups" in after
