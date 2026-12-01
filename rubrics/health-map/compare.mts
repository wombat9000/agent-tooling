/** Match files across two scanned commits and say what happened to each criterion. No layout, no HTML. */
import { compareCodepoint } from '../snapshot.mts';
import { groupFiles, groupTitle, shortNames, summariseMissing } from './groups.mts';
import { MIN_LINES, unknownReason } from './model.mts';
import type { ScanData, ScanEntry, Score } from './scan-input.mts';

/** A score that moves this far or less is drawn as unchanged, when the two scans cannot say better. */
export const NOISE_POINTS = 8;
/** Scores below a bar in unchanged files that it takes to measure the noise instead. */
export const MIN_NOISE_SAMPLES = 50;
/** The measured noise covers this share of those moves; the rest are outliers. */
const NOISE_QUANTILE = 0.9;

export interface Noise {
  points: number;
  measured: boolean;
  samples: number;
  /** Largest move among the samples. */
  largest: number;
  /** Samples that were below the bar in one scan and not in the other. */
  crossed: number;
}

export interface SideFile {
  path: string;
  lines: number;
  /** Null when this side was not scored, which says nothing about the file. */
  scores: ReadonlyMap<string, Score> | null;
  why: string;
}

export type Part = 'still' | 'improved' | 'regressed' | 'unknown';
/** What became of one criterion in one file. */
export type Outcome = 'still' | 'within-noise' | 'same-content' | 'improved' | 'regressed' | 'deleted' | 'new' | 'unknown-before' | 'unknown-after';

export interface ComparedCriterion {
  check: string;
  before: Score | null;
  after: Score | null;
  outcome: Outcome;
  /** Points below the bar that stayed, went away, came, or cannot be compared. */
  parts: Partial<Record<Part, number>>;
}

/** Whether both sides have the file, and if not, what is missing. */
export type Presence = 'both' | 'deleted' | 'new' | 'unknown-before' | 'unknown-after';

export interface ComparedFile {
  /** Path after, or before when the file was deleted. */
  path: string;
  name: string;
  before: SideFile | null;
  after: SideFile | null;
  renamed: boolean;
  /** Identical content on both sides, so any difference comes from the judge. */
  sameContent: boolean;
  presence: Presence;
  criteria: ComparedCriterion[];
  drawn: boolean;
  /** The longer side. */
  lines: number;
}

export interface SideInput {
  scan: ScanData;
  lines: ReadonlyMap<string, number>;
  eligible: readonly string[];
  generated: ReadonlySet<string>;
  blobs: ReadonlyMap<string, string>;
}

export interface CompareModel {
  files: ComparedFile[];
  groups: Array<{ label: string; title: string; files: ComparedFile[] }>;
  noise: Noise;
  /** Files in neither scan: said in words, not drawn. */
  neverScanned: Array<{ path: string; files: number }>;
  renamed: number;
  /** Differences between the two scans that make them hard to compare. */
  mismatches: string[];
  generatedExcluded: number;
}

const TOO_SHORT = `under ${MIN_LINES} lines`;
const NOT_IN_SCAN = 'not in the scan';

const gap = (s: Score | null | undefined): number => (s ? Math.max(0, s.bar - s.score) : 0);
const round = (n: number): number => Math.round(n * 10) / 10;

function readSide(input: SideInput, isTest: (path: string) => boolean): Map<string, SideFile> {
  const out = new Map<string, SideFile>();
  const paths = [...new Set([...input.eligible, ...input.scan.files.keys()])].sort(compareCodepoint);
  for (const path of paths) {
    const lines = input.lines.get(path);
    if (lines === undefined || isTest(path) || input.scan.testFiles.has(path) || input.generated.has(path)) continue;
    const entry: ScanEntry | undefined = input.scan.files.get(path);
    const why = entry ? unknownReason(entry) : NOT_IN_SCAN;
    // Too short to judge by: a file cut to a one-line re-export is neither better nor worse for its score.
    out.set(path, lines < MIN_LINES
      ? { path, lines, scores: null, why: TOO_SHORT }
      : { path, lines, scores: entry && why === '' ? entry.scores : null, why });
  }
  return out;
}

type Pair = [SideFile | null, SideFile | null];

