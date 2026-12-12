import type { ParseResult, RawPoint } from '../types.ts';

// TomTom OV2: entweder einfache Punkt-Records (typ 0x02) oder ein Baum aus
// Bounding-Box-Knoten (typ 0x01) mit Punkt-Blättern. Koordinaten als int32 /1e5.
// Hinweis: Offizielle TomTom-Speedcam-OV2 sind zusätzlich pro-Datei verschlüsselt
// und werden hier nicht erkannt (chain/parse schlägt fehl -> Warnung).
export function parseOv2(buf: Buffer): ParseResult {
  const warnings: string[] = [];
  const points: RawPoint[] = [];
  const n = buf.length;
  let visited = 0;

  function rec(o: number, end: number, depth: number): void {
    if (depth > 40) return;
    while (o + 5 <= end) {
      const type = buf[o];
      const len = buf.readUInt32LE(o + 1);
      if (len < 5 || o + len > end) {
        // Ungültige Struktur -> abbrechen (verschlüsselt oder fremdes Format).
        if (points.length === 0 && o === 0) warnings.push('OV2-Struktur ungültig (evtl. verschlüsselt).');
        return;
      }
      visited++;
      if (type === 0x02) {
        if (o + 13 <= end) {
          const lon = buf.readInt32LE(o + 5) / 1e5;
          const lat = buf.readInt32LE(o + 9) / 1e5;
          let z = o + 13;
          while (z < o + len && buf[z] !== 0) z++;
          const name = buf.subarray(o + 13, z).toString('latin1');
          points.push({ lon, lat, name, description: '' });
        }
      } else if (type === 0x01) {
        rec(o + 21, o + len, depth + 1);
      }
      // type 0x00 (gelöscht) und andere: überspringen.
      o += len;
    }
  }

  rec(0, n, 0);
  if (!points.length && !warnings.length) warnings.push('Keine OV2-Punkte gefunden.');
  return { points, warnings };
}
