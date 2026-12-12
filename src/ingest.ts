import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import type { Category, RawPoint, SourceStatus } from './types.ts';
import { openDb, now, tx, logChange, ATLAS_ROOT } from './db.ts';
import { parseByExtension, decodeText } from './parse/index.ts';
import type { CsvLayout } from './parse/csv.ts';
import {
  cleanText, extractCountry, inferCategory, dedupKey, distanceM,
  pickBestName, validCoord, normalizeCountry,
} from './normalize.ts';

export const SOURCE_ROOT = join(ATLAS_ROOT, '..');

export interface Profile {
  category?: Category;
  country?: string;
  csv?: Partial<CsvLayout>;
}

interface Classification {
  status: SourceStatus;
  kind: string;
  note: string;
  importable: boolean;
  profile: Profile;
}

const APP_DIRS = [
  'Sygic 16.2.8/',
  'Harita.18.0.2/',
  'Verschiedene Dateien/Sygic 17.2.1/',
  'Camiler/SygicRupiConvertor/',
];
const APP_ARCHIVES = new Set([
  'Verschiedene Dateien/Sygic 17.2.1.zip',
  'Camiler/SygicRupiConvertor.zip',
]);
const DATA_EXT = new Set(['.geojson', '.kml', '.csv', '.asc', '.upi', '.rupi', '.ov2', '.txt', '.json']);
const MEDIA_EXT = new Set(['.bmp', '.jpg', '.jpeg', '.png', '.gif', '.ogg', '.wav', '.mp3', '.ttf', '.txf']);
const NOTES_RE = /(notes|oku|install|kurulum|log|version|readme|how to)/i;

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function mosqueProfile(country?: string): Profile {
  return { category: 'mosque', country };
}

// Kategorie/Land/CSV-Layout aus Pfad + Dateiname ableiten (bekannte Datensätze).
function profileFor(rel: string, name: string): Profile {
  const n = name.toLowerCase();
  const r = rel.toLowerCase();
  // Speedcams (Land aus Dateipräfix: D-, TR-, A-, GR-, HR-, NL-, SLO-, SRB-, INT-)
  const scCountry = normalizeCountry((n.match(/^([a-z]{2,4})-/) ?? [])[1] ?? '');
  if (/redlightandspeedcam/.test(n)) return { category: 'redlight', country: scCountry };
  if (/redlight/.test(n)) return { category: 'redlight', country: scCountry };
  if (/mobilespeedcam/.test(n)) return { category: 'speedcam_mobile', country: scCountry };
  if (/fixspeedcam|speedcam|blitzer|safety_cam|radar|autovelox|flitspaal|fartkamera|fartsboks|kamerat/.test(n))
    return { category: 'speedcam_fixed', country: scCountry };
  // Evliya / Gräber
  if (/evliya|kabir/.test(r)) return { category: 'tomb', country: 'TR' };
  // Grenzübergänge
  if (/grenz|border/.test(r)) return { category: 'border_crossing' };
  // Moscheen nach Datei/Ordner (Haystack aus Name + Pfad, damit auch ZIP-Mitglieder
  // und Ordnerkontext wie holland.zip / Camiler/ erkannt werden).
  const hay = n + ' ' + r;
  if (/tr-mosque|tr_cami/.test(hay)) return mosqueProfile('TR');
  if (/d-mosquemoschee|camiler_de|convertcsv/.test(hay)) return mosqueProfile('DE');
  if (/bg-mosque|bulgar/.test(hay)) return mosqueProfile('BG');
  if (/f-mosque|fr_cami|fr_ita/.test(hay)) return mosqueProfile('FR');
  if (/nl_cami|nl-cami|holland|kurs_nl/.test(hay)) return mosqueProfile('NL');
  if (/ingiltere|england/.test(hay)) return mosqueProfile('GB');
  if (/polanya/.test(hay)) return mosqueProfile('PL');
  if (/kanada/.test(hay)) return mosqueProfile('CA');
  if (/kibris/.test(hay)) return mosqueProfile('CY');
  if (/amewrika|amerika/.test(hay)) return mosqueProfile('US');
  if (/moschesuche|garaveli|d camii|ok-moscheesuche/.test(hay)) return mosqueProfile('CH');
  if (/camiler_eu|camiler_avrupa|camiler\b/.test(hay)) return mosqueProfile();
  if (/moschee|mosque|cami|camiler|dzamija|points\.csv|doc\.kml|map\.geojson|test\.geojson/.test(hay))
    return mosqueProfile();
  return {};
}

