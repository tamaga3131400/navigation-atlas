# 🗺️ Navigation Atlas

Konsolidiert die vielen Navigations-Quelldateien aus `../` (Moscheen, Blitzer, Rotlicht,
Evliya-Gräber, Grenzübergänge) in **eine SQLite-Datenbank** und stellt sie über eine
**Finder-artige Weboberfläche** mit Liste, Karte, Suche/Filter, Herkunft (Provenienz),
Import/Update/Löschen, Duplikat-Review und **7 Exportformaten** bereit.
Frische Daten können per **Datei-Import** oder **OpenStreetMap/Overpass-Refresh** ergänzt werden.

Alle Originaldateien bleiben **unangetastet**. Everything Neue liegt in diesem Ordner (`atlas/`).

> **Stand nach Bereinigung:** Die Original-Quelldateien wurden in den **macOS-Papierkorb** verschoben
> (wiederherstellbar). `Navigation/` enthält nur noch `atlas/`; die SQLite-DB ist damit die einzige
> Inhalts-Quelle. Die **Quellen bleiben als Angabe/Metadaten** in `source`/`poi_source` erhalten
> (Pfade auch nach Löschen der Dateien noch als Herkunft lesbar). **Neue Importe** bekommen ihre
> Quelle automatisch als Angabe (`upload:<datei>:<zeit>`). `ingest` erneut auszuführen findet keine
> Originaldateien mehr – der Inhalt lebt in der DB; neue Dateien fügst du per Import/UI oder `osm` hinzu.

## Schnellstart

```bash
cd atlas
node src/cli.ts ingest     # Bestandsaufnahme + Import + Konsolidierung  (~4 s)
node src/cli.ts serve      # WebUI starten  →  http://127.0.0.1:8787
```

Voraussetzung: **Node.js ≥ 22.6** (nutzt `node:sqlite` + natives TypeScript, keine npm-Dependencies).
Leaflet wird im Browser von CDN geladen; für die Karte ist Internet nötig (OSM-Kacheln).

### Als lokale App (Doppelklick)
- **macOS:** `start.command` doppelklicken (öffnet Browser automatisch).
- **Windows:** `start.bat` doppelklicken.
- **Linux/macOS-Terminal:** `./start.sh`.

### Auf eigenem Web-Server / Docker
```bash
docker compose up -d --build     # Port 8787, persistentes Volume
```
Öffentlich: Reverse-Proxy + TLS und **`ATLAS_AUTH`** setzen. Vollständige Anleitung
(Lokal, Docker, systemd, nginx, Auth, Backup, Update): **[INSTALL.md](INSTALL.md)**.

### Demo ohne private Daten (GitHub / frische Installation)
```bash
node src/cli.ts seed-examples    # lädt frei nutzbare CC0-Beispiel-POIs
node src/cli.ts serve
```
Beispiele: `examples/` (CC0). Aktuelle freie Daten per **OSM-Refresh** (ODbL) oder Import.

### GitHub-Versionierung (ohne Privatdaten)
Das Repo enthält **Code, Doku, öffentliche Assets und CC0-Beispiele** – **keine** privaten
Quellen/DB. `.gitignore` schließt `data/` (SQLite), Backups und Logs aus; die Herkunfts-
Angaben privater Quellen bleiben nur in der lokalen DB. Siehe `.gitignore`, `LICENSE`.
Erweitern: **[EXTENDING.md](EXTENDING.md)**.

## CLI-Befehle

| Befehl | Zweck |
|---|---|
| `ingest` | Alle Dateien katalogisieren, lesbare importieren, Duplikate zusammenführen, Near-Dups erkennen |
| `stats` | Kennzahlen (Kategorien, Länder, Datei-Status) |
| `serve [--port=8787]` | WebUI + JSON-API starten |
| `osm [--countries=DE,TR] [--categories=mosque,speedcam,redlight,border_crossing] [--endpoint=URL]` | OSM-Refresh |
| `merge-dups` | Alle offenen Duplikat-Vorschläge zusammenführen (Soft-Delete, reversibel) |
| `assign-countries` | POIs **ohne** Land per Koordinaten einem Land zuordnen (offline, Point-in-Polygon) |
| `export --format=geojson [--category=…] [--country=…] [--q=…] [--out=datei]` | Export ohne UI |

