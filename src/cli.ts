import { writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { openDb, now, tx, ATLAS_ROOT, DATA_DIR } from './db.ts';
import { ingest, bulkMergeNearDups, makeCtx, mergePoint } from './ingest.ts';
import { parseByExtension } from './parse/index.ts';
import { assignCountries } from './country-assign.ts';
import { startServer } from './server.ts';
import { osmRefresh, type OsmCategory } from './osm.ts';
import { exportPois, EXPORT_FORMATS, type ExportFormat } from './export.ts';
import { CATEGORY_LABEL, type Category } from './types.ts';
import { displayName } from './normalize.ts';

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of argv) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
    else if (a.startsWith('--')) out[a.slice(2)] = 'true';
  }
  return out;
}

function printStats(db: ReturnType<typeof openDb>): void {
  const total = (db.prepare('SELECT COUNT(*) c FROM poi WHERE deleted=0').get() as any).c;
  const sources = (db.prepare('SELECT COUNT(*) c FROM source').get() as any).c;
  const ps = (db.prepare('SELECT COUNT(*) c FROM poi_source').get() as any).c;
  const nd = (db.prepare(`SELECT COUNT(*) c FROM near_dup WHERE status='open'`).get() as any).c;
  console.log(`\nPOIs (kanonisch): ${total}   Quell-Dateien: ${sources}   Provenienz-Links: ${ps}   Near-Duplikate: ${nd}`);
  console.log('\nNach Kategorie:');
  for (const r of db.prepare('SELECT category, COUNT(*) c FROM poi WHERE deleted=0 GROUP BY category ORDER BY c DESC').all() as any[]) {
    console.log(`  ${CATEGORY_LABEL[r.category as Category] ?? r.category}: ${r.c}`);
  }
  console.log('\nNach Land (Top 15):');
  for (const r of db.prepare(`SELECT COALESCE(country,'?') co, COUNT(*) c FROM poi WHERE deleted=0 GROUP BY country ORDER BY c DESC LIMIT 15`).all() as any[]) {
    console.log(`  ${r.co}: ${r.c}`);
  }
  console.log('\nDatei-Status:');
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM source GROUP BY status ORDER BY c DESC').all() as any[]) {
    console.log(`  ${r.status}: ${r.c}`);
  }
}

const cmd = process.argv[2] ?? 'help';
const args = parseArgs(process.argv.slice(3));

