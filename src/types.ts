// Zentrale Typen für den POI-Atlas.

export const CATEGORIES = [
  'mosque',
  'speedcam_fixed',
  'speedcam_mobile',
  'redlight',
  'tomb',
  'border_crossing',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  mosque: 'Moschee',
  speedcam_fixed: 'Blitzer (fix)',
  speedcam_mobile: 'Blitzer (mobil)',
  redlight: 'Rotlichtblitzer',
  tomb: 'Grab / Evliya',
  border_crossing: 'Grenzübergang',
  other: 'Sonstige',
};

// Ein roher, geparster Punkt aus einer Quelldatei (vor dem Merge).
export interface RawPoint {
  lon: number;
  lat: number;
  name: string;
  description: string;
  category?: Category;
  country?: string;
  extra?: Record<string, unknown>;
  note?: string;
}

export interface ParseResult {
  points: RawPoint[];
  warnings: string[];
}

// Klassifikation einer Datei für die Bestandsaufnahme.
export type SourceStatus =
  | 'imported'
  | 'duplicate-archive'
  | 'app-resource'
  | 'encrypted'
  | 'proprietary'
  | 'broken'
  | 'app-config'
  | 'media'
  | 'tool'
  | 'document'
  | 'notes'
  | 'system'
  | 'skipped';

export interface SourceRow {
  id: number;
  path: string;
  top_dir: string;
  kind: string;
  format: string;
  size: number;
  sha256: string;
  mtime: string;
  status: SourceStatus;
  note: string;
  record_count: number;
  imported_at: string | null;
}

export interface PoiRow {
  id: number;
  category: Category;
  name: string;
  description: string;
  country: string | null;
  lon: number;
  lat: number;
  dedup_key: string;
  tags: string | null;
  created_at: string;
  updated_at: string;
  deleted: number;
}
