# Erweitern – Navigation Atlas

Architektur & Andockstellen, um neue Formate, Kategorien oder Funktionen ergänzt werden
können, ohne den Kern anzufassen. Bewusst schlank: **kein Build-Schritt, keine npm-Deps**.

## Modul-Landkarte (`src/`)

| Datei | Verantwortung |
|---|---|
| `types.ts` | Kategorien (`CATEGORIES`), Labels, Typen (`RawPoint`, `ParseResult`, …) |
| `db.ts` | SQLite-Schema, Verbindung, Transaktionen (`tx`), Meta/Log |
| `normalize.ts` | Textbereinigung, Länder-/Kategorie-Erkennung, `dedupKey`, Distanz, Reparatur |
| `parse/*.ts` | Ein Parser je Format; `parse/index.ts` = Dispatch nach Endung/Inhalt |
| `ingest.ts` | Katalog (`source`), Merge (`mergePoint`/`makeCtx`), Near-Dups, Bulk-Merge |
| `country-assign.ts` | Offline-Länderzuordnung (Point-in-Polygon) |
| `osm.ts` | Overpass-Abfragen, Endpoint-Fallback, Mapping nach `RawPoint` |
| `export.ts` | Ein Writer je Format; `exportPois()` = Dispatch |
| `server.ts` | HTTP + JSON-API + Static; Auth/Host/Port via Env |
| `cli.ts` | Befehle (ingest/serve/osm/export/merge-dups/assign-countries/seed-examples) |
| `public/app.js` | Frontend (Vanilla JS + Leaflet), kein Framework |

## Neues Import-Format hinzufügen

1. `src/parse/meinformat.ts` mit `export function parseMeinformat(text|buf): ParseResult`
   (`{ points: RawPoint[], warnings: string[] }`). `RawPoint` = `{lon,lat,name,description,category?,country?,extra?,note?}`.
2. In `parse/index.ts` im `parseByExtension`-Switch eine Endung ergänzen.
3. Fertig – Import/UI/API nutzen es automatisch. Optional Profil (Kategorie/Land/CSV-Layout)
   in `ingest.ts` `profileFor`/`csvOverrideFor`.

## Neues Export-Format hinzufügen

1. In `export.ts` `toMeinformat(pois: ExportPoi[]): string|Buffer` schreiben.
2. `EXPORT_FORMATS` + `FORMAT_LABEL` + `exportPois`-Switch ergänzen.
3. UI-Export-Dialog zeigt es automatisch (liest `stats.exportFormats`).

## Neue Kategorie

1. `types.ts`: `CATEGORIES` + `CATEGORY_LABEL` ergänzen.
2. `normalize.ts`: `CAT_KEYWORDS` (Erkennung) und ggf. `CAT_COLOR` in `public/app.js`.
3. `osm.ts` `statementsFor`/`osmCategory` falls OSM-Quelle gewünscht.

## Merge-/Duplikat-Logik anpassen

- Exakte Dubletten: `dedupKey` in `normalize.ts` (aktuell Kategorie+lon/lat 4 Dez.).
- Near-Dups: `detectNearDups` (Schwellwert `thresholdM`, Gitter `cell`).
- Bulk: `bulkMergeNearDups` (Kettenauflösung, Soft-Delete).

## Frontend erweitern

`public/app.js` ist ein ES-Modul ohne Build. Neue UI = Funktion + `openModal(...)` oder
DOM-Append; API-Aufrufe über `api(path, opts)`. Styles in `public/app.css`.

## Konventionen

- TypeScript **erasable-only** (keine Enums/Namespaces/Parameter-Properties) → läuft direkt
  mit Node (`--experimental-strip-types` bzw. ≥23.6 ohne Flag).
- Imports mit `.ts`-Endung; `import type` für reine Typen.
- SQL nur als Prepared Statements; String-Literale in SQL mit **einfachen** Quotes.
- Keine stillen Scope-Ausweitungen: neue Formate/Kategorien sind additive Änderungen.
