import type { ParseResult, RawPoint } from '../types.ts';
import { repairNumber, validCoord } from '../normalize.ts';

export interface CsvLayout {
  delimiter: string;
  header: boolean;
  lon: number | string;
  lat: number | string;
  name?: number | string;
  desc?: number | string;
  combined?: number | string; // Spalte "lon,lat" in einem Feld
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

// RFC4180-artiger Tokenizer: Quotes, ""-Escapes, eingebettete Delimiter/Newlines.
export function tokenize(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = stripBom(text);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const line = stripBom(text).split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const counts: [string, number][] = [',', ';', '\t', '|'].map((d) => {
    let n = 0;
    let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === d && !q) n++;
    }
    return [d, n];
  });
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

const HEADER_WORDS = new Set([
  'lon', 'lng', 'long', 'longitude', 'longi', 'x', 'lat', 'latitude', 'lati', 'y',
  'name', 'title', 'description', 'desc', 'beschreibung', 'bezeichnung', 'geometry',
  'marker-symbol', 'marker-color', 'marker-size', 'kategori', 'isim', 'point',
  'point/coordinates', 'description/__cdata', 'metadata/telephone', 'field5', 'field6',
  'latit', 'longit', 'cami',
]);

function looksLikeHeader(fields: string[]): boolean {
  const norm = fields.map((f) => f.trim().toLowerCase().replace(/^["']|["']$/g, ''));
  const hits = norm.filter((f) => HEADER_WORDS.has(f)).length;
  const numeric = norm.filter((f) => f !== '' && Number.isFinite(Number(f.replace(',', '.')))).length;
  return hits >= 1 && numeric === 0 && norm.some((f) => f !== '');
}

function colIndex(layoutVal: number | string | undefined, header: string[] | null): number {
  if (layoutVal == null) return -1;
  if (typeof layoutVal === 'number') return layoutVal;
  if (!header) return -1;
  const target = layoutVal.toLowerCase();
  return header.findIndex((h) => h.trim().toLowerCase().replace(/^["']|["']$/g, '') === target);
}

// Automatische Layout-Erkennung für headerlose CSVs.
export function autoLayout(rows: string[][], delimiter: string): CsvLayout {
  const width = Math.max(...rows.map((r) => r.length));
  const numericFrac: number[] = [];
  const maxAbs: number[] = [];
  for (let c = 0; c < width; c++) {
    let num = 0;
    let tot = 0;
    let mx = 0;
    for (const r of rows) {
      const v = r[c]?.trim();
      if (v == null || v === '') continue;
      tot++;
      const rep = repairNumber(v.replace(/^["']|["']$/g, ''));
      if (rep && Number.isFinite(rep.value)) {
        num++;
        mx = Math.max(mx, Math.abs(rep.value));
      }
    }
    numericFrac[c] = tot ? num / tot : 0;
    maxAbs[c] = mx;
  }
  const numCols = numericFrac.map((f, i) => (f > 0.8 ? i : -1)).filter((i) => i >= 0);
  // Koordinatenspalten: numerisch, plausible Werte.
  const coordCols = numCols.filter((c) => maxAbs[c] <= 180 && maxAbs[c] > 0.0001);
  let lonCol = -1;
  let latCol = -1;
  const over90 = coordCols.filter((c) => maxAbs[c] > 90);
  if (over90.length >= 1) {
    lonCol = over90[0];
    latCol = coordCols.find((c) => c !== lonCol) ?? -1;
  } else if (coordCols.length >= 2) {
    // Beide <=90: Reihenfolge-Heuristik. Semikolon-Dateien hier oft lat;lon.
    if (delimiter === ';') {
      latCol = coordCols[0];
      lonCol = coordCols[1];
    } else {
      lonCol = coordCols[0];
      latCol = coordCols[1];
    }
  }
  // Name/Beschreibung: erste nicht-numerische, nicht-leere Spalten.
  const textCols = [];
  for (let c = 0; c < width; c++) {
    if (c === lonCol || c === latCol) continue;
    if (numericFrac[c] > 0.8) continue;
    const nonEmpty = rows.some((r) => (r[c]?.trim() ?? '') !== '');
    if (nonEmpty) textCols.push(c);
  }
  return {
    delimiter,
    header: false,
    lon: lonCol,
    lat: latCol,
    name: textCols[0],
    desc: textCols[1],
  };
}

export function parseCsv(text: string, override?: Partial<CsvLayout>): ParseResult & { layout: CsvLayout } {
  const warnings: string[] = [];
  const points: RawPoint[] = [];
  const delimiter = override?.delimiter ?? detectDelimiter(text);
  const rows = tokenize(text, delimiter);
  if (!rows.length) return { points, warnings: ['Leere CSV.'], layout: { delimiter, header: false, lon: -1, lat: -1 } };

  let header: string[] | null = null;
  let dataRows = rows;
  const headerDetected = override?.header ?? looksLikeHeader(rows[0]);
  if (headerDetected) {
    header = rows[0].map((h) => h.trim().replace(/^["']|["']$/g, ''));
    dataRows = rows.slice(1);
  }

  let layout: CsvLayout;
  if (override && (override.lon != null || override.combined != null)) {
    layout = { delimiter, header: headerDetected, lon: -1, lat: -1, ...override };
  } else if (header) {
    const find = (...names: string[]) => {
      for (const n of names) {
        const i = header!.findIndex((h) => h.toLowerCase() === n);
        if (i >= 0) return i;
      }
      return undefined;
    };
    const combined = find('point/coordinates', 'coordinates', 'coords');
    layout = {
      delimiter,
      header: true,
      lon: find('lon', 'longitude', 'longi', 'longit', 'lng', 'long', 'x') ?? -1,
      lat: find('lat', 'latitude', 'lati', 'latit', 'y') ?? -1,
      name: find('name', 'title', 'bezeichnung'),
      desc: find('description', 'description/__cdata', 'desc', 'beschreibung'),
      combined,
    };
  } else {
    layout = autoLayout(dataRows.length ? dataRows : rows, delimiter);
  }

  const li = colIndex(layout.lon, header);
  const ai = colIndex(layout.lat, header);
  const ni = colIndex(layout.name, header);
  const di = colIndex(layout.desc, header);
  const ci = colIndex(layout.combined, header);

  let repairedCount = 0;
  let skipped = 0;
  for (const r of dataRows) {
    let lon: number | null = null;
    let lat: number | null = null;
    let repaired = false;
    if (ci >= 0 && r[ci]) {
      const parts = r[ci].split(',');
      const a = repairNumber(parts[0] ?? '');
      const b = repairNumber(parts[1] ?? '');
      if (a && b) {
        lon = a.value;
        lat = b.value;
        repaired = a.repaired || b.repaired;
      }
    } else if (li >= 0 && ai >= 0) {
      const a = repairNumber(r[li] ?? '');
      const b = repairNumber(r[ai] ?? '');
      if (a && b) {
        lon = a.value;
        lat = b.value;
        repaired = a.repaired || b.repaired;
      }
    }
    if (lon == null || lat == null || !validCoord(lon, lat)) {
      skipped++;
      continue;
    }
    if (repaired) repairedCount++;
    const name = ni >= 0 ? (r[ni] ?? '') : '';
    const description = di >= 0 ? (r[di] ?? '') : '';
    points.push({
      lon,
      lat,
      name,
      description,
      note: repaired ? 'Koordinate repariert (Tausenderpunkte)' : undefined,
    });
  }
  if (repairedCount) warnings.push(`${repairedCount} Koordinaten repariert (beschädigte Zahlenformatierung).`);
  if (skipped) warnings.push(`${skipped} Zeilen übersprungen (keine gültigen Koordinaten).`);
  if (li < 0 && ci < 0) warnings.push('Keine Längen-/Breitenspalten erkannt.');
  return { points, warnings, layout };
}
