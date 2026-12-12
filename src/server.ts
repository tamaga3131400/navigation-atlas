import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, statSync, existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openDb, now, tx, logChange, getMeta, setMeta, ATLAS_ROOT, DB_PATH, DATA_DIR } from './db.ts';
import { CATEGORY_LABEL, CATEGORIES, type Category } from './types.ts';
import { displayName, cleanText, dedupKey, distanceM } from './normalize.ts';
import { parseByExtension } from './parse/index.ts';
import { makeCtx, mergePoint, detectNearDups, bulkMergeNearDups, type Profile } from './ingest.ts';
import { exportPois, EXPORT_FORMATS, FORMAT_LABEL, type ExportFormat, type ExportPoi } from './export.ts';
import { osmRefresh, DEFAULT_ENDPOINTS, DEFAULT_COUNTRIES, OSM_CATEGORIES, OSM_CAT_LABEL, type OsmCategory } from './osm.ts';
import { assignCountries } from './country-assign.ts';

const PUBLIC_DIR = join(ATLAS_ROOT, 'public');
const PORT = Number(process.env.PORT ?? 8787);
// Bind-Adresse: lokal 127.0.0.1; für Server/Docker via ATLAS_HOST=0.0.0.0.
const HOST = process.env.ATLAS_HOST ?? '127.0.0.1';
// Optionaler Basic-Auth-Schutz für Server-Betrieb: ATLAS_AUTH="benutzer:passwort".
const AUTH = process.env.ATLAS_AUTH ?? '';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: ServerResponse, code: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req: IncomingMessage, limit = 64 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Body zu groß'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const SORT_COLS = new Set(['name', 'category', 'country', 'updated_at', 'created_at', 'lon', 'lat', 'id']);

interface PoiQuery {
  q?: string;
  category?: string;
  country?: string;
  sourceId?: number;
  bbox?: [number, number, number, number];
  deleted?: number;
  ids?: number[];
  sort?: string;
  dir?: string;
  page?: number;
  pageSize?: number;
  mini?: boolean;
}

function buildWhere(params: PoiQuery): { where: string; args: any[] } {
  const clauses: string[] = [];
  const args: any[] = [];
  clauses.push('poi.deleted = ?');
  args.push(params.deleted ?? 0);
  if (params.q) {
    clauses.push('(poi.name LIKE ? OR poi.description LIKE ?)');
    args.push(`%${params.q}%`, `%${params.q}%`);
  }
  if (params.category) {
    clauses.push('poi.category = ?');
    args.push(params.category);
  }
  if (params.country) {
    clauses.push('poi.country = ?');
    args.push(params.country);
  }
  if (params.sourceId) {
    clauses.push('EXISTS (SELECT 1 FROM poi_source ps WHERE ps.poi_id = poi.id AND ps.source_id = ?)');
    args.push(params.sourceId);
  }
  if (params.bbox) {
    const [minLon, minLat, maxLon, maxLat] = params.bbox;
    clauses.push('poi.lon BETWEEN ? AND ? AND poi.lat BETWEEN ? AND ?');
    args.push(minLon, maxLon, minLat, maxLat);
  }
  if (params.ids?.length) {
    clauses.push(`poi.id IN (${params.ids.map(() => '?').join(',')})`);
    args.push(...params.ids);
  }
  return { where: clauses.join(' AND '), args };
}

function queryPois(db: DatabaseSync, params: PoiQuery): { total: number; items: any[] } {
  const { where, args } = buildWhere(params);
  const total = (db.prepare(`SELECT COUNT(*) c FROM poi WHERE ${where}`).get(...args) as any).c;
  const sort = SORT_COLS.has(params.sort ?? '') ? params.sort! : 'name';
  const dir = params.dir === 'desc' ? 'DESC' : 'ASC';
  const pageSize = Math.min(params.pageSize ?? 200, params.mini ? 8000 : 2000);
  const page = Math.max(1, params.page ?? 1);
  const offset = (page - 1) * pageSize;
  const rows = db
    .prepare(
      `SELECT poi.id, poi.category, poi.name, poi.description, poi.country, poi.lon, poi.lat, poi.updated_at, poi.deleted,
        (SELECT COUNT(*) FROM poi_source ps WHERE ps.poi_id = poi.id) AS source_count
       FROM poi WHERE ${where} ORDER BY poi.${sort} ${dir}, poi.id ASC LIMIT ? OFFSET ?`,
    )
    .all(...args, pageSize, offset) as any[];
  const items = rows.map((r) => ({
    id: r.id,
    category: r.category,
    name: displayName(r.name, r.description),
    raw_name: r.name,
    description: r.description,
    country: r.country,
    lon: r.lon,
    lat: r.lat,
    source_count: r.source_count,
    updated_at: r.updated_at,
    deleted: r.deleted,
  }));
  return { total, items };
}

