import type { ParseResult, RawPoint } from '../types.ts';

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function firstTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? decode(m[1]) : '';
}

export function parseKml(text: string): ParseResult {
  const warnings: string[] = [];
  const points: RawPoint[] = [];
  const placemarks = text.match(/<Placemark[\s\S]*?<\/Placemark>/gi) ?? [];
  if (!placemarks.length) warnings.push('Keine Placemarks gefunden.');
  for (const pm of placemarks) {
    const name = firstTag(pm, 'name');
    const description = firstTag(pm, 'description');
    const coordBlock = firstTag(pm, 'coordinates');
    if (!coordBlock) continue;
    // Erste Koordinate-Tupel (lon,lat[,ele]); bei Linien/Flächen Mittelpunkt.
    const tuples = coordBlock.trim().split(/\s+/).map((t) => t.split(',').map(Number)).filter((a) => a.length >= 2 && a.every(Number.isFinite));
    if (!tuples.length) continue;
    let lon: number;
    let lat: number;
    if (tuples.length === 1) {
      [lon, lat] = tuples[0];
    } else {
      lon = tuples.reduce((s, t) => s + t[0], 0) / tuples.length;
      lat = tuples.reduce((s, t) => s + t[1], 0) / tuples.length;
    }
    points.push({ lon, lat, name, description });
  }
  return { points, warnings };
}
