# Phase 1: Daten zentral (vorbereitet, nicht ausgeführt)

Stand 5.12.2026. Datenbankschema (`db/schema.sql`) und API (`api/`) sind lokal gegen PostgreSQL 16 getestet (`npm test` in `api/`, 5 Tests). Es läuft noch nichts im Netz; die App nutzt weiter die statischen JSON-Dateien.

## Was die API kann

| Route | Zweck |
| --- | --- |
| `GET /kubuns` | alle Kubuns und Meta-Kubuns mit Anzahl |
| `GET /kubuns/:id` | Schema und Objekte, gleiches Format wie `data/k/<id>.json` |
| `GET /meta/:meta/:id` | Meta-Objekt mit Oberbegriff, verwandten Objekten und Rückverweisen je Kubun |
| `GET /kubuns/:id/objects/:ext/neighbours?k=20&soft=1&idf=1` | Nachbarn mit Teil-Distanzen, rechnet mit demselben Kern wie der Browser |
| `POST /participants` | Teilnahme anlegen, nur mit `consent: true` und passender `consent_version` |
| `POST /events` | Ereignisse (Schema `kubun.interactions/v1`) anhängen; ohne gültige Einwilligung 403 |
| `DELETE /participants/:id` | Widerruf: löscht die Person und alle ihre Ereignisse |

Datenschutz im Schema: pseudonyme Teilnehmer-ID (UUID, kein Name, keine Mail), Ereignisse nur anhängbar (Trigger verhindert Änderungen), Löschung per Kaskade, freiwillige Angaben (z. B. Geschlecht) nur in einem eigenen Feld mit eigener Einwilligung.

## Was du anlegen musst (Accounts und Zahlungen machst du)

Zwei Wege, beide mit Hosting in der EU. Preise bitte vor der Entscheidung auf den Anbieterseiten prüfen.

### Weg A: Supabase, Region Frankfurt (wenig Betrieb)

1. Konto auf supabase.com anlegen, neues Projekt, **Region: Central EU (Frankfurt)**. Datenbank-Passwort im Passwortmanager speichern.
2. Unter Settings › Database die Verbindungs-URI kopieren (Session-Pooler). Die schickst du mir nicht im Chat; trag sie als `DATABASE_URL` dort ein, wo die API läuft.
3. Im SQL-Editor `db/schema.sql` einfügen und ausführen.
4. Daten laden: auf deinem Rechner in `api/`: `npm install`, dann `DATABASE_URL=… npm run load`.
5. Die API selbst braucht noch einen Ort: Supabase Edge Functions (Deno, Hono läuft dort) oder ein kleiner Server (Weg B). Für den Start reicht Weg B mit Supabase als Datenbank.
6. Auftragsverarbeitungsvertrag (DPA) von Supabase im Dashboard abschließen.

### Weg B: eigener Server bei Hetzner (alles in deiner Hand)

Du hast schon einen Hetzner-Server; ein kleiner Cloud-Server in Falkenstein oder Nürnberg reicht.

1. Docker installieren, dann PostgreSQL 16 und die API als zwei Container (Compose-Datei schreibe ich dir, sobald du dich entschieden hast).
2. Domain oder Subdomain (z. B. `api.kubun.io`) auf den Server zeigen lassen; HTTPS über Caddy (automatisch Let's Encrypt).
3. `ALLOWED_ORIGINS=https://wasteprincess.github.io` setzen, damit nur die App die API nutzen darf.
4. Backups: täglicher `pg_dump` in einen Hetzner Storage Box oder Objektspeicher.
5. AV-Vertrag mit Hetzner abschließen (Konsole › Einstellungen).

### Vor dem ersten Speichern von Interaktionsdaten

- Einwilligungstext und Datenschutzhinweis (Zweck, Speicherdauer, Widerruf, Verantwortliche) schreiben und mit der TH-Köln-Rechtsabteilung (Elisabeth Mansel) abstimmen; Version als `CONSENT_VERSION` setzen.
- In der App einen Einwilligungsdialog vor dem Senden einbauen (heute bleibt alles lokal; der Export-Knopf in „Deine Spuren“ bleibt als Alternative).
- Für eine Studie mit Testpersonen: Studienkennung (`study`) je Durchgang.

## Lokal ausprobieren

```bash
cd api && npm install
export DATABASE_URL=postgres://user@localhost:5432/kubun
psql "$DATABASE_URL" -f ../db/schema.sql
npm run load && npm start      # http://localhost:8787/kubuns
npm test
```