## WebUI

- **Liste / Split / Karte** umschaltbar. Karte = Leaflet + OSM, Punkte nach Kategorie gefärbt,
  lädt ausschnittsweise (bbox) für Performance; zoomen für mehr Details.
- **Sidebar:** Kategorie- und Länder-Filter (mit Zählern), Quellen-Filter, „Gelöschte anzeigen".
- **Suche** (Name/Adresse), **Sortierung**, **Pagination**.
- **Detailpanel:** Koordinaten, Tags, **Herkunft aus allen Quelldateien**, mögliche Duplikate,
  Bearbeiten, Löschen (wiederherstellbar), „Auf Karte".
- **Import:** Drag & Drop / Dateiauswahl, Kategorie/Land optional überschreibbar.
- **Export:** CSV, Garmin/Navman-CSV, GeoJSON, KML, GPX, TomTom-OV2 (plain), Sygic-UPI/RUPI –
  wahlweise aktuelle Filterauswahl oder alle.
- **Duplikate:** Near-Duplicate-Vorschläge (≤ 25 m, auch kategorie-übergreifend) mit Merge/Verwerfen.
- **Quellen:** vollständige Bestandsaufnahme aller Dateien inkl. Status (importiert, verschlüsselt,
  App-Ressource, beschädigt, Duplikat-Archiv …).
- **OSM-Refresh:** Länder + Kategorien wählen, optional eigener Overpass-Endpoint, Live-Log.

## Screenshots (CC0-Beispiele)

Die folgenden Ansichten zeigen eine Instanz mit den **frei nutzbaren CC0-Beispiel-POIs**
(`examples/`, 21 POIs) – keine privaten Bestände. Bilder: `docs/screenshots/`.

| Ansicht | Datei |
|---|---|
| Finder-Liste mit Filter/Sidebar | ![Liste](docs/screenshots/cc0-liste.png) |
| Split: Liste + Leaflet-Karte | ![Karte](docs/screenshots/cc0-karte.png) |
| Detailpanel mit Herkunft (Al-Aqsa: „Jerusalem / Palästina") | ![Detail](docs/screenshots/cc0-detail.png) |
| Quellen-Katalog (Bestandsaufnahme) | ![Quellen](docs/screenshots/cc0-quellen.png) |
| Export-Dialog (7 Formate) | ![Export](docs/screenshots/cc0-export.png) |
| Duplikate-Review | ![Duplikate](docs/screenshots/cc0-duplikate.png) |

## Datenmodell (SQLite `data/atlas.db`)

- `source` – **jede** Quelldatei (auch nicht importierbare) mit Pfad, Hash, Status, Notiz, Punktanzahl.
- `poi` – kanonischer, zusammengeführter POI (Kategorie, Name, Beschreibung, Land, lon/lat,
  `dedup_key`, Tags, Zeitstempel, `deleted` für Soft-Delete).
- `poi_source` – Provenienz: verknüpft jeden POI mit allen Quelldateien + Rohwerten.
- `near_dup` – Duplikat-Vorschläge (open/merged/dismissed).
- `change_log`, `osm_run`, `meta` – Historie, OSM-Läufe, Attribution/Schema.

**Konsolidierung:** Rohpunkte werden normalisiert (HTML/Entities bereinigt, ASCII-`$`→`ß`,
Länderkürzel aus Tags extrahiert, beschädigte Zahlen repariert) und über
`dedup_key = Kategorie:lon(4 Dez.):lat(4 Dez.)` (~11 m) zusammengeführt. Der informativste
Name/Beschreibung wird behalten; jede Quelle bleibt als Herkunft erhalten.
Near-Dups (≤ 25 m, anderer Key) werden zur Review markiert statt blind gemerged.

**Länderzuordnung (offline):** POIs ohne Land (z. B. internationale Sammel-Dateien) werden per
Point-in-Polygon gegen `assets/countries-50m.geojson` (Natural Earth 50m, gemeinfrei) einem Land
zugeordnet, mit BBox-Vorfilter, MultiPolygon- und Loch-Behandlung. Bestehende Länder (aus Tags)
bleiben unangetastet. Auslösung per CLI `assign-countries`, API `POST /api/assign-countries` oder
Sidebar-Button „🌍 Länder per Koordinaten zuordnen". Wenige Randfälle (Insel-/Nahost-Punkte mit
ISO `-99`, Meeres-/BBox-Artefakte) bleiben ohne Land.

