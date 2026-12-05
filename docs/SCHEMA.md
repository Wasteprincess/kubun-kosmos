# Kubun-Schema-Format (Phase 0, Kern v2)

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
| `core` | `2`: rechnet mit kubun-core v2 (Gower-Mittel, τ, Tversky) |
| `curation` | wer die Standardwerte kuratiert hat, Status (`vorläufig`), Datum, Hinweis |
| `groups` | Facettengruppen mit `label` und `weight`; die Gewichte summieren sich zu 1 |
| `defaults.links` | Startwerte für Listen: `alpha`, `beta` (Tversky), `idf` (Seltenheit) |
| `magnet.lambda` | Stärke der Magnete: Rang = d(z → b) + λ · Σ Stärke · (1 − Erfüllung) / Anzahl |
| `serendipity` | Abstecher und Auswahl ums Zentrum: `detour_share`, `max_share`, `lambda_r`, `lambda_r_min`, `pool`, `rare_share`, `near_delta` |

## Eigenschaften (`properties`)

| Feld | Bedeutung |
| --- | --- |
| `key`, `label`, `column` | interner Name, Anzeige, Spalte im Reader-Ergebnis |
| `type` | Datentyp, siehe unten |
| `weight` | 0 = wird angezeigt, aber nicht verglichen. Ohne `groups` (Kern v1-Stil) zählt der Wert als Gewicht |
| `group`, `share` | Gruppe der Facette und Anteil am Gruppengewicht; ohne `share` teilen sich die übrigen Facetten den Rest gleichmäßig |
| `tau` | Zahlen und Bereiche: Abstand, ab dem sich Werte deutlich verschieden anfühlen; Distanz 1 − e^(−\|a − b\| / τ). Fehlt τ, schlägt der Kern den Median der Abstände zum nächsten Nachbarn vor |
| `alpha`, `beta`, `idf` | Listen: Abweichung von `defaults.links` |
| `phrase` | Wortlaut für Abstecher („teilt nur die Regie“) |
| `min`, `max` | Wertebereich für die Anzeige (normalisiert seit Kern v2 nicht mehr) |
| `unit` | Einheit für die Anzeige |
| `meta` | Link auf ein Meta-Kubun; Werte werden Meta-Objekte mit Rückverweisen |
| `meta_parent`, `autocreate` | wohin neue Meta-Objekte gehängt werden, ob Neuanlage erlaubt ist |
| `target` | bei `kubunlink`: Ziel-Kubun |
| `order` | bei `enum`: Reihenfolge, macht das Enum geordnet (Zwerg < mittel < Riese) |
| `true_values`, `false_values`, `label_true`, `label_false` | bei `bool` |
| `empty` | leere Werte: `dim` (ausgegraut zeigen, Standard), `hide` (Zeile ausblenden) |
| `missing` | nur Kern v1; seit v2 fallen fehlende Werte immer aus Zähler und Nenner (Gower), die Abdeckung zeigt „wenig Daten“ |
| `empty_values` | Werte, die als leer gelten (z. B. Spielzeit 0) |
| `provenance` | Herkunft, wenn Werte abgeleitet sind (wird in der Seitenleiste angezeigt) |

## Datentypen

| Typ | Distanz (0 bis 1) | Bedingungen |
| --- | --- | --- |
| `int`, `float` | 1 − e^(−\|a − b\| / τ) | < > = ≠ ≈ (≈ abgestuft über τ) |
| `range` | überlappend: halbe Jaccard-Distanz; getrennt: 0,5 plus Randabstand über τ | ≈ (im Bereich 1, außerhalb über τ) |
| `enum` | gleich 0, sonst 1; mit `order` Abstand der Stufen | = ≠ |
| `bool` | gleich 0, sonst 1 | = ≠ |
| `string` | wird nicht verglichen (Ratcliff/Obershelp nur für die Suche) | – |
| `text` | wird nie verglichen, nur angezeigt | – |
| `links` | 1 − gerichteter Tversky-Index mit Seltenheit (siehe Algorithmus) | ✓ ✕ |
| `kubunlink` | wie `links`, Werte zeigen auf Objekte eines anderen Kubuns (`kubun/id`) | ✓ ✕ |

## Regeln für neue Datensätze (aus Abschnitt 5 des Kosmos-Dokuments)

- **Ja/Nein-Felder** sind `bool` mit positiver Beschriftung. Verneinende Parameter („Nicht …“, „kein …“) meldet der Importer als Schema-Hinweis in `data/pruefliste.json`.
- **Leere Werte** werden nicht erfunden: Distanz 0,5 oder `skip`; Anzeige per `empty`.
- **Min/Max** stehen im Schema, damit neue Datensätze die Skala nicht verschieben.
- **KubunLink** legt den Typ verlinkter Einträge fest (`target`), z. B. Villager → Gott.
- **Range** für Zeiträume und Spannen (z. B. Zeichnung von/bis, Alter von/bis).

## Algorithmus (core/kubun-core.js, v2)

Gleiche Datei wie im Repo kubun-demonstrator. Grundlage: Konzept „Kubun Ähnlichkeitsalgorithmus Konzept v1“ (Drive, Ordner KUBUN).

- **Gower-Mittel:** d(a, b) = Σ w_f · δ_f / Σ w_f über die Facetten, die bei beiden belegt sind. Gewicht w_f = Gruppengewicht × Anteil.
- **Listen:** gerichteter Tversky-Index S(A → B) = f(A∩B) / (f(A∩B) + α · f(A∖B) + β · f(B∖A)), α = 0,8, β = 0,2; f summiert ln(N / n_x). Die Karte nimmt das Mittel beider Richtungen.
- **Weiche Treffer** (Einstellungen › Ähnlichkeit): ein Wert zählt mit max s(x, y) aus dem Meta-Kubun als gemeinsam, der Rest als fehlend bzw. zusätzlich. Abschaltbar; ohne Meta-Kubun nur exakte Treffer.
- **Seltenheit (IDF)** je Liste, in der App abschaltbar.
- **Magnete** abgestuft über den Erfüllungsgrad, Stärken 1 bis 3.
- **Transparenz:** `explain` (drei größte Anteile an der Nähe), `skeleton` (alle Facetten mit w, τ, δ, Anteil).
- **Auswahl ums Zentrum:** `curate` mit MMR gegen Klone und Abstechern (seltener gemeinsamer Wert oder sehr nahe Einzelwert-Facette, aber außerhalb der pool · k nächsten). Regler „Abenteuerlust“ über `adventure(t)`.
- **Zwillinge:** Weil leere Facetten herausfallen, sind lückenhafte Einträge oft rechnerisch identisch (HEYA, Müll AG). Die App versetzt sie leicht und rechnet den Maßstab über den nächsten nicht identischen Nachbarn.

Schemas ändern ohne Rohdaten: `python importer/kosmos_import.py schemas` schreibt nur den Schema-Teil von `data/k/*.json` neu (Objekte bleiben gleich). Neue Spalten brauchen weiter `build`.

## Meta-Kubun-Dateien

Objekte mit `id`, `label`, `parent`, `aliases` (exakte Schreibweisen) und `patterns` (reguläre Ausdrücke für Freitext).
Zuordnung eines Werts: exakt/Alias → Muster → Neuanlage (wenn `autocreate`) → Prüfliste. Die Prüfliste ist die Arbeitsliste für Aliase.
