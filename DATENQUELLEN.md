# Freie, nutzbare Datenquellen & Alternativen

Kuratierte Liste **frei zugänglicher, lizenzrechtlich nutzbarer** Quellen für Navigation
Atlas – mit Lizenz, Inhalt und Import-Weg. Ergänzt die mitgelieferten CC0-Beispiele
(`examples/`). Nicht-freie Quellen sind unten explizit markiert.

## Direkt nutzbar (Import in Atlas vorhanden)

| Quelle | Lizenz | Inhalt | Import-Weg |
|---|---|---|---|
| **OpenStreetMap / Overpass** | ODbL (Attribution) | Moscheen, Blitzer (`highway=speed_camera`), Rotlicht, Grenzübergänge (`barrier=border_control`), Gräber (`historic=tomb`) – aktuell, weltweit | eingebaut: UI **OSM-Refresh** / `cli osm` |
| **Wikidata (SPARQL)** | CC0 | Moscheen (Q32815), Mausoleen/Gräber, Wahrzeichen mit Koordinaten + Metadaten | SPARQL → GeoJSON/CSV exportieren → UI-Import |
| **GeoNames** (`allCountries`/`cities`) | CC-BY 4.0 | Orte/Plätze worldwide mit Koordinaten, Tab-delimited | Download → UI-Import (CSV/Tab wird erkannt) |
| **Natural Earth** | Public Domain | Ländergrenzen/Admin (schon in `assets/` für Länderzuordnung), Orte, Straßen | GeoJSON/CSV → Import; Grenzen schon integriert |
| **Eigene CC0-Beispiele** | CC0 | 21 Demo-POIs über alle Kategorien | `cli seed-examples` |

## Nutzbar mit Konvertierung (Offline-Bulk)

| Quelle | Lizenz | Inhalt | Weg |
|---|---|---|---|
| **Geofabrik-Extrakte** (`.osm.pbf`, je Land/Region) | ODbL | kompletter OSM-Bestand offline, inkl. aller POI-Kategorien | mit `osmium`/`osmconvert` nach GeoJSON/CSV filtern → Import |
| **BBBike-Extract** (frei wählbarer Ausschnitt) | ODbL | OSM-Ausschnitt als GeoJSON/CSV/shp | Extract-Service → Import |
| **OpenAddresses** | div. offen (CC-BY / Gov-open) | Adresspunkte worldwide | CSV → Import (als Basis/Geocoding, weniger POI) |
| **Behörden-Open-Data** (z. B. OS Open Names UK OGL, IGN/BAN FR, BKG DE dl-de/by-2.0, basemap.at CC-BY) | offen, je Land | Namen/Adressen/Basis-Geometrien | CSV/GeoJSON → Import |

## Technik-Alternativen (interessant, umsetzbar)

- **Desktop-App:** Tauri (schlank, Rust) oder Electron (schwergewichtig) als Hülle um die
  Web-UI → native Fenster/App-Icon. Die Launcher (`start.*`) sind die leichteste Stufe.
- **Karte offline / vektor:** MapLibre GL + selbst gehostete Vektor-Tiles oder MBTiles
  (Offline-Karten) statt Leaflet-Raster-CDN; nützlich ohne Internet.
- **Volltextsuche:** SQLite **FTS5** statt `LIKE` für schnellere/feinere Suche (additiv).
- **Analyse/Export:** DuckDB/Parquet für Auswertungen über die SQLite-DB (optional).
- **Humanizer präziser:** `spaCy` + deutsches Modell installieren → `--precise`-Modus des
  humanizer-de wird aktiv (aktuell BASE_ONLY). LanguageTool/Hunspell optional für Lektorat.

## NICHT frei nutzbar / Lizenz unklar (Vorsicht)

- **POIplaza**, **blitzer.de**, kommerzielle Blitzer-/Moschee-Listen: Lizenz unklar oder
  restriktiv – nicht ohne Prüfung weiterveröffentlichen.
- **TomTom-offizielle Speedcam-OV2:** verschlüsselt + proprietär; nicht extrahierbar/Weitergabe unklar.
- **Sygic `.poi`-Karten-DBs / App-Installationen:** proprietär.
- **Diyanet-/Moschee-Verzeichnis-Scrapes:** Lizenz je Seite prüfen, nicht pauschal frei.

## Attribution-Pflichten

- OSM/Geofabrik/BBBike: **© OpenStreetMap-Mitwirkende, ODbL** (in UI-Fußzeile + `meta.attribution`).
- GeoNames: CC-BY (Namensnennung). Wikidata: CC0. Natural Earth: public domain.
- Beim öffentlichen Posten/Repo: Lizenz-Hinweise beilegen (siehe `LICENSE`).
