# Beispiel-POIs (frei nutzbar)

Diese Beispieldaten sind **CC0** (approximate Koordinaten öffentlicher Wahrzeichen,
selbst zusammengestellt). Sie dienen als **Demo für das GitHub-Projekt**, damit eine
frische Installation ohne private Daten sofort etwas anzeigt.

- `sample-pois.geojson` – 21 POIs über alle Kategorien (Moschee, Grab, Grenzübergang,
  Blitzer, Rotlicht), mit `category`/`country` in den Properties.
- `sample-pois.csv` – dieselben Daten als CSV (zeigt den CSV-Import).

Screenshots einer mit diesen Beispielen befüllten Instanz: **`../docs/screenshots/`**
(CC0, keine privaten Bestände) – im README verlinkt.

## Laden

```bash
node src/cli.ts seed-examples   # lädt sample-pois.geojson in die DB
node src/cli.ts serve           # UI öffnen
```

## Eigene / aktuelle Daten statt Beispiele

- Per UI **Import** (Drag & Drop) oder `POST /api/import`.
- Per **OSM-Refresh** (UI oder `node src/cli.ts osm …`) für aktuelle, frei zugängliche
  POIs aus OpenStreetMap (**ODbL**, Attribution beachten).
- Die Beispiele können danach gelöscht oder behalten werden; sie sind als Quelle
  `examples/sample-pois.geojson` in der Provenienz markiert.

> Die Beispielkoordinaten sind Näherungswerte öffentlicher Fakten und bewusst klein
> gehalten. Für produktive Nutzung echte Quellen (OSM/ eigene Dateien) verwenden.