// CSV-Sonderlayouts (headerlose / abweichende Spaltenreihenfolge).
function csvOverrideFor(name: string): Partial<CsvLayout> | undefined {
  const n = name.toLowerCase();
  if (n === 'camiler_6033.csv' || n === 'camiler6033.csv')
    return { delimiter: ';', header: false, lat: 0, lon: 1, name: 2 };
  if (n === 'kanada.txt') return { header: false, lat: 0, lon: 1, name: 5 };
  // evliyalar.csv: Header ist vertauscht beschriftet ("latit" enthält tatsächlich Lon).
  if (n === 'evliyalar.csv') return { header: true, lon: 0, lat: 1, name: 3 };
  return undefined;
}

function classify(rel: string, name: string, ext: string, size: number): Classification {
  const profile = profileFor(rel, name);
  const r = rel.toLowerCase();
  const n = name.toLowerCase();

  if (name === '.DS_Store' || name === 'Thumbs.db' || ext === '.nomedia')
    return { status: 'system', kind: 'system', note: 'Systemdatei', importable: false, profile };

  if (APP_DIRS.some((d) => rel.startsWith(d)) || APP_ARCHIVES.has(rel)) {
    if (ext === '.poi') return { status: 'proprietary', kind: 'app', note: 'Sygic Karten-POI-Datenbank (proprietär)', importable: false, profile };
    return { status: 'app-resource', kind: 'app', note: 'App-Installation/Ressource (keine POI-Daten)', importable: false, profile };
  }
  if (ext === '.poi') return { status: 'proprietary', kind: 'app', note: 'Sygic Karten-POI-Datenbank (proprietär)', importable: false, profile };

  if (['.exe', '.dll', '.bat'].includes(ext))
    return { status: 'tool', kind: 'tool', note: 'Windows-Tool (nicht ausführbar auf macOS)', importable: false, profile };
  if (ext === '.pdf') return { status: 'document', kind: 'document', note: 'Dokument', importable: false, profile };
  if (ext === '.url') return { status: 'notes', kind: 'document', note: 'Web-Link', importable: false, profile };
  if (ext === '.rar')
    return { status: 'skipped', kind: 'archive', note: 'RAR: enthält verschlüsselte TomTom-Premium-OV2 (Duplikat zu Speedcams/Premium)', importable: false, profile };

  if (n === 'ehli.json' || n === 'ehli_org.json' || n === 'purchases.json')
    return { status: 'app-config', kind: 'config', note: 'App-Konfiguration (keine Geodaten)', importable: false, profile };
  if (n === 'camiler.json')
    return { status: 'broken', kind: 'data', note: 'Fehlerhafte CSV→JSON-Konvertierung; Original: D-MosqueMoschee.csv', importable: false, profile };
  if (n === 'ingiltere1.csv')
    return { status: 'broken', kind: 'data', note: 'Falsch escaped (doppelte Quotes); saubere Variante: ingiltere.csv', importable: false, profile };

  if (ext === '.ver') return { status: 'notes', kind: 'metadata', note: 'POIplaza Versions-/BBox-Metadaten', importable: false, profile };
  if (ext === '.txt' && NOTES_RE.test(n))
    return { status: 'notes', kind: 'notes', note: 'Hinweis-/Log-Datei', importable: false, profile };
  if (MEDIA_EXT.has(ext)) return { status: 'media', kind: 'media', note: 'Icon/Sound/Schrift (Medien)', importable: false, profile };

  // TomTom-Speedcam-OV2 (verschlüsselt) vs. Moschee-OV2 (plain).
  if (ext === '.ov2') {
    if (/speedcams[/\\](fixed|premium)/i.test(rel))
      return { status: 'encrypted', kind: 'data', note: 'TomTom-Speedcam-OV2 pro-Datei verschlüsselt (Stand 2016); Alternative: Sygic-UPI 2017 / OSM', importable: false, profile };
    return { status: 'imported', kind: 'data', note: '', importable: true, profile };
  }

  if (ext === '.zip') return { status: 'imported', kind: 'archive', note: 'Archiv (Mitglieder werden geprüft)', importable: true, profile };

  if (DATA_EXT.has(ext)) {
    return { status: 'imported', kind: 'data', note: '', importable: true, profile };
  }
  if (['.ini', '.lang', '.pak', '.index', '.skin', '.psh', '.vsh', '.eula', '.dat', '.mftc', '.defi', '.sh', '.xml', '.hmp', '.fts', '.nhs', '.lma', '.cry', '.2dc'].includes(ext) || /^\.ne\d$/.test(ext))
    return { status: 'app-resource', kind: 'app', note: 'App-Ressource', importable: false, profile };
  return { status: 'skipped', kind: 'other', note: `Unbekannter Typ ${ext}`, importable: false, profile };
}

