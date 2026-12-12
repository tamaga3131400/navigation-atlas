import type { Category, RawPoint } from './types.ts';

// ---- Länderzuordnung -------------------------------------------------------
// Tokens, die in den Quelldaten als Länderkürzel auftauchen -> ISO-3166 alpha-2.
const COUNTRY_TOKENS: Record<string, string> = {
  D: 'DE', DE: 'DE', GER: 'DE',
  TR: 'TR', TUR: 'TR',
  F: 'FR', FR: 'FR', FRA: 'FR',
  NL: 'NL', NLD: 'NL', HOLL: 'NL',
  GB: 'GB', UK: 'GB', ENG: 'GB',
  BG: 'BG', BGR: 'BG',
  BA: 'BA', BIH: 'BA',
  PL: 'PL', POL: 'PL',
  CY: 'CY', CYP: 'CY',
  CDN: 'CA', CA: 'CA', CAN: 'CA',
  US: 'US', USA: 'US',
  AL: 'AL', ALB: 'AL',
  GR: 'GR', GRC: 'GR',
  HR: 'HR', HRV: 'HR',
  SRB: 'RS', RS: 'RS', SCG: 'RS',
  SLO: 'SI', SI: 'SI', SVN: 'SI',
  A: 'AT', AT: 'AT', AUT: 'AT', Osterreich: 'AT',
  CH: 'CH', CHE: 'CH', Schweiz: 'CH',
  I: 'IT', IT: 'IT', ITA: 'IT',
  E: 'ES', ES: 'ES', ESP: 'ES',
  B: 'BE', BE: 'BE', BEL: 'BE',
  L: 'LU', LU: 'LU', LUX: 'LU',
  DK: 'DK', DNK: 'DK',
  S: 'SE', SE: 'SE', SWE: 'SE',
  N: 'NO', NO: 'NO', NOR: 'NO',
  FI: 'FI', FIN: 'FI',
  EE: 'EE', EST: 'EE',
  LV: 'LV', LVA: 'LV',
  LT: 'LT', LTU: 'LT',
  H: 'HU', HU: 'HU', HUN: 'HU',
  CZ: 'CZ', CZE: 'CZ',
  SK: 'SK', SVK: 'SK',
  RO: 'RO', ROU: 'RO',
  RU: 'RU', RUS: 'RU',
  UA: 'UA', UKR: 'UA',
  PT: 'PT', PRT: 'PT',
  MT: 'MT', MLT: 'MT',
  AD: 'AD', AND: 'AD',
  AU: 'AU', AUS: 'AU',
  NZ: 'NZ', NZL: 'NZ',
  ZA: 'ZA', ZAF: 'ZA',
  BR: 'BR', BRA: 'BR',
  MK: 'MK', MKD: 'MK',
  ME: 'ME', MNE: 'ME',
  XK: 'XK', KS: 'XK',
  IE: 'IE', IRL: 'IE',
  IS: 'IS', ISL: 'IS',
  MD: 'MD', MDA: 'MD',
  BY: 'BY', BLR: 'BY',
  GE: 'GE', GEO: 'GE',
  AZ: 'AZ', AZE: 'AZ',
  KZ: 'KZ', UZ: 'UZ', TM: 'TM', KG: 'KG', TJ: 'TJ',
  SA: 'SA', SAU: 'SA', AE: 'AE', ARE: 'AE', QA: 'QA', KW: 'KW', BH: 'BH', OM: 'OM',
  IQ: 'IRQ', IR: 'IRN', SY: 'SYR', LB: 'LBN', JO: 'JOR', IL: 'ISR', PS: 'PSE',
  EG: 'EGY', LY: 'LBY', TN: 'TUN', DZ: 'DZA', MA: 'MAR',
  NG: 'NGA', GH: 'GHA', KE: 'KEN', TZ: 'TZA', UG: 'UGA', ET: 'ETH', SO: 'SOM',
  ID: 'IDN', MY: 'MYS', SG: 'SGP', TH: 'THA', VN: 'VNM', PH: 'PHL',
  CN: 'CHN', JP: 'JPN', KR: 'KOR', IN: 'IND', PK: 'PAK', BD: 'BGD', AF: 'AFG',
};
// Korrekturen für Tippfehler in der Tabelle oben (Werte müssen ISO2 sein).
const FIX_VALUE: Record<string, string> = { IRQ: 'IQ', IRN: 'IR', SYR: 'SY', LBN: 'LB', JOR: 'JO', ISR: 'IL', PSE: 'PS', EGY: 'EG', LBY: 'LY', TUN: 'TN', DZA: 'DZ', MAR: 'MA', NGA: 'NG', GHA: 'GH', KEN: 'KE', TZA: 'TZ', UGA: 'UG', ETH: 'ET', SOM: 'SO', IDN: 'ID', MYS: 'MY', SGP: 'SG', THA: 'TH', VNM: 'VN', PHL: 'PH', CHN: 'CN', JPN: 'JP', KOR: 'KR', IND: 'IN', PAK: 'PK', BGD: 'BD', AFG: 'AF' };

