/** Turn scans and file sizes into the bars of the three sections. No layout, no HTML. */
import { compareCodepoint } from '../snapshot.mts';
import { commonDir, distinctNames, groupFiles, groupModules, groupTitle, shortNames, summariseMissing } from './groups.mts';
import { shortfalls, type ScanData, type ScanEntry, type SectionKind, type Shortfall } from './scan-input.mts';

/** Shorter files draw nothing, widen nothing and leave no gap: their scores move too much to show. */
export const MIN_LINES = 25;
/** Modules whose shortfalls add up to this or less fold away. */
export const MILD_TOTAL = 20;

export type Staleness = 'current' | 'changed' | 'removed' | 'unknown';

export interface Bar {
  path: string;
  label: string;
  lines: number;
  /** Files of MIN_LINES or more that the lines were counted from. */
  files: number;
  blocks: Shortfall[];
  /** Why there is nothing to measure; empty when it was scored. A bar with a reason is a stub, never clean. */
  unknown: string;
  /** Criteria that failed without a score. */
  unmeasured: string[];
  staleness: Staleness;
}

export interface BarGroup {
  label: string;
  title: string;
  bars: Bar[];
}

export interface Section {
  kind: SectionKind;
  /** False when no scan of this kind was given. */
  given: boolean;
  groups: BarGroup[];
  /** Judged, with nothing below its bar. Named in words; files are not, as there are too many. */
  passing: string[];
  /** Files and folders without a result that are named in words instead of drawn. */
  notScored: string[];
  skipped: number;
  /** Tests that were scored, and are not shown. */
  tests: number;
  gone: string[];
}

export interface StateModel {
  sections: Section[];
  generatedExcluded: number;
  addedSinceScan: number;
}

export interface ModelInput {
  scan: ScanData;
  /** Line counts, in the code as scanned, for every path the sections may need. */
  lines: ReadonlyMap<string, number>;
  /** Source files a full scan would include. */
  eligible: readonly string[];
  /** Paths the repository marks generated or vendored. */
  generated: ReadonlySet<string>;
  isTest: (path: string) => boolean;
  /** Null when the scanned commit cannot be compared with anything. */
  differences: { stale: ReadonlyMap<string, 'changed' | 'removed'>; added: readonly string[] } | null;
}

/** Points below the bar, over every criterion drawn. Orders and sizes bars; never shown as a grade. */
export const totalShortfall = (blocks: readonly { score: number; bar: number }[]): number =>
  blocks.reduce((sum, b) => sum + b.bar - b.score, 0);

/** Why an entry has nothing to measure. Empty when it was scored, with or without a shortfall. */
export function unknownReason(entry: ScanEntry): string {
  if (entry.status === 'error') return `could not be scored${entry.reason ? `: ${entry.reason}` : ''}`;
  if (entry.status === 'skipped') return `not scored: ${entry.reason && entry.reason !== 'not_applicable' ? entry.reason : 'skipped or not applicable'}`;
  if (entry.unmeasured.length > 0 && shortfalls(entry).length === 0) return 'failed criteria, but the output has no scores to draw';
  return entry.scores.size > 0 || entry.unmeasured.length > 0 ? '' : 'no criteria of this kind in the output';
}

/** Worst first, then stubs; ties by path. */
function sortBars(bars: readonly Bar[]): Bar[] {
  return [...bars].sort((a, b) => Number(a.unknown !== '') - Number(b.unknown !== '')
    || totalShortfall(b.blocks) - totalShortfall(a.blocks) || compareCodepoint(a.path, b.path));
}

function sortGroups(groups: readonly BarGroup[]): BarGroup[] {
  const total = (g: BarGroup): number => g.bars.reduce((sum, b) => sum + totalShortfall(b.blocks), 0);
  return groups.map((g) => ({ ...g, bars: sortBars(g.bars) }))
    .sort((a, b) => total(b) - total(a) || compareCodepoint(a.title, b.title));
}

interface Sources {
  /** Production files long enough to count, with their lines. */
  long: Map<string, number>;
  staleness: (paths: readonly string[]) => Staleness;
}

function readSources(input: ModelInput): Sources {
  const long = new Map<string, number>();
  for (const path of input.eligible) {
    const lines = input.lines.get(path);
    if (lines !== undefined && lines >= MIN_LINES && !input.isTest(path) && !input.generated.has(path)) long.set(path, lines);
  }
  return {
    long,
    staleness: (paths) => {
      const { differences } = input;
      if (!differences) return 'unknown';
      const states = paths.map((p) => differences.stale.get(p));
      if (states.length > 0 && states.every((s) => s === 'removed')) return 'removed';
      return states.some(Boolean) ? 'changed' : 'current';
    },
  };
}

const sumLines = (files: readonly string[], long: ReadonlyMap<string, number>): number => files.reduce((sum, f) => sum + long.get(f)!, 0);

/** Folders without any result become stubs; files that sit loose among results are only named. */
function missingPlaces(missing: readonly string[], covered: readonly string[], sources: Sources, why: string): { stubs: Bar[]; loose: string[] } {
  const stubs: Bar[] = [];
  const loose: string[] = [];
  for (const place of summariseMissing(missing, covered)) {
    if (!place.path.endsWith('/')) {
      loose.push(place.path);
      continue;
    }
    const files = missing.filter((p) => p.startsWith(place.path));
    const path = commonDir(files.map((p) => ({ path: p, lines: 0 })));
    stubs.push({
      path, label: path, lines: sumLines(files, sources.long), files: files.length,
      blocks: [], unknown: why, unmeasured: [], staleness: sources.staleness(files),
    });
  }
  return { stubs, loose: loose.sort(compareCodepoint) };
}

