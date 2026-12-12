# Installation & Betrieb – Navigation Atlas

Schritt-für-Schritt für **lokale App**, **eigenen Web-Server** und **Docker**.
Voraussetzung überall: **Node.js ≥ 22.6** (empfohlen ≥ 24). Keine npm-Dependencies nötig
(`node:sqlite` + natives TypeScript sind eingebaut). Nur die Karte im Browser braucht
Internet (OSM-Kacheln + Leaflet-CDN).

---

## 1) Lokale App (einfachste Nutzung)

### macOS – Doppelklick
1. Ordner `atlas/` an einen beliebigen Ort kopieren (z. B. `~/Apps/navigation-atlas`).
2. **`start.command` doppelklicken.** (Beim ersten Mal: Rechtsklick → Öffnen, falls
   macOS blockiert; oder `chmod +x start.command`.)
3. Browser öffnet automatisch **http://127.0.0.1:8787**. Fenster schließen = Server aus.

### Windows – Doppelklick
1. Node.js installieren (nodejs.org, LTS).
2. **`start.bat` doppelklicken.** Browser öffnet http://127.0.0.1:8787.

### Linux / macOS – Terminal
```bash
cd atlas
./start.sh                 # oder: node src/cli.ts serve
```

### Beim ersten Start (Demo ohne private Daten)
```bash
node src/cli.ts seed-examples   # lädt frei nutzbare Beispiel-POIs
node src/cli.ts serve
```
Eigene Daten danach per UI **Import** oder **OSM-Refresh**.

---

## 2) Eigener Web-Server (Internet)

### Variante A: Docker (empfohlen, am einfachsten)
```bash
cd atlas
docker compose up -d --build
```
- Läuft auf **Port 8787**, Daten persistent im Volume `atlas-data`.
- Öffentlich erreichbar machen: siehe „Reverse Proxy + TLS" unten.
- **Auth aktivieren** (dringend empfohlen bei öffentlichem Betrieb): in
  `docker-compose.yml` die Zeile `ATLAS_AUTH: "benutzer:passwort"` einkommentieren,
  dann `docker compose up -d`. Browser fragt einmalig nach Zugangsdaten.

Logs / Stop / Update:
```bash
docker compose logs -f
docker compose down
docker compose up -d --build   # nach Code-Update
```

### Variante B: Node direkt + systemd (ohne Docker)
```bash
# auf dem Server, Node >= 24 installiert
sudo mkdir -p /opt/navigation-atlas && sudo cp -r atlas/* /opt/navigation-atlas/
sudo useradd -r -s /usr/sbin/nologin atlas || true
sudo mkdir -p /var/lib/navigation-atlas && sudo chown atlas:atlas /var/lib/navigation-atlas
```
`/etc/systemd/system/navigation-atlas.service`:
```ini
[Unit]
Description=Navigation Atlas
After=network.target

[Service]
User=atlas
WorkingDirectory=/opt/navigation-atlas
Environment=ATLAS_HOST=127.0.0.1
Environment=PORT=8787
Environment=ATLAS_DATA_DIR=/var/lib/navigation-atlas
Environment=ATLAS_AUTH=benutzer:passwort
ExecStart=/usr/bin/node --experimental-strip-types src/cli.ts serve
Restart=on-failure

[Install]
WantedBy=multi-user.target
```
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now navigation-atlas
```
(`ATLAS_HOST=127.0.0.1` + Reverse Proxy unten; nur direkt öffentlich wenn
`ATLAS_HOST=0.0.0.0` **und** `ATLAS_AUTH` gesetzt.)

### Reverse Proxy + TLS (nginx, beide Varianten)
`/etc/nginx/sites-available/atlas`:
```nginx
server {
  listen 80;
  server_name atlas.example.de;
  return 301 https://$host$request_uri;
}
server {
  listen 443 ssl;
  server_name atlas.example.de;
  ssl_certificate     /etc/letsencrypt/live/atlas.example.de/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/atlas.example.de/privkey.pem;

  client_max_body_size 64m;           # für Datei-Import
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/atlas /etc/nginx/sites-enabled/
sudo certbot --nginx -d atlas.example.de   # TLS-Zertifikat
sudo nginx -t && sudo systemctl reload nginx
```

---

## 3) Konfiguration (Umgebungsvariablen)

| Variable | Default | Zweck |
|---|---|---|
| `PORT` | `8787` | HTTP-Port |
| `ATLAS_HOST` | `127.0.0.1` | Bind-Adresse; `0.0.0.0` für Server/Docker |
| `ATLAS_AUTH` | *(leer)* | `benutzer:passwort` → Basic-Auth für UI+API |
| `ATLAS_DATA_DIR` | `atlas/data` | Verzeichnis der SQLite-DB (Backup/Volume) |

**Sicherheit:** Ohne `ATLAS_AUTH` ist die UI+API offen – nur lokal (`127.0.0.1`) oder
hinter Proxy mit eigener Auth betreiben. Öffentlich immer `ATLAS_AUTH` setzen.

---

## 4) Backup & Update

- **Backup:** einfach die DB-Datei kopieren (bei WAL ggf. `-shm`/`-wal` mit):
  `cp $ATLAS_DATA_DIR/atlas.db* /pfad/zum/backup/`. Oder Volume sichern (Docker).
- **Update:** Code aktualisieren (git pull / neue Kopie), dann Server neu starten
  (`systemctl restart navigation-atlas` bzw. `docker compose up -d --build`).
  Das Schema wird beim Start automatisch angelegt/erweitert (`meta.schema_version`).
- **Daten migrieren:** DB-Datei in das neue `ATLAS_DATA_DIR` legen – fertig.

---

## 5) Schnellreferenz CLI

```bash
node src/cli.ts ingest            # Quellen importieren+konsolidieren (falls Dateien vorhanden)
node src/cli.ts seed-examples     # CC0-Beispiele laden (Demo)
node src/cli.ts serve             # WebUI
node src/cli.ts stats             # Kennzahlen
node src/cli.ts merge-dups        # Duplikate zusammenführen
node src/cli.ts assign-countries  # Länder per Koordinaten zuordnen
node src/cli.ts osm --countries=DE,TR --categories=mosque,speedcam
node src/cli.ts export --format=geojson --out=export.geojson
```

Weiterführend: [README.md](README.md) (Überblick/Datenmodell), [EXTENDING.md](EXTENDING.md) (Erweitern).