export function normalizeCountry(token: string): string | undefined {
  const t = token.trim();
  const v = COUNTRY_TOKENS[t] ?? COUNTRY_TOKENS[t.toUpperCase()];
  if (!v) return undefined;
  return FIX_VALUE[v] ?? v;
}

const GENERIC_NAMES = new Set([
  'moschee', 'mosque', 'mosque (moschee)', 'cami', 'camii', 'cami ', 'dzamija', 'džamija',
  'masjid', 'mesjid', 'point', 'mosque point', 'islam', 'muslim', 'religious-muslim',
  'blitzer', 'speedcam', 'speed cam', 'safety cam', 'safetycamera', 'radar', 'autovelox',
  'flitspaal', 'fartkamera', 'fartsboks', 'kamerat', 'redlight', 'red light', 'rotlicht',
  'kabir', 'grab', 'tomb', 'evliya', 'border crossing', 'grenzübergang', 'grenz',
]);

export function isGenericName(s: string): boolean {
  return GENERIC_NAMES.has(cleanText(s).toLowerCase());
}

// HTML-Entities dekodieren, POIplaza-'$'->'ß', Whitespace glätten.
export function cleanText(input: string): string {
  if (!input) return '';
  let s = input;
  s = s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeChar(parseInt(h, 16)));
  s = s.replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)));
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
  // HTML-Tags entfernen (Quelldaten enthalten teils <br> und Markup).
  s = s.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ');
  // POIplaza ersetzt 'ß' durch '$' zwischen Buchstaben (stra$e -> straße).
  s = s.replace(/([A-Za-zÄÖÜäöü])\$([A-Za-zÄÖÜäöü])/g, '$1ß$2');
  s = s.replace(/;;+\s*$/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^["']+|["']+$/g, '').trim();
  return s;
}

function safeChar(cp: number): string {
  try {
    return cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : '';
  } catch {
    return '';
  }
}

// Länderkürzel aus Name/Beschreibung extrahieren: "D-...", "[GB-...]", "(AL-GR)", "TR-Turkey", "F543 ...".
export function extractCountry(...texts: (string | undefined)[]): string | undefined {
  for (const raw of texts) {
    if (!raw) continue;
    const s = raw;
    // [XX-...] oder (XX-...) oder führendes XX-
    const bracket = s.match(/[\[(]\s*([A-Za-z]{2,4})\s*[-–]/);
    if (bracket) {
      const c = normalizeCountry(bracket[1]);
      if (c) return c;
    }
    const lead = s.match(/^\s*([A-Za-z]{2,4})\s*[-–]\s*\S/);
    if (lead) {
      const c = normalizeCountry(lead[1]);
      if (c) return c;
    }
    // "F543 BEAUCOURT" (französische Postleitzahl)
    if (/\bF\d{2,5}\b/.test(s)) return 'FR';
    // ausgeschriebene Ländernamen
    const named: [RegExp, string][] = [
      [/turkey|türkei|turkei/i, 'TR'],
      [/deutschland|germany/i, 'DE'],
      [/schweiz|switzerland|suisse/i, 'CH'],
      [/osterreich|österreich|austria/i, 'AT'],
      [/niederlande|holland|netherlands/i, 'NL'],
      [/england|uk|united kingdom|britain/i, 'GB'],
      [/kanada|canada/i, 'CA'],
      [/zypern|cyprus|kibris/i, 'CY'],
      [/polen|poland|polanya/i, 'PL'],
      [/bosnien|bosnia|bih/i, 'BA'],
      [/bulgarien|bulgaria/i, 'BG'],
      [/frankreich|france/i, 'FR'],
      [/italien|italy|italia/i, 'IT'],
      [/griechenland|greece/i, 'GR'],
      [/albanien|albania/i, 'AL'],
      [/kroatien|croatia/i, 'HR'],
      [/serbien|serbia/i, 'RS'],
      [/slowenien|slovenia/i, 'SI'],
      [/spanien|spain|espana/i, 'ES'],
      [/portugal/i, 'PT'],
    ];
    for (const [re, iso] of named) if (re.test(s)) return iso;
  }
  return undefined;
}

const CAT_KEYWORDS: [Category, RegExp][] = [
  ['redlight', /red\s*light|redlight|rotlicht|feu\s*rouge|semaforo|kırmızı\s*ışık/i],
  ['speedcam_mobile', /mobile\s*speed|mobilespeed|mobiler\s*blitzer|speedcam.*mobile|mobile.*speedcam/i],
  ['speedcam_fixed', /speed\s*cam|speedcam|blitzer|radar|autovelox|flitspaal|fartkamera|fartsboks|kamerat|safety\s*cam|safetycamera|staren\s*kontrol|eds/i],
  ['border_crossing', /border\s*crossing|grenzübergang|grenz[uü]bergang|border\s*control|határ|granica/i],
  ['tomb', /kabir|kabr|evliya|türbe|turbe|grave|tomb|maqam|mezar|kabirleri/i],
  ['mosque', /moschee|mosque|cami|camii|dzamija|džamija|masjid|mesjid|mescid|islamic|islam|muslim|tekk?e|zawiya|religious-muslim/i],
];

export function inferCategory(...texts: (string | undefined)[]): Category | undefined {
  const joined = texts.filter(Boolean).join(' ');
  for (const [cat, re] of CAT_KEYWORDS) if (re.test(joined)) return cat;
  return undefined;
}

export function dedupKey(category: string, lon: number, lat: number): string {
  return `${category}:${lon.toFixed(4)}:${lat.toFixed(4)}`;
}

// Haversine-Distanz in Metern.
export function distanceM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Besten (informativsten) Namen aus Kandidaten wählen.
export function pickBestName(candidates: (string | undefined)[]): string {
  let best = '';
  let bestScore = -Infinity;
  for (const c of candidates) {
    const s = cleanText(c ?? '');
    if (!s) continue;
    let score = Math.min(s.length, 80);
    if (isGenericName(s)) score -= 100;
    if (/^\d/.test(s)) score -= 5;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

// Anzeigename: wenn Name generisch ("Moschee") und Beschreibung konkret, Beschreibung nutzen.
export function displayName(name: string, description: string): string {
  const n = cleanText(name);
  const d = cleanText(description);
  if (isGenericName(n) && d && !isGenericName(d)) return d;
  return n || d;
}

export function validCoord(lon: number, lat: number): boolean {
  return (
    Number.isFinite(lon) && Number.isFinite(lat) &&
    lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90 &&
    !(lon === 0 && lat === 0)
  );
}

// Beschädigte Koordinaten reparieren: "514.465.200" (Tausenderpunkte) -> 51.44652.
export function repairNumber(token: string): { value: number; repaired: boolean } | null {
  const t = token.trim().replace(',', '.');
  const direct = Number(t);
  if (Number.isFinite(direct) && t !== '') return { value: direct, repaired: false };
  const dots = (t.match(/\./g) ?? []).length;
  if (dots >= 2) {
    const digits = t.replace(/[^0-9-]/g, '');
    const n = Number(digits);
    if (Number.isFinite(n)) {
      const cand = n / 1e7;
      if (Math.abs(cand) <= 180) return { value: cand, repaired: true };
    }
  }
  return null;
}

export function normalizePoint(p: RawPoint): RawPoint {
  return {
    ...p,
    name: cleanText(p.name),
    description: cleanText(p.description),
  };
}
