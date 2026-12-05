# Kubun-Kosmos (Prototyp, Phase 0)

Kubun (区分) ist ein Werkzeug zum Stöbern in Datenbanken: Ein Eintrag steht in der Mitte, ähnliche liegen um ihn herum. Nähe ist Ähnlichkeit.
Der Kosmos verbindet mehrere Kubuns über **Meta-Kubuns**: Werte wie Genre, Ort, Thema, Lebewesen oder Material sind eigene Objekte, die wissen, wer auf sie verweist.

**Ausprobieren:** https://wasteprincess.github.io/kubun-kosmos/

## Was drin ist

| Kubun | Objekte | Quelle |
| --- | --- | --- |
| Filme | 336 | Testdatensatz des Demonstrators (ungeprüft) |
| Spiele (ludov) | 239 | ludov GameXperience, 14 CSV-Tabellen |
| O-Nio Villager, Gegner, Götter | 101 / 28 / 72 | O-Nio Master-Sheets, nur beschreibende Spalten, untereinander verlinkt |
| Müll AG Abfälle | 222 | Feuerschatten's Müll AG MASTER |
| HEYA Sticker | 191 | HEYA Stickers META Labels |

Meta-Kubuns: Genre (46), Ort (89, Kontinent bis Stadt), Thema (298), Lebewesen (120), Material (21).

## Bedienung

- **Kosmos** (oben links): Kubun oder Meta-Kubun wählen. Die Breadcrumb zeigt den Weg zurück.
- Wert in der Seitenleiste antippen: gewichten, filtern oder über das Meta-Objekt springen (grüner Knopf, mit Zählern je Kubun).
- Im Meta-Kubun zeigt die Seitenleiste alle **Rückverweise**; ein Klick springt in das andere Kubun.
- Einstellungen › Ähnlichkeit: weiche Treffer über Meta-Kubuns und Seltenheit (IDF) an- und abschalten.
- Ähnlichkeit rechnet seit Dezember 2026 mit **kubun-core v2** (derselbe Kern wie im Demonstrator): Facettengruppen, Schwellen τ, gerichteter Tversky-Index, fehlende Werte fallen heraus. Die Gruppengewichte sind vorläufig und aus den bisherigen Einzelgewichten abgeleitet (Filme: freigegebene Startwerte). Details: `docs/SCHEMA.md`.
- Gewichte, Filter, Himmelsrichtungen, Ghost, Mutant, „Was gefällt dir daran?“ und „Deine Spuren“ wie im Demonstrator.

**Datenschutz:** Interaktionsdaten bleiben in deinem Browser (localStorage). Es wird nichts gesendet. Serverseitige Speicherung erst mit Einwilligung und EU-Hosting (Phase 1, siehe `docs/PHASE1.md`).

## Aufbau

```
index.html, app.js, kosmos.css   App (statisch, GitHub Pages)
core/kubun-core.js               Ähnlichkeit, Gewichte, Filter (Browser und Node)
schemas/*.yaml                   ein Schema je Kubun (Format: docs/SCHEMA.md)
importer/                        Python-Importer, Reader je Quelle, Meta-Kubun-Tabellen
data/                            erzeugte JSON-Dateien (nicht von Hand bearbeiten)
tests/                           node --test (Kern) und pytest (Importer)
db/, api/                        Phase 1: PostgreSQL-Schema und TypeScript-API (lokal getestet, nicht deployt)
```

## Daten neu erzeugen

```bash
pip install pyyaml openpyxl
python importer/kosmos_import.py fetch --raw ../raw --creds service-account.json   # liest Drive (nur Lesen)
python importer/kosmos_import.py build --raw ../raw                                 # schreibt data/
python importer/kosmos_import.py schemas                                            # nur Schemas neu (ohne Rohdaten)
npm test
```

Rohdaten aus dem Drive gehören nicht ins Repo. Das Greater Archive und private Tabellen (Abschnitt 1.3 des Kosmos-Dokuments) werden nicht importiert.
Lokal ansehen: `python -m http.server` im Repo-Ordner, dann http://localhost:8000 (die App lädt JSON per fetch, `file://` geht nicht).

## Hinweise

Ähnlichkeitsberechnung nach R. Martin, Masterarbeit KIT 2019, erweitert um weiche Überlappung und Seltenheitsgewicht. Design: Greta Hoffmann.

© Greta Hoffmann. Alle Rechte vorbehalten.
