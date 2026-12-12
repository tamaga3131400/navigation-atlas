import type { Category } from './types.ts';
import { CATEGORY_LABEL } from './types.ts';
import { displayName, cleanText } from './normalize.ts';

export interface ExportPoi {
  name: string;
  description: string;
  category: Category;
  country: string | null;
  lon: number;
  lat: number;
}

export const EXPORT_FORMATS = ['csv', 'garmin', 'geojson', 'kml', 'gpx', 'ov2', 'upi'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const FORMAT_LABEL: Record<ExportFormat, string> = {
  csv: 'CSV (vollständig)',
  garmin: 'Garmin/Navman CSV',
  geojson: 'GeoJSON',
  kml: 'KML (Google Earth)',
  gpx: 'GPX (GPS)',
  ov2: 'TomTom OV2 (plain)',
  upi: 'Sygic UPI/RUPI',
};

function csvCell(s: string): string {
  const v = s ?? '';
  return /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function xmlEsc(s: string): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function label(p: ExportPoi): string {
  return displayName(p.name, p.description) || CATEGORY_LABEL[p.category] || 'POI';
}

export function toCsv(pois: ExportPoi[]): string {
  const head = 'name,description,category,country,lon,lat';
  const lines = pois.map((p) =>
    [csvCell(label(p)), csvCell(p.description), csvCell(p.category), csvCell(p.country ?? ''), p.lon, p.lat].join(','),
  );
  // UTF-8 BOM, damit Excel/Numbers die Kodierung korrekt erkennen.
  return '\uFEFF' + [head, ...lines].join('\n') + '\n';
}

// Excel-freundliche Variante (deutsches Gebietsschema): Semikolon-Trennung + BOM.
export function toCsvExcel(pois: ExportPoi[]): string {
  const head = 'name;description;category;country;lon;lat';
  const lines = pois.map((p) =>
    [csvCell(label(p)), csvCell(p.description), csvCell(p.category), csvCell(p.country ?? ''), p.lon, p.lat].join(';'),
  );
  return '\uFEFF' + [head, ...lines].join('\r\n') + '\r\n';
}

export function toGarmin(pois: ExportPoi[]): string {
  // Garmin POI-Loader: lon,lat,name,description
  const lines = pois.map((p) => [p.lon, p.lat, csvCell(label(p)), csvCell(p.description)].join(','));
  return lines.join('\n') + '\n';
}

export function toGeoJSON(pois: ExportPoi[]): string {
  const fc = {
    type: 'FeatureCollection',
    features: pois.map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: {
        name: label(p),
        description: p.description,
        category: p.category,
        country: p.country,
      },
    })),
  };
  return JSON.stringify(fc, null, 2);
}

export function toKml(pois: ExportPoi[]): string {
  const pm = pois
    .map(
      (p) =>
        `<Placemark><name>${xmlEsc(label(p))}</name><description>${xmlEsc(p.description)}</description>` +
        `<Point><coordinates>${p.lon},${p.lat},0</coordinates></Point></Placemark>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Atlas Export</name>${pm}</Document></kml>\n`;
}

export function toGpx(pois: ExportPoi[]): string {
  const wpt = pois
    .map(
      (p) =>
        `<wpt lat="${p.lat}" lon="${p.lon}"><name>${xmlEsc(label(p))}</name><desc>${xmlEsc(p.description)}</desc>` +
        `<type>${xmlEsc(p.category)}</type></wpt>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Navigation Atlas" xmlns="http://www.topografix.com/GPX/1/1">${wpt}</gpx>\n`;
}

// TomTom OV2: einfache Punkt-Records [02][len u32][lon i32][lat i32][name latin1 null].
export function toOv2(pois: ExportPoi[]): Buffer {
  const chunks: Buffer[] = [];
  for (const p of pois) {
    const nameBuf = Buffer.from(label(p).replace(/ß/g, 'ss'), 'latin1');
    const len = 13 + nameBuf.length + 1;
    const rec = Buffer.alloc(len);
    rec[0] = 0x02;
    rec.writeUInt32LE(len, 1);
    rec.writeInt32LE(Math.round(p.lon * 1e5), 5);
    rec.writeInt32LE(Math.round(p.lat * 1e5), 9);
    nameBuf.copy(rec, 13);
    rec[len - 1] = 0;
    chunks.push(rec);
  }
  return Buffer.concat(chunks);
}

// Sygic UPI/RUPI: Header + Records [03][len u32][lon i32][lat i32][name utf16le null].
export function toUpi(pois: ExportPoi[], categoryName = 'Atlas POI', iconName = 'atlas.bmp'): Buffer {
  const nameU16 = Buffer.from(categoryName + '\0', 'utf16le');
  const iconU16 = Buffer.from(iconName + '\0', 'utf16le');
  const header = Buffer.concat([
    Buffer.from([nameU16.length]),
    nameU16,
    Buffer.from([0x02, 0, 0, 0, 0, 0x01, 0x08, 0x02, 0, 0]),
    Buffer.from([iconU16.length]),
    iconU16,
    Buffer.alloc(21),
  ]);
  const chunks: Buffer[] = [header];
  for (const p of pois) {
    const nameBuf = Buffer.from(label(p) + '\0', 'utf16le');
    const len = 13 + nameBuf.length;
    const rec = Buffer.alloc(len);
    rec[0] = 0x03;
    rec.writeUInt32LE(len, 1);
    rec.writeInt32LE(Math.round(p.lon * 1e5), 5);
    rec.writeInt32LE(Math.round(p.lat * 1e5), 9);
    nameBuf.copy(rec, 13);
    chunks.push(rec);
  }
  return Buffer.concat(chunks);
}

export function exportPois(format: ExportFormat, pois: ExportPoi[], excel = false): { body: Buffer | string; mime: string; ext: string } {
  switch (format) {
    case 'csv':
      return { body: excel ? toCsvExcel(pois) : toCsv(pois), mime: 'text/csv; charset=utf-8', ext: 'csv' };
    case 'garmin':
      return { body: toGarmin(pois), mime: 'text/csv; charset=utf-8', ext: 'csv' };
    case 'geojson':
      return { body: toGeoJSON(pois), mime: 'application/geo+json; charset=utf-8', ext: 'geojson' };
    case 'kml':
      return { body: toKml(pois), mime: 'application/vnd.google-earth.kml+xml; charset=utf-8', ext: 'kml' };
    case 'gpx':
      return { body: toGpx(pois), mime: 'application/gpx+xml; charset=utf-8', ext: 'gpx' };
    case 'ov2':
      return { body: toOv2(pois), mime: 'application/octet-stream', ext: 'ov2' };
    case 'upi':
      return { body: toUpi(pois), mime: 'application/octet-stream', ext: 'upi' };
  }
}