function walk(dir: string, base: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (entry === 'atlas' || entry === '.git') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push(relative(base, full));
  }
}

function mergeTags(existing: string | null, extra: Record<string, unknown> | undefined): string | null {
  let base: Record<string, unknown> = {};
  try {
    if (existing) base = JSON.parse(existing);
  } catch { /* ignore */ }
  if (extra) for (const [k, v] of Object.entries(extra)) if (v != null && v !== '' && base[k] == null) base[k] = v;
  return Object.keys(base).length ? JSON.stringify(base) : null;
}

export interface MergeCtx {
  db: DatabaseSync;
  selPoi: any;
  insPoi: any;
  updPoi: any;
  insPs: any;
  sourceId: number;
  stats: { merged: number; created: number };
}

export function mergePoint(ctx: MergeCtx, p: RawPoint, profile: Profile): void {
  const name = cleanText(p.name);
  const description = cleanText(p.description);
  if (!validCoord(p.lon, p.lat)) return;
  // Metadaten-/Junk-Zeilen (z. B. Export-Footer) überspringen.
  if (/^(exported by|https?:\/\/|www\.)/i.test(name)) return;
  const category: Category = p.category ?? profile.category ?? inferCategory(name, description, String(p.extra?.rupi_category ?? '')) ?? 'other';
  const country = p.country ?? extractCountry(name, description) ?? profile.country ?? null;
  const key = dedupKey(category, p.lon, p.lat);
  const existing = ctx.selPoi.get(key) as any;
  const ts = now();
  if (existing) {
    const newName = pickBestName([existing.name, name]);
    const newDesc = pickBestName([existing.description, description]);
    const newCountry = existing.country ?? country;
    const newTags = mergeTags(existing.tags, p.extra);
    ctx.updPoi.run(newName, newDesc, newCountry, newTags, ts, existing.id);
    ctx.insPs.run(existing.id, ctx.sourceId, name, description, p.lon, p.lat, p.extra ? JSON.stringify(p.extra) : null, p.note ?? null);
    ctx.stats.merged++;
  } else {
    const tags = p.extra && Object.keys(p.extra).length ? JSON.stringify(p.extra) : null;
    const info = ctx.insPoi.run(category, name, description, country, p.lon, p.lat, key, tags, ts, ts);
    const poiId = Number(info.lastInsertRowid);
    ctx.insPs.run(poiId, ctx.sourceId, name, description, p.lon, p.lat, p.extra ? JSON.stringify(p.extra) : null, p.note ?? null);
    ctx.stats.created++;
  }
}

