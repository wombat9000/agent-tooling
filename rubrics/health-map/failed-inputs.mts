/** Work out which folder a run was for when it left no result, or none that names its folder. */
import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { compareCodepoint } from '../snapshot.mts';
import { cleanPath, type FailedInput, type ScanData, type SectionKind } from './scan-input.mts';

type Source = 'manifest' | 'file name';

export interface FailedSummary {
  /** Failed inputs placed by a manifest beside them, and by their own name. */
  byManifest: number;
  byName: number;
  /** Failed inputs that could not be placed. Their folders stay among those not scored. */
  unplaced: number;
}

const stemOf = (file: string): string => basename(file).replace(/\.json$/, '');
const flat = (text: string): string => text.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();

/** Folders that hold any of these files, at any depth. */
export function foldersOf(paths: readonly string[]): string[] {
  const out = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) out.add(parts.slice(0, i).join('/'));
  }
  return [...out].sort(compareCodepoint);
}

/** Lists of records in JSON files beside an input, whatever their keys are called. */
function manifestRecords(dir: string): Array<string[]> {
  return readdirSync(dir).filter((name) => name.endsWith('.json')).sort(compareCodepoint).flatMap((name) => {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((r) => r !== null && typeof r === 'object')
        .map((r: object) => Object.values(r).filter((v): v is string => typeof v === 'string'));
    } catch {
      return [];
    }
  });
}

/** The one folder a failed input was for, or null when that is not certain. */
export function placeFailedInput(file: string, folders: readonly string[], records: ReadonlyArray<readonly string[]>): { path: string; source: Source } | null {
  const stem = stemOf(file);
  const known = new Set(folders);
  const mine = records.filter((values) => values.some((v) => v === stem || v === basename(file)));
  const listed = [...new Set(mine.flatMap((values) => values.map(cleanPath).filter((v) => known.has(v))))];
  const named = folders.filter((folder) => flat(folder) === flat(stem));
  if (listed.length > 1 || (listed.length === 1 && named.length === 1 && named[0] !== listed[0])) return null;
  if (listed.length === 1) return { path: listed[0], source: 'manifest' };
  return named.length === 1 ? { path: named[0], source: 'file name' } : null;
}

/** An input in a folder of results was for the same kind of scan as they are, if they agree. */
function kindOf(input: FailedInput, data: ScanData): SectionKind | null {
  const beside = data.kindsByDir.get(dirname(input.file));
  return input.kind ?? (beside?.size === 1 ? [...beside][0] : null);
}

/** Add an unscored entry for every failed input that can be placed for certain. */
export function addFailedInputs(data: ScanData, folders: readonly string[]): FailedSummary {
  const summary: FailedSummary = { byManifest: 0, byName: 0, unplaced: 0 };
  const records = new Map<string, Array<string[]>>();
  for (const input of data.failedInputs) {
    const dir = dirname(input.file);
    if (!records.has(dir)) records.set(dir, manifestRecords(dir));
    const kind = kindOf(input, data);
    const place = kind === 'code' || kind === 'structure' ? placeFailedInput(input.file, folders, records.get(dir)!) : null;
    if (!place) {
      summary.unplaced += 1;
      continue;
    }
    if (place.source === 'manifest') summary.byManifest += 1;
    else summary.byName += 1;
    data.kinds.add(kind!);
    const entries = kind === 'code' ? data.modules : data.structures;
    // A result from another run of the same folder says more than this one.
    if (entries.has(place.path)) continue;
    entries.set(place.path, {
      path: place.path, targets: [place.path], status: 'error', scores: new Map(), unmeasured: [],
      reason: `${input.reason || 'its run left no result'} (folder known from ${place.source === 'manifest' ? 'the manifest beside the input' : "the input's file name"})`,
    });
  }
  return summary;
}