/** How far scores below a bar move when the content does not. */
export function measureNoise(pairs: readonly Pair[]): Noise {
  const moves: number[] = [];
  let crossed = 0;
  for (const [before, after] of pairs) {
    for (const [check, x] of before?.scores ?? []) {
      const y = after?.scores?.get(check);
      if (!y || (gap(x) === 0 && gap(y) === 0)) continue;
      moves.push(Math.abs(y.score - x.score));
      if ((gap(x) === 0) !== (gap(y) === 0)) crossed += 1;
    }
  }
  moves.sort((a, b) => a - b);
  const measured = moves.length >= MIN_NOISE_SAMPLES;
  return {
    points: measured ? round(moves[Math.ceil(NOISE_QUANTILE * moves.length) - 1]) : NOISE_POINTS,
    measured, samples: moves.length, largest: round(moves[moves.length - 1] ?? 0), crossed,
  };
}

/** Null when there is nothing to draw: no shortfall on any side that was scored. */
export function compareCriterion(check: string, before: Score | null, after: Score | null, presence: Presence, sameContent: boolean, noise: number): ComparedCriterion | null {
  const x = gap(before);
  const y = gap(after);
  const make = (outcome: Outcome, parts: ComparedCriterion['parts']): ComparedCriterion => ({ check, before, after, outcome, parts });
  if (sameContent && before && after) return x > 0 ? make('same-content', { still: x }) : null;
  if (x === 0 && y === 0) return null;
  if (presence === 'deleted') return make('deleted', { improved: x });
  if (presence === 'new') return make('new', { regressed: y });
  // Scored on one side only, as a file or just for this criterion: neither better nor worse.
  if (!after) return make('unknown-after', { unknown: x });
  if (!before) return make('unknown-before', { unknown: y });
  // Small moves keep the first length, so judge noise draws no change. A crossing keeps the failing side's.
  if (Math.abs(after.score - before.score) <= noise) return make('within-noise', { still: x || y });
  const parts = { still: Math.min(x, y), improved: Math.max(0, x - y), regressed: Math.max(0, y - x) };
  return make(x > y ? 'improved' : y > x ? 'regressed' : 'still', parts);
}

function presenceOf(before: SideFile | null, after: SideFile | null): Presence {
  if (!before) return after!.scores ? 'new' : 'unknown-after';
  if (!after) return before.scores ? 'deleted' : 'unknown-before';
  return !before.scores ? 'unknown-before' : !after.scores ? 'unknown-after' : 'both';
}

function compareFile(before: SideFile | null, after: SideFile | null, sameContent: boolean, noise: number): Pick<ComparedFile, 'presence' | 'criteria'> {
  // Unchanged content keeps its first verdict, also when the second scan has none.
  const kept = sameContent && before?.scores && after && !after.scores ? { ...after, scores: before.scores } : after;
  const presence = presenceOf(before, kept);
  const checks = [...new Set([...before?.scores?.keys() ?? [], ...kept?.scores?.keys() ?? []])].sort(compareCodepoint);
  const criteria = checks
    .map((check) => compareCriterion(check, before?.scores?.get(check) ?? null, kept?.scores?.get(check) ?? null, presence, sameContent, noise))
    .filter((c): c is ComparedCriterion => c !== null);
  return { presence, criteria };
}

/** Points of one kind in a file, for ordering bars. */
export const pointsOf = (file: ComparedFile, ...kinds: readonly Part[]): number =>
  file.criteria.reduce((sum, c) => sum + kinds.reduce((s, k) => s + (c.parts[k] ?? 0), 0), 0);

const SECTIONS: readonly Part[] = ['still', 'unknown', 'improved', 'regressed'];

/** One contiguous run per colour; inside it, the lowest score nearest the line. */
export function partsInOrder(file: ComparedFile): Array<{ part: Part; check: string; points: number }> {
  const worst = (c: ComparedCriterion): number => Math.min(c.before?.score ?? 100, c.after?.score ?? 100);
  const sorted = [...file.criteria].sort((a, b) => worst(a) - worst(b) || compareCodepoint(a.check, b.check));
  return SECTIONS.flatMap((part) => sorted.filter((c) => (c.parts[part] ?? 0) > 0).map((c) => ({ part, check: c.check, points: round(c.parts[part]!) })));
}

/** Anything that differs between the scans themselves, apart from the code. */
export function scanMismatches(before: ScanData, after: ScanData): string[] {
  const out: string[] = [];
  const compare = (what: string, a: readonly string[], b: readonly string[]): void => {
    if (a.join('|') !== b.join('|')) out.push(`${what}: ${a.join(', ') || 'none'} before, ${b.join(', ') || 'none'} after`);
  };
  compare('Model', before.models.file, after.models.file);
  compare('Judge settings', before.settings, after.settings);
  compare('Excluded checks', before.excludedChecks, after.excludedChecks);
  return out;
}