export function makeCtx(db: DatabaseSync, sourceId: number, stats: { merged: number; created: number }): MergeCtx {
  return {
    db,
    sourceId,
    stats,
    selPoi: db.prepare('SELECT id, name, description, country, tags FROM poi WHERE dedup_key = ? AND deleted = 0'),
    insPoi: db.prepare('INSERT INTO poi(category, name, description, country, lon, lat, dedup_key, tags, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)'),
    updPoi: db.prepare('UPDATE poi SET name=?, description=?, country=?, tags=?, updated_at=? WHERE id=?'),
    insPs: db.prepare('INSERT INTO poi_source(poi_id, source_id, raw_name, raw_desc, raw_lon, raw_lat, raw_extra, note) VALUES (?,?,?,?,?,?,?,?)'),
  };
}

function importBuffer(
  db: DatabaseSync,
  rel: string,
  name: string,
  buf: Buffer,
  profile: Profile,
  sourceId: number,
  stats: { merged: number; created: number },
): { count: number; warnings: string[] } {
  const csvOverride = csvOverrideFor(name) ?? profile.csv;
  const { result, format } = parseByExtension(name, buf, csvOverride);
  const ctx = makeCtx(db, sourceId, stats);
  tx(db, () => {
    for (const p of result.points) mergePoint(ctx, p, profile);
  });
  db.prepare('UPDATE source SET record_count=?, status=?, note=?, imported_at=?, format=? WHERE id=?').run(
    result.points.length,
    result.points.length ? 'imported' : 'skipped',
    result.warnings.join(' ') || (result.points.length ? '' : 'Keine Punkte erkannt'),
    now(),
    format,
    sourceId,
  );
  return { count: result.points.length, warnings: result.warnings };
}

function listZipMembers(zip: string): string[] {
  try {
    const out = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out.split('\n').map((s) => s.trim()).filter((s) => s && !s.endsWith('/') && !s.startsWith('__MACOSX'));
  } catch {
    return [];
  }
}