const NOT_IN_SCAN = 'not in the scan, or its run failed and left no result';

function fileSection(input: ModelInput, sources: Sources): Section {
  const { scan } = input;
  const entries = [...scan.files.values()].filter((e) => !input.isTest(e.path) && !input.generated.has(e.path));
  const bars: Bar[] = [];
  let skipped = 0;
  for (const entry of entries) {
    const lines = input.lines.get(entry.path);
    if (lines === undefined || lines < MIN_LINES) continue;
    if (entry.status === 'skipped') {
      skipped += 1;
      continue;
    }
    const blocks = shortfalls(entry);
    const unknown = unknownReason(entry);
    if (blocks.length === 0 && unknown === '') continue;
    bars.push({ path: entry.path, label: '', lines, files: 1, blocks, unknown, unmeasured: entry.unmeasured, staleness: sources.staleness([entry.path]) });
  }
  const groups = sortGroups(groupFiles(bars).map((g) => {
    const names = shortNames(g.files.map((b) => b.path));
    return { label: g.label, title: groupTitle(g), bars: g.files.map((b) => ({ ...b, label: names.get(b.path)! })) };
  }));

  const given = scan.kinds.has('file');
  const known = new Set([...scan.files.keys(), ...scan.testFiles]);
  const missing = given ? [...sources.long.keys()].filter((p) => !known.has(p)) : [];
  const places = missingPlaces(missing, [...sources.long.keys()].filter((p) => known.has(p)), sources, NOT_IN_SCAN);
  for (const stub of places.stubs) stub.label = `${stub.path}/`;
  if (places.stubs.length > 0) groups.push({ label: 'not scanned', title: 'Folders that were not scanned', bars: sortBars(places.stubs) });
  return {
    kind: 'file', given, groups, passing: [], notScored: places.loose, skipped, tests: 0,
    gone: entries.filter((e) => !input.lines.has(e.path)).map((e) => e.path),
  };
}

/** Modules and folder structures: one bar per folder the scan judged, and a stub per folder it tried and failed. */
function folderSection(kind: 'code' | 'structure', input: ModelInput, sources: Sources): Section {
  const entries = [...(kind === 'code' ? input.scan.modules : input.scan.structures).values()].sort((a, b) => compareCodepoint(a.path, b.path));
  const inside = (entry: ScanEntry, path: string): boolean => entry.targets.some((t) => t === '' || path === t || path.startsWith(`${t}/`));
  const isTest = (entry: ScanEntry): boolean => entry.targets.every((t) => input.isTest(t) || input.isTest(`${t}/x`));
  const judged = entries.filter((e) => !isTest(e));
  const passing: Bar[] = [];
  const bars: Bar[] = [];
  const gone: string[] = [];
  const longFiles = [...sources.long.keys()];
  for (const entry of judged) {
    const files = longFiles.filter((p) => inside(entry, p));
    if (files.length === 0 && ![...input.lines.keys()].some((p) => inside(entry, p))) {
      gone.push(entry.path);
      continue;
    }
    const bar: Bar = {
      path: entry.path, label: '', lines: sumLines(files, sources.long), files: files.length, blocks: shortfalls(entry),
      unknown: unknownReason(entry), unmeasured: entry.unmeasured, staleness: sources.staleness(files),
    };
    (bar.blocks.length === 0 && bar.unknown === '' ? passing : bars).push(bar);
  }
  const given = input.scan.kinds.has(kind);
  const covered = longFiles.filter((p) => judged.some((e) => inside(e, p)));
  const coveredSet = new Set(covered);
  // Only what the scan tried is drawn. The rest is named, so it never looks clean.
  const notScored = (given ? summariseMissing(longFiles.filter((p) => !coveredSet.has(p)), covered) : [])
    .map((m) => (m.path.endsWith('/') ? `${m.path} (${m.files} ${m.files === 1 ? 'file' : 'files'})` : m.path));

  // Passing modules help place and name the others, so a module keeps its group when it starts to pass.
  const all = [...bars, ...passing];
  const drawn = new Set<Bar>(bars);
  const groups: BarGroup[] = [];
  const passingNames: string[] = [];
  const grouped = groupModules(all.map((bar) => ({ path: bar.path.split(', ')[0], lines: bar.lines, bar })));
  for (const group of grouped) {
    const names = distinctNames(group.items.map((i) => i.path));
    for (const { bar, path } of group.items) {
      bar.label = bar.path.includes(', ') ? bar.path : names.get(path) || 'top level';
      if (!drawn.has(bar)) passingNames.push(grouped.length > 1 ? `${group.label}/${bar.label}` : bar.label);
    }
    const shown = group.items.map((i) => i.bar).filter((b) => drawn.has(b));
    if (shown.length > 0) groups.push({ label: group.label, title: group.dir || 'Top level', bars: shown });
  }
  return {
    kind, given, groups: sortGroups(groups), passing: passingNames.sort(compareCodepoint),
    notScored, skipped: 0, tests: entries.length - judged.length, gone,
  };
}

export function buildModel(input: ModelInput): StateModel {
  const sources = readSources(input);
  const extensions = new Set([...sources.long.keys()].map(extensionOf));
  return {
    sections: [fileSection(input, sources), folderSection('code', input, sources), folderSection('structure', input, sources)],
    generatedExcluded: [...input.scan.files.keys()].filter((p) => input.generated.has(p)).length,
    addedSinceScan: (input.differences?.added ?? []).filter((p) => !input.isTest(p) && extensions.has(extensionOf(p))).length,
  };
}

const extensionOf = (path: string): string => /\.[^./]+$/.exec(path)?.[0] ?? '';
