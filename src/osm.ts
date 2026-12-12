import type { DatabaseSync } from 'node:sqlite';
import type { Category, RawPoint } from './types.ts';
import { now, tx, logChange, getMeta } from './db.ts';
import { makeCtx, mergePoint, type Profile } from './ingest.ts';
import { cleanText } from './normalize.ts';

export const DEFAULT_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.osm.be/api/interpreter',
  'https://overpass.osm.pl/api/interpreter',
  'https://overpass.nchc.org.tw/api/interpreter',
];

export const OSM_CATEGORIES = ['mosque', 'speedcam', 'redlight', 'border_crossing'] as const;
export type OsmCategory = (typeof OSM_CATEGORIES)[number];

export const OSM_CAT_LABEL: Record<OsmCategory, string> = {
  mosque: 'Moscheen',
  speedcam: 'Blitzer',
  redlight: 'Rotlichtblitzer',
  border_crossing: 'Grenzübergänge',
};

// Länder, die in den Bestandsdaten vorkommen (ISO-3166 alpha-2).
export const DEFAULT_COUNTRIES = [
  'DE', 'TR', 'FR', 'NL', 'GB', 'CH', 'AT', 'IT', 'ES', 'PL', 'BG', 'GR', 'HR', 'RS', 'SI', 'BA', 'CY',
];

const UA = 'NavigationAtlas/1.0 (persönliches lokales Projekt; POI-Konsolidierung)';

function statementsFor(cat: OsmCategory): string[] {
  switch (cat) {
    case 'mosque':
      return [
        'node(area.a)["amenity"="place_of_worship"]["religion"="muslim"];',
        'way(area.a)["amenity"="place_of_worship"]["religion"="muslim"];',
        'relation(area.a)["amenity"="place_of_worship"]["religion"="muslim"];',
      ];
    case 'speedcam':
      return ['node(area.a)["highway"="speed_camera"];', 'node(area.a)["enforcement"="maxspeed"];'];
    case 'redlight':
      return ['node(area.a)["highway"="traffic_signals"]["red_light_camera"="yes"];', 'node(area.a)["enforcement"="redlight"];'];
    case 'border_crossing':
      return ['node(area.a)["barrier"="border_control"];'];
  }
}

export function buildQuery(country: string, cats: OsmCategory[]): string {
  const stmts = cats.flatMap(statementsFor);
  return `[out:json][timeout:180];area["ISO3166-1"="${country}"][admin_level=2]->.a;(${stmts.join('')});out center;`;
}

export interface FetchResult {
  ok: boolean;
  elements: any[];
  endpoint: string | null;
  errors: string[];
}