function toExportPois(rows: any[]): ExportPoi[] {
  return rows.map((r) => ({
    name: r.name,
    description: r.description,
    category: r.category,
    country: r.country,
    lon: r.lon,
    lat: r.lat,
  }));
}

// ---- OSM-Jobs (async, Fortschritt per Polling) -----------------------------
interface OsmJob {
  id: string;
  status: 'running' | 'done' | 'failed';
  logs: string[];
  summary?: any;
  started: string;
}
const osmJobs = new Map<string, OsmJob>();

function startOsmJob(db: DatabaseSync, opts: any): OsmJob {
  const id = 'job_' + Date.now().toString(36);
  const job: OsmJob = { id, status: 'running', logs: [], started: now() };
  osmJobs.set(id, job);
  (async () => {
    try {
      const summary = await osmRefresh(db, {
        countries: opts.countries,
        categories: opts.categories,
        endpoints: opts.endpoints,
        onProgress: (m) => job.logs.push(m),
      });
      job.summary = summary;
      job.status = summary.status === 'failed' ? 'failed' : 'done';
      if (summary.status !== 'failed') detectNearDups(db);
    } catch (e) {
      job.status = 'failed';
      job.logs.push('Fehler: ' + (e as Error).message);
    }
  })();
  return job;
}

// ---- Router ----------------------------------------------------------------
async function handle(req: IncomingMessage, res: ServerResponse, db: DatabaseSync): Promise<void> {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const p = url.pathname;
  const method = req.method ?? 'GET';
  const qp = url.searchParams;

  // Optionaler Basic-Auth-Schutz (Server-Betrieb). Lokal ohne ATLAS_AUTH offen.
  if (AUTH) {
    const expect = 'Basic ' + Buffer.from(AUTH).toString('base64');
    if ((req.headers.authorization ?? '') !== expect) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Navigation Atlas"', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Authentifizierung erforderlich');
      return;
    }
  }

  // Statische Dateien
  if (method === 'GET' && !p.startsWith('/api/')) {
    let rel = p === '/' ? 'index.html' : p.slice(1);
    rel = normalize(rel).replace(/^(\.\.[/\\])+/, '');
    const full = join(PUBLIC_DIR, rel);
    if (!full.startsWith(PUBLIC_DIR) || !existsSync(full) || !statSync(full).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Nicht gefunden');
      return;
    }
    const body = readFileSync(full);
    res.writeHead(200, { 'Content-Type': MIME[extname(full)] ?? 'application/octet-stream' });
    res.end(body);
    return;
  }

  try {
    if (p === '/api/stats' && method === 'GET') {
      const total = (db.prepare('SELECT COUNT(*) c FROM poi WHERE deleted=0').get() as any).c;
      const deleted = (db.prepare('SELECT COUNT(*) c FROM poi WHERE deleted=1').get() as any).c;
      const byCategory = db.prepare('SELECT category, COUNT(*) c FROM poi WHERE deleted=0 GROUP BY category').all();
      const byCountry = db.prepare(`SELECT COALESCE(country,'?') country, COUNT(*) c FROM poi WHERE deleted=0 GROUP BY country ORDER BY c DESC`).all();
      const sources = db.prepare('SELECT status, COUNT(*) c FROM source GROUP BY status ORDER BY c DESC').all();
      const nearDups = (db.prepare("SELECT COUNT(*) c FROM near_dup WHERE status='open'").get() as any).c;
      const osmRuns = db.prepare('SELECT * FROM osm_run ORDER BY id DESC LIMIT 5').all();
      sendJson(res, 200, {
        total, deleted, byCategory, byCountry, sources, nearDups, osmRuns,
        attribution: getMeta(db, 'attribution'),
        categories: CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABEL[c] })),
        osmCategories: OSM_CATEGORIES.map((c) => ({ id: c, label: OSM_CAT_LABEL[c] })),
        defaultCountries: DEFAULT_COUNTRIES,
        endpoints: DEFAULT_ENDPOINTS,
        customEndpoint: getMeta(db, 'osm_endpoint') ?? null,
        exportFormats: EXPORT_FORMATS.map((f) => ({ id: f, label: FORMAT_LABEL[f] })),
      });
      return;
    }

    if (p === '/api/sources' && method === 'GET') {
      const status = qp.get('status');
      const q = qp.get('q');
      const clauses: string[] = [];
      const args: any[] = [];
      if (status) { clauses.push('status = ?'); args.push(status); }
      if (q) { clauses.push('path LIKE ?'); args.push(`%${q}%`); }
      const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
      const rows = db.prepare(`SELECT * FROM source ${where} ORDER BY path LIMIT 3000`).all(...args);
      sendJson(res, 200, { items: rows });
      return;
    }

    if (p === '/api/pois' && method === 'GET') {
      const bboxStr = qp.get('bbox');
      const params: PoiQuery = {
        q: qp.get('q') ?? undefined,
        category: qp.get('category') ?? undefined,
        country: qp.get('country') ?? undefined,
        sourceId: qp.get('source') ? Number(qp.get('source')) : undefined,
        deleted: qp.get('deleted') ? Number(qp.get('deleted')) : 0,
        sort: qp.get('sort') ?? 'name',
        dir: qp.get('dir') ?? 'asc',
        page: Number(qp.get('page') ?? 1),
        pageSize: Number(qp.get('pageSize') ?? 200),
        mini: qp.get('mini') === '1',
      };
      if (bboxStr) params.bbox = bboxStr.split(',').map(Number) as [number, number, number, number];
      sendJson(res, 200, queryPois(db, params));
      return;
    }

    const poiMatch = p.match(/^\/api\/poi\/(\d+)$/);
    if (poiMatch && method === 'GET') {
      const id = Number(poiMatch[1]);
      const poi = db.prepare('SELECT * FROM poi WHERE id=?').get(id) as any;
      if (!poi) return sendJson(res, 404, { error: 'POI nicht gefunden' });
      const provenance = db.prepare(
        `SELECT ps.*, s.path AS source_path, s.format AS source_format, s.status AS source_status
         FROM poi_source ps JOIN source s ON s.id = ps.source_id WHERE ps.poi_id=? ORDER BY s.path`,
      ).all(id);
      const near = db.prepare(
        `SELECT nd.id, nd.distance_m, nd.status, p.id AS other_id, p.name AS other_name, p.description AS other_desc, p.lon AS other_lon, p.lat AS other_lat
         FROM near_dup nd JOIN poi p ON p.id = CASE WHEN nd.poi_a=? THEN nd.poi_b ELSE nd.poi_a END
         WHERE (nd.poi_a=? OR nd.poi_b=?) AND nd.status='open'`,
      ).all(id, id, id);
      sendJson(res, 200, { poi: { ...poi, display_name: displayName(poi.name, poi.description) }, provenance, near });
      return;
    }

    if (poiMatch && method === 'PATCH') {
      const id = Number(poiMatch[1]);
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const poi = db.prepare('SELECT * FROM poi WHERE id=?').get(id) as any;
      if (!poi) return sendJson(res, 404, { error: 'POI nicht gefunden' });
      const name = body.name != null ? cleanText(String(body.name)) : poi.name;
      const description = body.description != null ? cleanText(String(body.description)) : poi.description;
      const category = CATEGORIES.includes(body.category) ? body.category : poi.category;
      const country = body.country != null ? (String(body.country).toUpperCase() || null) : poi.country;
      const lon = body.lon != null ? Number(body.lon) : poi.lon;
      const lat = body.lat != null ? Number(body.lat) : poi.lat;
      const key = dedupKey(category, lon, lat);
      tx(db, () => {
        db.prepare('UPDATE poi SET name=?, description=?, category=?, country=?, lon=?, lat=?, dedup_key=?, updated_at=? WHERE id=?')
          .run(name, description, category, country, lon, lat, key, now(), id);
        logChange(db, 'edit', id, JSON.stringify(body));
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (poiMatch && method === 'DELETE') {
      const id = Number(poiMatch[1]);
      tx(db, () => {
        db.prepare('UPDATE poi SET deleted=1, updated_at=? WHERE id=?').run(now(), id);
        logChange(db, 'delete', id, 'soft-delete');
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (p.match(/^\/api\/poi\/\d+\/restore$/) && method === 'POST') {
      const id = Number(p.split('/')[3]);
      db.prepare('UPDATE poi SET deleted=0, updated_at=? WHERE id=?').run(now(), id);
      logChange(db, 'restore', id, '');
      sendJson(res, 200, { ok: true });
      return;
    }

    if (p === '/api/import' && method === 'POST') {
      const filename = qp.get('filename') ?? req.headers['x-filename'] as string ?? 'import.csv';
      const buf = await readBody(req);
      const profile: Profile = {
        category: CATEGORIES.includes(qp.get('category') as Category) ? (qp.get('category') as Category) : undefined,
        country: qp.get('country')?.toUpperCase() || undefined,
      };
      const { result, format } = parseByExtension(String(filename), buf);
      const stats = { merged: 0, created: 0 };
      const ts = now();
      const info = db.prepare(
        'INSERT INTO source(path, top_dir, kind, format, size, sha256, mtime, status, note, record_count, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      ).run(`upload:${filename}:${ts}`, 'Upload', 'data', format, buf.length, '', ts, 'imported', result.warnings.join(' '), result.points.length, ts);
      const sourceId = Number(info.lastInsertRowid);
      const ctx = makeCtx(db, sourceId, stats);
      tx(db, () => {
        for (const pt of result.points) mergePoint(ctx, pt, profile);
      });
      detectNearDups(db);
      sendJson(res, 200, { format, parsed: result.points.length, created: stats.created, merged: stats.merged, warnings: result.warnings });
      return;
    }

    if (p === '/api/merge' && method === 'POST') {
      const { keepId, dropId } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (!keepId || !dropId || keepId === dropId) return sendJson(res, 400, { error: 'keepId/dropId ungültig' });
      tx(db, () => {
        db.prepare('UPDATE poi_source SET poi_id=? WHERE poi_id=?').run(keepId, dropId);
        const keep = db.prepare('SELECT * FROM poi WHERE id=?').get(keepId) as any;
        const drop = db.prepare('SELECT * FROM poi WHERE id=?').get(dropId) as any;
        if (keep && drop) {
          const name = keep.name || drop.name;
          const desc = keep.description || drop.description;
          db.prepare('UPDATE poi SET name=?, description=?, country=COALESCE(country,?), updated_at=? WHERE id=?')
            .run(name, desc, drop.country, now(), keepId);
        }
        db.prepare('UPDATE poi SET deleted=1, updated_at=? WHERE id=?').run(now(), dropId);
        db.prepare("UPDATE near_dup SET status='merged' WHERE (poi_a=? AND poi_b=?) OR (poi_a=? AND poi_b=?)").run(keepId, dropId, dropId, keepId);
        logChange(db, 'merge', keepId, `drop ${dropId}`);
      });
      sendJson(res, 200, { ok: true });
      return;
    }

    if (p === '/api/near-dups' && method === 'GET') {
      const page = Number(qp.get('page') ?? 1);
      const pageSize = Math.min(Number(qp.get('pageSize') ?? 50), 200);
      const total = (db.prepare("SELECT COUNT(*) c FROM near_dup WHERE status='open'").get() as any).c;
      const rows = db.prepare(
        `SELECT nd.id, nd.distance_m, a.id a_id, a.name a_name, a.description a_desc, a.category a_cat, a.lon a_lon, a.lat a_lat,
                b.id b_id, b.name b_name, b.description b_desc, b.lon b_lon, b.lat b_lat
         FROM near_dup nd JOIN poi a ON a.id=nd.poi_a JOIN poi b ON b.id=nd.poi_b
         WHERE nd.status='open' ORDER BY nd.distance_m ASC LIMIT ? OFFSET ?`,
      ).all(pageSize, (page - 1) * pageSize);
      sendJson(res, 200, { total, items: rows });
      return;
    }

    if (p === '/api/near-dups/merge-all' && method === 'POST') {
      const r = bulkMergeNearDups(db);
      sendJson(res, 200, r);
      return;
    }

    if (p === '/api/assign-countries' && method === 'POST') {
      const r = assignCountries(db);
      sendJson(res, 200, r);
      return;
    }

    const ndMatch = p.match(/^\/api\/near-dups\/(\d+)\/resolve$/);
    if (ndMatch && method === 'POST') {
      const id = Number(ndMatch[1]);
      const { action } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const nd = db.prepare('SELECT * FROM near_dup WHERE id=?').get(id) as any;
      if (!nd) return sendJson(res, 404, { error: 'Eintrag nicht gefunden' });
      if (action === 'dismiss') {
        db.prepare("UPDATE near_dup SET status='dismissed' WHERE id=?").run(id);
      } else if (action === 'merge') {
        db.prepare("UPDATE near_dup SET status='merged' WHERE id=?").run(id);
        tx(db, () => {
          db.prepare('UPDATE poi_source SET poi_id=? WHERE poi_id=?').run(nd.poi_a, nd.poi_b);
          db.prepare('UPDATE poi SET deleted=1, updated_at=? WHERE id=?').run(now(), nd.poi_b);
          logChange(db, 'merge', nd.poi_a, `drop ${nd.poi_b} (near-dup)`);
        });
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (p === '/api/osm/refresh' && method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const job = startOsmJob(db, body);
      sendJson(res, 202, { jobId: job.id });
      return;
    }
    const jobMatch = p.match(/^\/api\/osm\/job\/(.+)$/);
    if (jobMatch && method === 'GET') {
      const job = osmJobs.get(jobMatch[1]);
      if (!job) return sendJson(res, 404, { error: 'Job nicht gefunden' });
      sendJson(res, 200, job);
      return;
    }
    if (p === '/api/osm/endpoint' && method === 'POST') {
      const { endpoint } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      setMeta(db, 'osm_endpoint', String(endpoint ?? ''));
      sendJson(res, 200, { ok: true, endpoint });
      return;
    }

    if (p === '/api/export' && method === 'GET') {
      const format = qp.get('format') as ExportFormat;
      if (!EXPORT_FORMATS.includes(format)) return sendJson(res, 400, { error: 'Unbekanntes Format' });
      const idsParam = qp.get('ids');
      const params: PoiQuery = {
        q: qp.get('q') ?? undefined,
        category: qp.get('category') ?? undefined,
        country: qp.get('country') ?? undefined,
        sourceId: qp.get('source') ? Number(qp.get('source')) : undefined,
        deleted: 0,
        pageSize: 200000,
        ids: idsParam ? idsParam.split(',').map(Number) : undefined,
      };
      const { where, args } = buildWhere(params);
      const rows = db.prepare(`SELECT name, description, category, country, lon, lat FROM poi WHERE ${where} ORDER BY name LIMIT 200000`).all(...args) as any[];
      const { body, mime, ext } = exportPois(format, toExportPois(rows), qp.get('excel') === '1');
      const fname = `atlas-export.${ext}`;
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Disposition': `attachment; filename="${fname}"`,
      });
      res.end(body);
      return;
    }

    sendJson(res, 404, { error: 'Unbekannter API-Pfad', path: p });
  } catch (e) {
    sendJson(res, 500, { error: (e as Error).message });
  }
}

export function startServer(port = PORT): void {
  const db = openDb();
  const pidFile = join(DATA_DIR, 'server.pid');
  const server = createServer((req, res) => {
    handle(req, res, db).catch((e) => sendJson(res, 500, { error: (e as Error).message }));
  });
  const cleanup = () => {
    try { unlinkSync(pidFile); } catch {}
  };
  process.on('SIGINT', () => { cleanup(); server.close(); db.close(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); server.close(); db.close(); process.exit(0); });
  server.listen(port, HOST, () => {
    try { writeFileSync(pidFile, String(process.pid)); } catch {}
    const shown = HOST === '0.0.0.0' ? `http://localhost:${port}` : `http://${HOST}:${port}`;
    console.log(`\n🗺️  Navigation Atlas läuft auf ${shown} (Bind: ${HOST})`);
    console.log(`   SQLite: ${DB_PATH}`);
    if (AUTH) console.log('   Basic-Auth aktiv (ATLAS_AUTH).');
    console.log('   Stoppen: Ctrl+C (im Terminal) oder `node src/cli.ts stop`.\n');
  });
}
