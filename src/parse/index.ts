import type { ParseResult } from '../types.ts';
import { parseGeoJSON } from './geojson.ts';
import { parseCsv, type CsvLayout } from './csv.ts';
import { parseKml } from './kml.ts';
import { parseUpi } from './upi.ts';
import { parseOv2 } from './ov2.ts';

export function decodeText(buf: Buffer): string {
  let b = buf;
  // UTF-8 BOM auf Byte-Ebene entfernen (auch wenn später latin1-Fallback greift).
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const utf8 = b.toString('utf8');
  const fffd = (utf8.match(/\uFFFD/g) ?? []).length;
  // UTF-8 bevorzugen: nur bei vielen Ersatzzeichen (echte latin1/1252-Datei) Fallback,
  // damit gültige Umlaute in überwiegend UTF-8-Dateien nicht zerstört werden.
  if (fffd > 0 && fffd / Math.max(1, utf8.length) > 0.004) return b.toString('latin1');
  return utf8.charCodeAt(0) === 0xfeff ? utf8.slice(1) : utf8;
}

export interface DispatchResult {
  result: ParseResult;
  format: string;
}

export function parseByExtension(
  filename: string,
  buf: Buffer,
  csvOverride?: Partial<CsvLayout>,
): DispatchResult {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  const text = () => decodeText(buf);
  switch (ext) {
    case 'ov2':
      return { result: parseOv2(buf), format: 'TomTom OV2' };
    case 'upi':
    case 'rupi':
      return { result: parseUpi(buf), format: 'Sygic UPI/RUPI' };
    case 'kml':
      return { result: parseKml(text()), format: 'KML' };
    case 'geojson':
      return { result: parseGeoJSON(text()), format: 'GeoJSON' };
    case 'json': {
      const t = text();
      if (/FeatureCollection|"features"|"geometry"/.test(t)) return { result: parseGeoJSON(t), format: 'GeoJSON' };
      return { result: parseGeoJSON(t), format: 'JSON' };
    }
    case 'csv':
    case 'asc':
    case 'txt':
      return { result: parseCsv(text(), csvOverride), format: ext === 'asc' ? 'ASC (CSV)' : 'CSV' };
    default: {
      const t = text();
      if (/^\s*[{[]/.test(t) && /"features"|"geometry"|FeatureCollection/.test(t)) return { result: parseGeoJSON(t), format: 'GeoJSON' };
      if (/<kml|<Placemark/i.test(t)) return { result: parseKml(t), format: 'KML' };
      return { result: parseCsv(t, csvOverride), format: 'CSV' };
    }
  }
}

export { parseCsv, parseGeoJSON, parseKml, parseUpi, parseOv2 };
export type { CsvLayout };