export async function fetchOverpass(
  query: string,
  endpoints: string[],
  timeoutMs = 120000,
  retries = 1,
): Promise<FetchResult> {
  const errors: string[] = [];
  for (const ep of endpoints) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Accept: 'application/json' },
          body: 'data=' + encodeURIComponent(query),
          signal: ctrl.signal,
        });
        const text = await res.text();
        if (!res.ok) {
          errors.push(`${ep}: HTTP ${res.status} ${text.slice(0, 120)}`);
          continue;
        }
        if (text.trimStart().startsWith('<')) {
          const err = text.match(/Error<\/strong>:\s*([^<]+)/)?.[1] ?? text.slice(0, 120);
          errors.push(`${ep}: ${err.trim()}`);
          continue;
        }
        const data = JSON.parse(text);
        return { ok: true, elements: data.elements ?? [], endpoint: ep, errors };
      } catch (e) {
        errors.push(`${ep}: ${(e as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return { ok: false, elements: [], endpoint: null, errors };
}

function osmCategory(tags: Record<string, string>): Category | null {
  if (tags.amenity === 'place_of_worship' && tags.religion === 'muslim') return 'mosque';
  if (tags.highway === 'speed_camera' || tags.enforcement === 'maxspeed') {
    return tags.mobile === 'yes' || tags.surveillance === 'mobile' ? 'speedcam_mobile' : 'speedcam_fixed';
  }
  if (tags.red_light_camera === 'yes' || tags.enforcement === 'redlight') return 'redlight';
  if (tags.barrier === 'border_control') return 'border_crossing';
  return null;
}

function osmName(tags: Record<string, string>, cat: Category): string {
  const n = tags.name || tags['name:en'] || tags['name:de'] || tags['name:tr'] || tags.official_name || tags.alt_name;
  if (n) return n;
  if (cat === 'mosque') return tags.denomination ? `Moschee (${tags.denomination})` : 'Moschee';
  if (cat === 'speedcam_fixed' || cat === 'speedcam_mobile') return tags.maxspeed ? `Blitzer ${tags.maxspeed} km/h` : 'Blitzer';
  if (cat === 'redlight') return 'Rotlichtblitzer';
  if (cat === 'border_crossing') return 'Grenzübergang';
  return 'POI';
}

function osmDescription(tags: Record<string, string>): string {
  const parts: string[] = [];
  const street = [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' ');
  const city = [tags['addr:postcode'], tags['addr:city']].filter(Boolean).join(' ');
  if (street) parts.push(street);
  if (city) parts.push(city);
  if (tags.operator) parts.push(tags.operator);
  if (tags.denomination) parts.push(tags.denomination);
  if (tags.maxspeed) parts.push(`max ${tags.maxspeed} km/h`);
  if (tags.direction) parts.push(`Richtung ${tags.direction}`);
  return parts.join(', ');
}

export function elementToPoint(el: any, country: string): RawPoint | null {
  const tags: Record<string, string> = el.tags ?? {};
  const cat = osmCategory(tags);
  if (!cat) return null;
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  const extra: Record<string, unknown> = { osm_id: el.id, osm_type: el.type };
  for (const k of ['maxspeed', 'direction', 'operator', 'denomination', 'religion', 'highway', 'enforcement', 'barrier', 'mobile', 'surveillance', 'opening_hours', 'website']) {
    if (tags[k]) extra[k] = tags[k];
  }
  return {
    lon,
    lat,
    name: cleanText(osmName(tags, cat)),
    description: cleanText(osmDescription(tags)),
    category: cat,
    country,
    extra,
  };
}

export interface OsmOptions {
  countries?: string[];
  categories?: OsmCategory[];
  endpoints?: string[];
  onProgress?: (msg: string) => void;
}

export interface OsmSummary {
  status: 'ok' | 'partial' | 'failed';
  fetched: number;
  created: number;
  merged: number;
  endpoint: string | null;
  perCountry: { country: string; fetched: number; ok: boolean }[];
  errors: string[];
}

export async function osmRefresh(db: DatabaseSync, opts: OsmOptions = {}): Promise<OsmSummary> {
  const countries = opts.countries?.length ? opts.countries : DEFAULT_COUNTRIES;
  const categories = opts.categories?.length ? opts.categories : (['mosque', 'speedcam', 'redlight'] as OsmCategory[]);
  const custom = getMeta(db, 'osm_endpoint');
  const endpoints = opts.endpoints?.length ? opts.endpoints : custom ? [custom, ...DEFAULT_ENDPOINTS] : DEFAULT_ENDPOINTS;
  const progress = opts.onProgress ?? (() => {});
  const stats = { merged: 0, created: 0 };
  const perCountry: { country: string; fetched: number; ok: boolean }[] = [];
  const errors: string[] = [];
  let fetched = 0;
  let usedEndpoint: string | null = null;

  const runTs = now();
  const insSource = db.prepare(
    'INSERT INTO source(path, top_dir, kind, format, size, sha256, mtime, status, note, record_count, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  );

  for (const country of countries) {
    progress(`Overpass-Abfrage: ${country} (${categories.join(', ')}) …`);
    const query = buildQuery(country, categories);
    const res = await fetchOverpass(query, endpoints);
    if (!res.ok) {
      perCountry.push({ country, fetched: 0, ok: false });
      errors.push(`${country}: ${res.errors.slice(-2).join(' | ')}`);
      progress(`  ${country}: fehlgeschlagen (${res.errors[res.errors.length - 1] ?? 'unbekannt'})`);
      continue;
    }
    usedEndpoint = res.endpoint;
    const points: RawPoint[] = [];
    for (const el of res.elements) {
      const p = elementToPoint(el, country);
      if (p) points.push(p);
    }
    fetched += points.length;
    perCountry.push({ country, fetched: points.length, ok: true });

    const sourcePath = `osm:overpass:${country}:${runTs}`;
    const info = insSource.run(sourcePath, 'OSM', 'osm', 'Overpass JSON', 0, '', runTs, 'imported', `© OpenStreetMap-Mitwirkende (ODbL); Endpoint ${res.endpoint}`, points.length, runTs);
    const sourceId = Number(info.lastInsertRowid);
    const ctx = makeCtx(db, sourceId, stats);
    const profile: Profile = { country };
    tx(db, () => {
      for (const p of points) mergePoint(ctx, p, profile);
    });
    progress(`  ${country}: ${points.length} Punkte (${stats.created} neu, ${stats.merged} zusammengeführt)`);
  }

  const okCount = perCountry.filter((c) => c.ok).length;
  const status: OsmSummary['status'] = okCount === 0 ? 'failed' : okCount === countries.length ? 'ok' : 'partial';
  db.prepare('INSERT INTO osm_run(ts, endpoint, countries, categories, status, fetched, merged, note) VALUES (?,?,?,?,?,?,?,?)').run(
    runTs, usedEndpoint, countries.join(','), categories.join(','), status, fetched, stats.created, errors.slice(0, 5).join(' | '),
  );
  logChange(db, 'osm-refresh', null, JSON.stringify({ fetched, created: stats.created, status }));
  return { status, fetched, created: stats.created, merged: stats.merged, endpoint: usedEndpoint, perCountry, errors };
}
