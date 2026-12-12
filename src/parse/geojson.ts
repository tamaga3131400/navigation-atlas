import type { ParseResult, RawPoint, Category } from '../types.ts';
import { CATEGORIES } from '../types.ts';

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function centroid(coords: number[][]): [number, number] {
  let lon = 0;
  let lat = 0;
  for (const c of coords) {
    lon += c[0];
    lat += c[1];
  }
  return [lon / coords.length, lat / coords.length];
}

function pointsFromGeometry(geom: any): [number, number][] {
  if (!geom) return [];
  const t = geom.type;
  const c = geom.coordinates;
  if (t === 'Point') return [[c[0], c[1]]];
  if (t === 'MultiPoint') return c.map((p: number[]) => [p[0], p[1]]);
  if (t === 'LineString') return [centroid(c)];
  if (t === 'Polygon') return [centroid(c[0])];
  if (t === 'MultiLineString') return [centroid(c.flat())];
  if (t === 'MultiPolygon') return [centroid(c.flat(2))];
  if (t === 'GeometryCollection') return (geom.geometries ?? []).flatMap(pointsFromGeometry);
  return [];
}

export function parseGeoJSON(text: string): ParseResult {
  const warnings: string[] = [];
  const points: RawPoint[] = [];
  let data: any;
  try {
    data = JSON.parse(stripBom(text));
  } catch (e) {
    return { points, warnings: [`GeoJSON/JSON nicht parsebar: ${(e as Error).message}`] };
  }
  const features: any[] =
    data?.type === 'FeatureCollection' ? data.features ?? [] :
    data?.type === 'Feature' ? [data] :
    Array.isArray(data) ? data : [];
  if (!features.length) warnings.push('Keine Features gefunden (evtl. kein GeoJSON).');
  for (const f of features) {
    const geom = f.geometry ?? f;
    const props = f.properties ?? {};
    const coords = pointsFromGeometry(geom);
    const name = props.name ?? props.title ?? props.NAME ?? props.Name ?? props.label ?? '';
    const description = props.description ?? props.desc ?? props.DESCRIPTION ?? '';
    const category: Category | undefined = CATEGORIES.includes(props.category) ? props.category : undefined;
    const country: string | undefined = typeof props.country === 'string' && props.country ? props.country.toUpperCase() : undefined;
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (!['name', 'title', 'description', 'desc', 'category', 'country'].includes(k) && v != null && v !== '') extra[k] = v;
    }
    for (const [lon, lat] of coords) {
      points.push({ lon, lat, name: String(name), description: String(description), category, country, extra });
    }
  }
  return { points, warnings };
}
