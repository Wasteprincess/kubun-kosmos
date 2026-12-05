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
