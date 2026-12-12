import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ATLAS_ROOT = join(here, '..');
export const DATA_DIR = process.env.ATLAS_DATA_DIR ?? join(ATLAS_ROOT, 'data');
export const DB_PATH = join(DATA_DIR, 'atlas.db');

export const SCHEMA_VERSION = '1';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS source (
  id           INTEGER PRIMARY KEY,
  path         TEXT UNIQUE NOT NULL,
  top_dir      TEXT,
  kind         TEXT,
  format       TEXT,
  size         INTEGER,
  sha256       TEXT,
  mtime        TEXT,
  status       TEXT NOT NULL,
  note         TEXT,
  record_count INTEGER DEFAULT 0,
  imported_at  TEXT
);

CREATE TABLE IF NOT EXISTS poi (
  id           INTEGER PRIMARY KEY,
  category     TEXT NOT NULL,
  name         TEXT,
  description  TEXT,
  country      TEXT,
  lon          REAL NOT NULL,
  lat          REAL NOT NULL,
  dedup_key    TEXT NOT NULL,
  tags         TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS poi_source (
  id         INTEGER PRIMARY KEY,
  poi_id     INTEGER NOT NULL REFERENCES poi(id) ON DELETE CASCADE,
  source_id  INTEGER NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  raw_name   TEXT,
  raw_desc   TEXT,
  raw_lon    REAL,
  raw_lat    REAL,
  raw_extra  TEXT,
  note       TEXT
);

CREATE TABLE IF NOT EXISTS near_dup (
  id         INTEGER PRIMARY KEY,
  poi_a      INTEGER NOT NULL REFERENCES poi(id) ON DELETE CASCADE,
  poi_b      INTEGER NOT NULL REFERENCES poi(id) ON DELETE CASCADE,
  distance_m REAL,
  status     TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS change_log (
  id     INTEGER PRIMARY KEY,
  ts     TEXT NOT NULL,
  action TEXT NOT NULL,
  poi_id INTEGER,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS osm_run (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  endpoint   TEXT,
  countries  TEXT,
  categories TEXT,
  status     TEXT,
  fetched    INTEGER DEFAULT 0,
  merged     INTEGER DEFAULT 0,
  note       TEXT
);

CREATE INDEX IF NOT EXISTS idx_poi_dedup    ON poi(dedup_key);
CREATE INDEX IF NOT EXISTS idx_poi_category ON poi(category);
CREATE INDEX IF NOT EXISTS idx_poi_country  ON poi(country);
CREATE INDEX IF NOT EXISTS idx_poi_geo      ON poi(lat, lon);
-- Partieller Index: nur geloeschte Zeilen indizieren. Ein Vollindex auf deleted
-- (fast alle Zeilen = 0) entartet bei Massen-Inserts zu O(n^2).
CREATE INDEX IF NOT EXISTS idx_poi_deleted  ON poi(deleted) WHERE deleted = 1;
CREATE INDEX IF NOT EXISTS idx_ps_poi       ON poi_source(poi_id);
CREATE INDEX IF NOT EXISTS idx_ps_source    ON poi_source(source_id);
CREATE INDEX IF NOT EXISTS idx_source_status ON source(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_near_pair ON near_dup(poi_a, poi_b);
`;

export function openDb(path: string = DB_PATH): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const v = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
  if (!v) {
    db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)').run('schema_version', SCHEMA_VERSION);
    db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(
      'attribution',
      'Konsolidierte POI-Sammlung. OSM-Daten: © OpenStreetMap-Mitwirkende, ODbL (https://www.openstreetmap.org/copyright).',
    );
  }
  return db;
}

export function now(): string {
  return new Date().toISOString();
}

const txDepth = new WeakMap<DatabaseSync, number>();

export function tx(db: DatabaseSync, fn: () => void): void {
  const depth = txDepth.get(db) ?? 0;
  if (depth === 0) {
    db.exec('BEGIN');
    txDepth.set(db, 1);
    try {
      fn();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      txDepth.set(db, 0);
    }
  } else {
    const sp = `sp_${depth}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepth.set(db, depth + 1);
    try {
      fn();
      db.exec(`RELEASE ${sp}`);
    } catch (e) {
      db.exec(`ROLLBACK TO ${sp}`);
      db.exec(`RELEASE ${sp}`);
      throw e;
    } finally {
      txDepth.set(db, depth);
    }
  }
}

export function logChange(db: DatabaseSync, action: string, poiId: number | null, detail: string): void {
  db.prepare('INSERT INTO change_log(ts, action, poi_id, detail) VALUES (?, ?, ?, ?)').run(
    now(),
    action,
    poiId,
    detail,
  );
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(key, value);
}

export function getMeta(db: DatabaseSync, key: string): string | undefined {
  const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return r?.value;
}
