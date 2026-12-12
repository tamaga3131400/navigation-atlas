import type { ParseResult, RawPoint } from '../types.ts';

// Sygic RUPI/UPI: Header (Kategoriename UTF-16, Icon, Metadaten), dann Records
// [typ=0x03][len u32][lon i32 /1e5][lat i32 /1e5][name UTF-16LE nullterminiert].
export function parseUpi(buf: Buffer): ParseResult {
  const warnings: string[] = [];
  const points: RawPoint[] = [];
  const n = buf.length;
  if (n < 16) return { points, warnings: ['UPI zu klein.'] };

  const readLen = (o: number) => buf.readUInt32LE(o + 1);
  const isPointType = (t: number) => t === 0x03 || t === 0x02;

  function chainEnd(start: number): number | null {
    let o = start;
    let count = 0;
    while (o < n) {
      if (!isPointType(buf[o])) return null;
      if (o + 5 > n) return null;
      const len = readLen(o);
      if (len < 13 || o + len > n) return null;
      o += len;
      count++;
    }
    return o === n && count > 0 ? count : null;
  }

  let start = -1;
  for (let s = 0; s < Math.min(400, n); s++) {
    if (chainEnd(s) != null) {
      start = s;
      break;
    }
  }
  if (start < 0) return { points, warnings: ['UPI-Record-Kette nicht gefunden (unbekanntes RUPI-Layout).'] };

  // Kategoriename aus Header (Hinweis für Kategorie/Land).
  let categoryName = '';
  try {
    const nameLen = buf[0];
    if (nameLen > 0 && nameLen < 200 && 1 + nameLen <= start) {
      categoryName = buf.subarray(1, 1 + nameLen).toString('utf16le').replace(/\0+$/, '');
    }
  } catch { /* ignore */ }

  let o = start;
  while (o < n) {
    const len = readLen(o);
    const lon = buf.readInt32LE(o + 5) / 1e5;
    const lat = buf.readInt32LE(o + 9) / 1e5;
    const name = buf.subarray(o + 13, o + len).toString('utf16le').replace(/\0+$/, '');
    points.push({ lon, lat, name, description: '', extra: categoryName ? { rupi_category: categoryName } : undefined });
    o += len;
  }
  return { points, warnings };
}