function matchFiles(before: SideInput, after: SideInput, renames: ReadonlyMap<string, string>, isTest: (path: string) => boolean): Pair[] {
  const left = readSide(before, isTest);
  const right = readSide(after, isTest);
  const pairs: Pair[] = [];
  const matched = new Set<string>();
  // A file that exists but is off the page (say, moved among the tests) is unknown there, not absent.
  const offPage = (path: string | undefined, lines: number, side: SideInput): SideFile | null =>
    (path !== undefined && side.blobs.has(path)
      ? { path, lines, scores: null, why: 'a test or other file left off this page' } : null);
  for (const [path, file] of left) {
    const target = after.blobs.has(path) ? path : renames.get(path);
    const other = target !== undefined && !matched.has(target) ? right.get(target) ?? null : null;
    if (other) matched.add(other.path);
    pairs.push([file, other ?? offPage(target !== undefined && matched.has(target) ? undefined : target, file.lines, after)]);
  }
  const sources = new Map([...renames].map(([from, to]) => [to, from]));
  for (const [path, file] of right) {
    if (!matched.has(path)) pairs.push([offPage(before.blobs.has(path) ? path : sources.get(path), file.lines, before), file]);
  }
  return pairs;
}

export function compareScans(
  before: SideInput,
  after: SideInput,
  renames: ReadonlyMap<string, string>,
  isTest: (path: string) => boolean,
): CompareModel {
  const pairs = matchFiles(before, after, renames, isTest)
    .filter(([b, a]) => Math.max(b?.lines ?? 0, a?.lines ?? 0) >= MIN_LINES);
  const isSame = ([b, a]: Pair): boolean => b !== null && a !== null && before.blobs.get(b.path) !== undefined
    && before.blobs.get(b.path) === after.blobs.get(a.path);
  const noise = measureNoise(pairs.filter(isSame));

  const neverScannedPaths: string[] = [];
  const files = pairs.map((pair): ComparedFile => {
    const [b, a] = pair;
    const path = (a ?? b)!.path;
    const sides = pair.filter((s): s is SideFile => s !== null);
    const neverScanned = sides.every((s) => s.why === NOT_IN_SCAN || s.why === TOO_SHORT);
    const tooShort = sides.some((s) => s.why === TOO_SHORT);
    if (neverScanned) neverScannedPaths.push(path);
    const sameContent = isSame(pair);
    const { presence, criteria } = compareFile(b, a, sameContent, noise.points);
    return {
      path, name: path, before: b, after: a, renamed: b !== null && a !== null && b.path !== a.path, sameContent, presence, criteria,
      drawn: !neverScanned && (criteria.length > 0 || (presence.startsWith('unknown') && !tooShort)),
      lines: Math.max(...sides.map((s) => s.lines)),
    };
  }).sort((x, y) => compareCodepoint(x.path, y.path) || Number(x.after === null) - Number(y.after === null));

  const drawn = files.filter((f) => f.drawn);
  const groups = groupFiles(drawn);
  for (const group of groups) {
    const names = shortNames([...new Set(group.files.map((f) => f.path))]);
    for (const file of group.files) file.name = names.get(file.path)!;
  }
  const was = (f: ComparedFile): number => pointsOf(f, 'still', 'improved');
  const all = (f: ComparedFile): number => pointsOf(f, 'still', 'improved', 'regressed', 'unknown');
  const total = (fs: readonly ComparedFile[]): number => fs.reduce((sum, f) => sum + was(f), 0);
  const neverSet = new Set(neverScannedPaths);
  return {
    files,
    // Ordered by how it was before, so the green and grey slope down and what is new stands at the end.
    groups: groups
      .map((g) => ({ label: g.label, title: groupTitle(g), files: [...g.files].sort((x, y) => was(y) - was(x) || all(y) - all(x) || compareCodepoint(x.path, y.path)) }))
      .sort((x, y) => total(y.files) - total(x.files) || compareCodepoint(x.title, y.title)),
    noise,
    neverScanned: summariseMissing(neverScannedPaths, files.filter((f) => !neverSet.has(f.path)).map((f) => f.path)),
    renamed: drawn.filter((f) => f.renamed).length,
    mismatches: scanMismatches(before.scan, after.scan),
    generatedExcluded: new Set([...before.generated, ...after.generated]).size,
  };
}
