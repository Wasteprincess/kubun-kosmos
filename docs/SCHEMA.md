# Kubun-Schema-Format (Phase 0)

Ein Kubun ist eine Sammlung gleichartiger Objekte. Jedes Kubun hat eine Schema-Datei `schemas/<id>.yaml`.
Meta-Kubuns (Genre, Ort, Thema, Lebewesen, Material) haben eine Datei `importer/meta/<id>.yaml`.

## Kopf

| Feld | Bedeutung |
| --- | --- |
| `id` | technischer Name, auch Dateiname der Ausgabe `data/k/<id>.json` |
| `label`, `item_label` | Anzeige: Name des Kubuns und eines Objekts („Filme“, „Film“) |
| `group` | Gruppe im Kubun-Wähler (Medien, O-Nio, Müll AG, HEYA) |
| `source` | Reader in `importer/readers.py` plus Datei bzw. Drive-ID |
| `id_column`, `title` | Spalte mit eindeutiger ID und Spalte mit dem Titel |
| `subtitle`, `search` | Eigenschaften für Untertitel und Suche |
| `center` | Startobjekt (Titel) |
| `private: true` | Kubun wird mit `--skip-private` nicht erzeugt (für nie geteilte Daten) |

## Eigenschaften (`properties`)

| Feld | Bedeutung |
| --- | --- |
| `key`, `label`, `column` | interner Name, Anzeige, Spalte im Reader-Ergebnis |
| `type` | Datentyp, siehe unten |
| `weight` | 0 bis 3. 0 = wird angezeigt, aber nicht verglichen. Standard 1 |
| `min`, `max` | Wertebereich für Zahlen und Range; normalisiert die Distanz (sonst aus den Daten) |
| `unit` | Einheit für die Anzeige |
| `meta` | Link auf ein Meta-Kubun; Werte werden Meta-Objekte mit Rückverweisen |
| `meta_parent`, `autocreate` | wohin neue Meta-Objekte gehängt werden, ob Neuanlage erlaubt ist |
| `target` | bei `kubunlink`: Ziel-Kubun |
| `order` | bei `enum`: Reihenfolge, macht das Enum geordnet (Zwerg < mittel < Riese) |
| `true_values`, `false_values`, `label_true`, `label_false` | bei `bool` |
| `empty` | leere Werte: `dim` (ausgegraut zeigen, Standard), `hide` (Zeile ausblenden) |
| `missing` | Distanz bei fehlendem Wert: Zahl (Standard 0,5) oder `skip` (zählt für das Paar nicht) |
| `empty_values` | Werte, die als leer gelten (z. B. Spielzeit 0) |
| `provenance` | Herkunft, wenn Werte abgeleitet sind (wird in der Seitenleiste angezeigt) |

## Datentypen

| Typ | Distanz (0 bis 1) | Bedingungen |
| --- | --- | --- |
| `int`, `float` | Betrag der Differenz / (max − min) | < > = ≠ ≈ |
| `range` | halb Abstand der Mittelpunkte, halb fehlende Überlappung | ≈ (Wert liegt im Bereich) |
| `enum` | gleich 0, sonst 1; mit `order` Abstand der Stufen | = ≠ |
| `bool` | gleich 0, sonst 1 | = ≠ |
| `string` | 1 − Ratcliff/Obershelp | – |
| `text` | wird nie verglichen, nur angezeigt | – |
| `links` | 1 − Überlappung (siehe Algorithmus) | ✓ ✕ |
| `kubunlink` | wie `links`, Werte zeigen auf Objekte eines anderen Kubuns (`kubun/id`) | ✓ ✕ |

## Regeln für neue Datensätze (aus Abschnitt 5 des Kosmos-Dokuments)

- **Ja/Nein-Felder** sind `bool` mit positiver Beschriftung. Verneinende Parameter („Nicht …“, „kein …“) meldet der Importer als Schema-Hinweis in `data/pruefliste.json`.
- **Leere Werte** werden nicht erfunden: Distanz 0,5 oder `skip`; Anzeige per `empty`.
- **Min/Max** stehen im Schema, damit neue Datensätze die Skala nicht verschieben.
- **KubunLink** legt den Typ verlinkter Einträge fest (`target`), z. B. Villager → Gott.
- **Range** für Zeiträume und Spannen (z. B. Zeichnung von/bis, Alter von/bis).

## Algorithmus-Erweiterung (core/kubun-core.js)

Für Listen gilt: `dir(A→B) = Σ w(a) · max_b s(a,b) / Σ w(a)`, Ähnlichkeit = `max(dir(A→B), dir(B→A))`.

- Ohne Schalter (`s` exakt, `w = 1`) ist das genau der Überlappungskoeffizient |A∩B| / min(|A|,|B|) aus R. Martins MA. Ein Regressionstest prüft das auf allen Filmpaaren gegen den Demonstrator-Kern.
- **Weiche Überlappung** (`soft`): `s(a,b)` kommt aus dem Meta-Kubun (Hierarchie: Eltern/Kind 0,7, Geschwister 0,6, Cousins 0,3; dazu Ko-Vorkommen). Krimi ist Thriller näher als Komödie.
- **Seltenheit** (`idf`): `w(x) = ln((N+1)/(df(x)+1)) + 1` je Eigenschaft im Kubun. Ein gemeinsamer seltener Wert zählt mehr als „Drama“.
- Beide Schalter sind in der App unter Einstellungen › Ähnlichkeit abschaltbar. Option `direction: 'mean'` nimmt den Mittelwert beider Richtungen.
- Begrenzte Tiefe: Meta-Ähnlichkeiten werden vorab im Importer berechnet (eine Ebene Hierarchie plus Ko-Vorkommen), nicht rekursiv zur Laufzeit.

## Meta-Kubun-Dateien

Objekte mit `id`, `label`, `parent`, `aliases` (exakte Schreibweisen) und `patterns` (reguläre Ausdrücke für Freitext).
Zuordnung eines Werts: exakt/Alias → Muster → Neuanlage (wenn `autocreate`) → Prüfliste. Die Prüfliste ist die Arbeitsliste für Aliase.
