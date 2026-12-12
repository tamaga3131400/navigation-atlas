import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ATLAS_ROOT, now, tx, logChange } from './db.ts';

// Offline-Länderzuordnung per Point-in-Polygon (Natural Earth 50m, Projekt-Asset).
interface Ring { pts: number[][] }
interface Poly { rings: number[][][] }
interface Country { iso2: string; bbox: [number, number, number, number]; polys: Poly[] }

let countries: Country[] | null = null;

function validIso(s: unknown): string | null {
  return typeof s === 'string' && /^[A-Z]{2}$/.test(s) ? s : null;
}

function loadCountries(): Country[] {
  if (countries) return countries;
  const path = join(ATLAS_ROOT, 'assets', 'countries-50m.geojson');
  const gj = JSON.parse(readFileSync(path, 'utf8'));
  const out: Country[] = [];
  for (const f of gj.features) {
    const p = f.properties ?? {};
    const iso2 = validIso(p.ISO_A2_EH) ?? validIso(p.ISO_A2);
    if (!iso2) continue;
    const g = f.geometry;
    const polyCoords: number[][][][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const polys: Poly[] = [];
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (const rings of polyCoords) {
      polys.push({ rings });
      for (const ring of rings) for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    if (!polys.length) continue;
    out.push({ iso2, bbox: [minLon, minLat, maxLon, maxLat], polys });
  }
  countries = out;
  return out;
}

function inRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function countryAt(lon: number, lat: number): string | null {
  for (const c of loadCountries()) {
    const [minLon, minLat, maxLon, maxLat] = c.bbox;
    if (lon < minLon || lon > maxLon || lat < minLat || lat > maxLat) continue;
    for (const poly of c.polys) {
      const rings = poly.rings;
      if (!rings.length) continue;
      if (inRing(lon, lat, rings[0]) && !rings.slice(1).some((h) => inRing(lon, lat, h))) return c.iso2;
    }
  }
  return null;
}

export interface AssignSummary {
  considered: number;
  assigned: number;
  unmatched: number;
  byCountry: { country: string; count: number }[];
}

// POIs ohne Land per Koordinaten einem Land zuordnen (bestehende Länder bleiben unangetastet).
export function assignCountries(db: DatabaseSync): AssignSummary {
  loadCountries();
  const rows = db.prepare(`SELECT id, lon, lat FROM poi WHERE deleted=0 AND (country IS NULL OR country = '')`).all() as any[];
  const upd = db.prepare('UPDATE poi SET country=?, updated_at=? WHERE id=?');
  const counts = new Map<string, number>();
  let assigned = 0;
  let unmatched = 0;
  const ts = now();
  tx(db, () => {
    for (const r of rows) {
      const iso = countryAt(r.lon, r.lat);
      if (iso) {
        upd.run(iso, ts, r.id);
        counts.set(iso, (counts.get(iso) ?? 0) + 1);
        assigned++;
      } else unmatched++;
    }
  });
  logChange(db, 'assign-countries', null, JSON.stringify({ assigned, unmatched }));
  const byCountry = [...counts.entries()].map(([country, count]) => ({ country, count })).sort((a, b) => b.count - a.count);
  return { considered: rows.length, assigned, unmatched, byCountry };
}