if (cmd === 'serve') {
  startServer(args.port ? Number(args.port) : undefined);
} else if (cmd === 'stop') {
  const port = Number(args.port ?? process.env.PORT ?? 8787);
  const pidFile = join(DATA_DIR, 'server.pid');
  const alive = (p: number) => { try { process.kill(p, 0); return true; } catch { return false; } };
  let pids: number[] = [];
  if (existsSync(pidFile)) {
    const p = Number(readFileSync(pidFile, 'utf8').trim());
    if (p && alive(p)) pids = [p];
  }
  if (!pids.length) {
    try {
      pids = execSync(`lsof -ti :${port}`, { encoding: 'utf8' }).trim().split('\n').map(Number).filter((n) => n && alive(n));
    } catch { /* kein Listener */ }
  }
  if (!pids.length) {
    console.log(`Kein laufender Server auf Port ${port} gefunden.`);
  } else {
    for (const p of pids) { try { process.kill(p, 'SIGTERM'); } catch { /* ignore */ } }
    try { unlinkSync(pidFile); } catch { /* ignore */ }
    console.log(`Server gestoppt (PID ${pids.join(', ')}) auf Port ${port}.`);
  }
} else if (cmd === 'ingest') {
  const db = openDb();
  try {
    console.log('Starte Import + Konsolidierung …');
    const t0 = Date.now();
    const s = ingest(db);
    console.log(`\nFertig in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
    console.log(`Dateien: ${s.files}, importiert: ${s.imported}, Rohpunkte: ${s.points}, neu: ${s.created}, zusammengeführt: ${s.merged}, Near-Dups: ${s.nearDups}`);
    if (s.warnings.length) {
      console.log(`\nWarnungen (${s.warnings.length}):`);
      for (const w of s.warnings.slice(0, 40)) console.log('  - ' + w);
    }
    printStats(db);
  } finally {
    db.close();
  }
} else if (cmd === 'merge-dups') {
  const db = openDb();
  try {
    const r = bulkMergeNearDups(db);
    console.log(`Duplikate zusammengeführt: ${r.pairs} Paare verarbeitet, ${r.dropped} POIs gemerged (soft-delete), ${r.remaining} offen.`);
    const total = (db.prepare('SELECT COUNT(*) c FROM poi WHERE deleted=0').get() as any).c;
    console.log(`Kanonische POIs jetzt: ${total}`);
  } finally {
    db.close();
  }
} else if (cmd === 'assign-countries') {
  const db = openDb();
  try {
    const s = assignCountries(db);
    console.log(`Länderzuordnung: ${s.considered} POIs ohne Land geprüft, ${s.assigned} zugeordnet, ${s.unmatched} ohne Treffer.`);
    console.log('Top-Länder:', s.byCountry.slice(0, 20).map((c) => `${c.country}:${c.count}`).join(', '));
  } finally {
    db.close();
  }
} else if (cmd === 'seed-examples') {
  const db = openDb();
  try {
    const file = join(ATLAS_ROOT, 'examples', 'sample-pois.geojson');
    const buf = readFileSync(file);
    const { result, format } = parseByExtension('sample-pois.geojson', buf);
    const stats = { merged: 0, created: 0 };
    const ts = now();
    const info = db.prepare(
      'INSERT INTO source(path, top_dir, kind, format, size, sha256, mtime, status, note, record_count, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).run('examples/sample-pois.geojson', 'Examples', 'data', format, buf.length, '', ts, 'imported', 'CC0-Beispieldaten (frei nutzbar)', result.points.length, ts);
    const ctx = makeCtx(db, Number(info.lastInsertRowid), stats);
    tx(db, () => {
      for (const p of result.points) mergePoint(ctx, p, {});
    });
    console.log(`Beispiel-POIs geladen: ${result.points.length} gelesen, ${stats.created} neu, ${stats.merged} zusammengeführt.`);
    console.log('Starte die UI mit: node src/cli.ts serve');
  } finally {
    db.close();
  }
} else if (cmd === 'stats') {
  const db = openDb();
  try {
    printStats(db);
  } finally {
    db.close();
  }
} else if (cmd === 'osm') {
  const db = openDb();
  (async () => {
    try {
      const countries = args.countries ? args.countries.split(',').map((s) => s.trim().toUpperCase()) : undefined;
      const categories = args.categories ? (args.categories.split(',').map((s) => s.trim()) as OsmCategory[]) : undefined;
      const endpoints = args.endpoint ? [args.endpoint] : undefined;
      const summary = await osmRefresh(db, { countries, categories, endpoints, onProgress: (m) => console.log(m) });
      console.log('\nOSM-Zusammenfassung:', JSON.stringify(summary, null, 2));
    } finally {
      db.close();
    }
  })();
} else if (cmd === 'export') {
  const db = openDb();
  try {
    const format = (args.format ?? 'geojson') as ExportFormat;
    if (!EXPORT_FORMATS.includes(format)) {
      console.error('Unbekanntes Format. Verfügbar:', EXPORT_FORMATS.join(', '));
      process.exit(1);
    }
    const clauses = ['deleted=0'];
    const a: any[] = [];
    if (args.category) { clauses.push('category=?'); a.push(args.category); }
    if (args.country) { clauses.push('country=?'); a.push(args.country.toUpperCase()); }
    if (args.q) { clauses.push('(name LIKE ? OR description LIKE ?)'); a.push(`%${args.q}%`, `%${args.q}%`); }
    const rows = db.prepare(`SELECT name, description, category, country, lon, lat FROM poi WHERE ${clauses.join(' AND ')} ORDER BY name`).all(...a) as any[];
    const pois = rows.map((r) => ({ name: r.name, description: r.description, category: r.category, country: r.country, lon: r.lon, lat: r.lat }));
    const { body, ext } = exportPois(format, pois, args.excel === 'true');
    const out = args.out ?? `atlas-export.${ext}`;
    writeFileSync(out, body);
    console.log(`${pois.length} POIs nach ${out} exportiert (Format: ${format}).`);
  } finally {
    db.close();
  }
} else {
  console.log(`Navigation Atlas – Befehle:
  node src/cli.ts ingest                          Alle Quelldateien katalogisieren + importieren + konsolidieren
  node src/cli.ts stats                           Statistiken anzeigen
  node src/cli.ts serve [--port=8787]             WebUI starten (http://127.0.0.1:8787)
  node src/cli.ts stop [--port=8787]              Laufenden Server stoppen (PID-File/Port)
  node src/cli.ts osm [--countries=DE,TR] [--categories=mosque,speedcam,redlight] [--endpoint=URL]
  node src/cli.ts merge-dups                      Alle offenen Duplikat-Vorschläge zusammenführen
  node src/cli.ts assign-countries                POIs ohne Land per Koordinaten einem Land zuordnen
  node src/cli.ts export --format=geojson [--category=mosque] [--country=DE] [--q=Suche] [--out=datei]
`);
}