## Unterstützte Importformate

GeoJSON, KML, CSV/ASC/TXT (flexible Delimiter-/Header-/Spalten-Erkennung, BOM, latin1-Fallback),
Sygic **UPI/RUPI** (binär, reverse-engineered), TomTom **OV2** (plain Baum-/Punkt-Records).

## Bekannte Grenzen / Entscheidungen

- **Verschlüsselte Hersteller-OV2** (ältere kommerzielle Speedcam-Pakete) sind pro-Datei
  XOR-verschlüsselt (kein wiederholender Key) → Status `encrypted`, nicht importiert.
  Offene Alternativen: freie UPI-Pakete und OSM-Refresh.
- **App-Installationen und proprietäre Karten-DBs** (z. B. Sygic `.poi`) sind keine POI-Listen
  → katalogisiert als `app-resource`/`proprietary`, nicht importiert.
- **App-Configs und fehlerhafte Konvertierungen** werden als `app-config`/`broken` katalogisiert,
  nicht importiert.
- **POIs ohne Länder-Tag** (internationale Sammel-Dateien) werden per `assign-countries`
  (offline Point-in-Polygon) den passenden Ländern zugeordnet; wenige Randfälle
  (Insel-/Nahost-Punkte mit ISO `-99`, Meeres-/BBox-Artefakte) bleiben „Ohne Land".
- **Overpass-Verfügbarkeit:** Einige öffentliche Instanzen sind überlastet, gesperrt oder
  regional begrenzt. Der Importer probiert mehrere Endpoints mit Retry und meldet Fehler klar;
  eigenen Endpoint setzen oder später erneut versuchen. Frische Daten gehen alternativ immer
  per Datei-Import.
- **Performance:** Ein Vollindex auf `poi(deleted)` entartet bei Massen-Inserts zu O(n²); daher partieller
  Index `WHERE deleted=1`. Import läuft dadurch in ~4 s statt ~6 min.

## Lizenzmodell / Attribution

**Code: MIT** (siehe `LICENSE`). Gewähltes Modell, weil es maximal permissiv ist:
**jeder darf nutzen, ändern, weitergeben und auch kommerziell/finanziell verwerten**
(inkl. Verkauf, SaaS, Einbau in Produkte) – einzige Pflicht: Copyright- und Lizenzvermerk
beibehalten; keine Gewährleistung. Kein Copyleft, keine Rücklizenzierung nötig.
*(Alternative wäre Apache-2.0 mit explizitem Patent-Grant; für dieses Projekt wurde MIT
gewählt, da einfacher und ebenfalls kommerziell frei.)*

**Daten / Assets (nicht Teil der Code-Lizenz):**

| Bestandteil | Lizenz | Kommerziell nutzbar? |
|---|---|---|
| Beispiel-POIs `examples/` + Screenshots `docs/screenshots/` | CC0 | ja, ohne Pflicht |
| Natural-Earth-Grenzen `assets/` | Public Domain | ja |
| OSM-Daten (via OSM-Refresh) | ODbL | ja, mit Attribution + Share-Alike für abgeleitete DB |
| Eigene/importierte Quelldaten | Lizenz der jeweiligen Quelle | je Quelle prüfen |

OSM-Attribution (**© OpenStreetMap-Mitwirkende, ODbL**,
https://www.openstreetmap.org/copyright) wird in UI-Fußzeile und `meta.attribution` geführt.
Konsolidierte Eigendaten verbleiben beim jeweiligen Urheber; das Repo enthält keine privaten
Quelldaten (`data/` ist git-ignoriert).