function readZipMember(zip: string, member: string): Buffer | null {
  try {
    return execFileSync('unzip', ['-p', zip, member], { maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return null;
  }
}

export interface IngestSummary {
  files: number;
  imported: number;
  points: number;
  created: number;
  merged: number;
  nearDups: number;
  byStatus: Record<string, number>;
  warnings: string[];
}

export function ingest(db: DatabaseSync = openDb(), root: string = SOURCE_ROOT): IngestSummary {
  const T0 = Date.now();
  const files: string[] = [];
  walk(root, root, files);
  files.sort();
  console.error(`[timing] walk: ${Date.now() - T0}ms, ${files.length} Dateien`);

  const stats = { merged: 0, created: 0 };
  const byStatus: Record<string, number> = {};
  const warnings: string[] = [];
  const hashToPath = new Map<string, string>();
  let importedFiles = 0;
  let totalPoints = 0;

  const insSource = db.prepare(
    'INSERT OR IGNORE INTO source(path, top_dir, kind, format, size, sha256, mtime, status, note, record_count, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  );
  const getSource = db.prepare('SELECT id, sha256, status FROM source WHERE path = ?');

  // Phase 1: Katalog + Import extrahierter Dateien.
  const archives: { rel: string; sourceId: number }[] = [];
  tx(db, () => {
    for (const rel of files) {
      const full = join(root, rel);
      const st = statSync(full);
      const name = basename(rel);
      const ext = extname(name).toLowerCase();
      const top = rel.split('/')[0];
      const cls = classify(rel, name, ext, st.size);
      byStatus[cls.status] = (byStatus[cls.status] ?? 0) + 1;

      const isData = cls.importable && cls.kind !== 'archive';
      const isImportZip = ext === '.zip' && cls.importable;
      const buf = isData || isImportZip ? readFileSync(full) : null;
      const hash = buf ? sha256(buf) : '';
      if (hash && isData) hashToPath.set(hash, rel);
      const mtime = st.mtime.toISOString();

      insSource.run(rel, top, cls.kind, '', st.size, hash, mtime, cls.status, cls.note, 0, null);
      const row = getSource.get(rel) as any;
      const sourceId = Number(row.id);

      if (ext === '.zip' && cls.importable) {
        archives.push({ rel, sourceId });
        continue;
      }
      if (isData && buf) {
        const ft = Date.now();
        const { count, warnings: w } = importBuffer(db, rel, name, buf, cls.profile, sourceId, stats);
        const dt = Date.now() - ft;
        if (dt > 800) console.error(`  [langsam] ${rel}: ${dt}ms, ${count} Punkte`);
        totalPoints += count;
        if (count) importedFiles++;
        for (const x of w) warnings.push(`${rel}: ${x}`);
      }
    }
  });
  console.error(`[timing] Phase 1 (Katalog + extrahierte Dateien): ${Date.now() - T0}ms`);

  // Phase 2: Archiv-Mitglieder (nur wenn nicht schon als extrahierte Datei vorhanden).
  for (const { rel, sourceId } of archives) {
    const full = join(root, rel);
    const members = listZipMembers(full);
    let archiveImported = 0;
    let archiveDup = 0;
    for (const member of members) {
      const mname = basename(member);
      const ext = extname(mname).toLowerCase();
      if (!DATA_EXT.has(ext)) continue;
      const cls = classify(member, mname, ext, 0);
      if (!cls.importable || cls.status === 'encrypted' || cls.status === 'broken' || cls.status === 'app-config') continue;
      const buf = readZipMember(full, member);
      if (!buf) continue;
      const hash = sha256(buf);
      const memberPath = `${rel}::${member}`;
      if (hashToPath.has(hash)) {
        archiveDup++;
        insSource.run(memberPath, rel.split('/')[0], 'data', '', buf.length, hash, '', 'duplicate-archive', `Inhalt identisch mit ${hashToPath.get(hash)}`, 0, null);
        byStatus['duplicate-archive'] = (byStatus['duplicate-archive'] ?? 0) + 1;
        continue;
      }
      hashToPath.set(hash, memberPath);
      insSource.run(memberPath, rel.split('/')[0], 'data', '', buf.length, hash, '', 'imported', '', 0, null);
      const row = getSource.get(memberPath) as any;
      const mid = Number(row.id);
      const profile = profileFor(member, mname);
      const { count, warnings: w } = importBuffer(db, memberPath, mname, buf, profile, mid, stats);
      totalPoints += count;
      if (count) archiveImported++;
      for (const x of w) warnings.push(`${memberPath}: ${x}`);
    }
    db.prepare('UPDATE source SET record_count=?, note=?, imported_at=? WHERE id=?').run(
      archiveImported,
      `${archiveImported} Mitglieder importiert, ${archiveDup} Duplikate übersprungen`,
      now(),
      sourceId,
    );
    if (archiveImported) importedFiles++;
  }

  // Phase 3: Near-Duplikate (gleiche Kategorie, <=25m, unterschiedlicher dedup_key).
  console.error(`[timing] Phase 2 (Archive): ${Date.now() - T0}ms`);
  const nearDups = detectNearDups(db);
  console.error(`[timing] Phase 3 (Near-Dups): ${Date.now() - T0}ms`);

  const summary: IngestSummary = {
    files: files.length,
    imported: importedFiles,
    points: totalPoints,
    created: stats.created,
    merged: stats.merged,
    nearDups,
    byStatus,
    warnings,
  };
  logChange(db, 'ingest', null, JSON.stringify({ created: stats.created, merged: stats.merged, files: files.length }));
  return summary;
}

export function detectNearDups(db: DatabaseSync, thresholdM = 25, cap = 20000): number {
  db.exec('DELETE FROM near_dup WHERE status = \'open\'');
  const rows = db.prepare('SELECT id, category, lon, lat FROM poi WHERE deleted = 0').all() as any[];
  const cell = 0.001; // ~111m
  const grid = new Map<string, any[]>();
  for (const r of rows) {
    const gx = Math.floor(r.lon / cell);
    const gy = Math.floor(r.lat / cell);
    // Kategorie-übergreifend: gleiche Koordinate in verschiedenen Kategorien
    // (z. B. Grab vs. Moschee) soll als Duplikat-Vorschlag erscheinen.
    const k = `${gx}|${gy}`;
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(r);
  }
  const ins = db.prepare('INSERT OR IGNORE INTO near_dup(poi_a, poi_b, distance_m, status) VALUES (?,?,?,\'open\')');
  let count = 0;
  const seen = new Set<string>();
  tx(db, () => {
    for (const r of rows) {
      if (count >= cap) break;
      const gx = Math.floor(r.lon / cell);
      const gy = Math.floor(r.lat / cell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const arr = grid.get(`${gx + dx}|${gy + dy}`);
          if (!arr) continue;
          for (const o of arr) {
            if (o.id <= r.id) continue;
            const pairKey = `${r.id}:${o.id}`;
            if (seen.has(pairKey)) continue;
            const d = distanceM(r.lon, r.lat, o.lon, o.lat);
            if (d <= thresholdM) {
              ins.run(r.id, o.id, Math.round(d * 10) / 10);
              seen.add(pairKey);
              count++;
              if (count >= cap) break;
            }
          }
          if (count >= cap) break;
        }
        if (count >= cap) break;
      }
    }
  });
  return count;
}

// Alle offenen Near-Dup-Vorschläge zusammenführen (nächste Paare zuerst).
// Ketten werden aufgelöst: ist ein Endpoint bereits in einen anderen POI gemerged,
// wird auf den überlebenden kanonischen POI gemerged. Soft-Delete + Provenienz bleiben reversibel.
export function bulkMergeNearDups(db: DatabaseSync): { pairs: number; dropped: number; remaining: number } {
  const pairs = db.prepare(
    "SELECT id, poi_a, poi_b FROM near_dup WHERE status='open' ORDER BY distance_m ASC, id ASC",
  ).all() as any[];
  const canon = new Map<number, number>();
  const resolve = (id: number): number => {
    let cur = id;
    const seen = new Set<number>();
    while (canon.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = canon.get(cur)!;
    }
    return cur;
  };
  const getPoi = db.prepare('SELECT * FROM poi WHERE id=?');
  const movePs = db.prepare('UPDATE poi_source SET poi_id=? WHERE poi_id=?');
  const updKeep = db.prepare('UPDATE poi SET name=?, description=?, country=COALESCE(country,?), updated_at=? WHERE id=?');
  const softDel = db.prepare('UPDATE poi SET deleted=1, updated_at=? WHERE id=?');
  const markPair = db.prepare("UPDATE near_dup SET status='merged' WHERE id=?");
  let dropped = 0;
  let processed = 0;
  tx(db, () => {
    for (const pr of pairs) {
      const a = resolve(pr.poi_a);
      const b = resolve(pr.poi_b);
      if (a === b) { markPair.run(pr.id); processed++; continue; }
      const keep = getPoi.get(a) as any;
      const drop = getPoi.get(b) as any;
      if (!keep || !drop || keep.deleted || drop.deleted) { markPair.run(pr.id); processed++; continue; }
      movePs.run(a, b);
      updKeep.run(pickBestName([keep.name, drop.name]), pickBestName([keep.description, drop.description]), drop.country, now(), a);
      softDel.run(now(), b);
      canon.set(b, a);
      markPair.run(pr.id);
      dropped++;
      processed++;
    }
  });
  const remaining = (db.prepare("SELECT COUNT(*) c FROM near_dup WHERE status='open'").get() as any).c;
  logChange(db, 'merge-all', null, JSON.stringify({ pairs: processed, dropped }));
  return { pairs: processed, dropped, remaining };
}
