/** Read file, module and structure verdicts from judge-code results and current rubrics:scan snapshots. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { JudgeResult, Judgment } from '../../skills/judge-code/scripts/engine/types.mts';
import { compareCodepoint, normalizeThreshold, type RepoSnapshot } from '../snapshot.mts';

export type SectionKind = 'file' | 'code' | 'structure';
export type EntryStatus = 'scored' | 'skipped' | 'error';

/** Where a criterion belongs, by the rubrics' own scope. */
export type CheckUse = 'use' | 'elsewhere' | 'unknown';
export type CheckRule = (check: string, kind: SectionKind) => CheckUse;

export interface Score {
  score: number;
  /** The pass bar this verdict was held to. */
  bar: number;
}

/** A criterion scored below its own pass bar. */
export interface Shortfall extends Score {
  check: string;
}

export interface ScanEntry {
  path: string;
  /** Paths judged together. One, unless several files were judged as a single module. */
  targets: string[];
  status: EntryStatus;
  /** What the output says about a target that was not scored. */
  reason: string;
  scores: Map<string, Score>;
  /** Criteria that failed without a score or a bar, so no length can be drawn. */
  unmeasured: string[];
}

export interface FailedInput {
  file: string;
  /** Kind of scan, when the input says. */
  kind: SectionKind | null;
  reason: string;
}

export interface ScanData {
  files: Map<string, ScanEntry>;
  modules: Map<string, ScanEntry>;
  structures: Map<string, ScanEntry>;
  /** Scan kinds found in the inputs, with or without results. */
  kinds: Set<SectionKind>;
  models: Record<SectionKind, string[]>;
  /** Files judge-code itself classified as tests; never on the page. */
  testFiles: Set<string>;
  /** What must match for two file scans to be comparable. */
  settings: string[];
  /** Criteria that were deliberately left out of the run. */
  excludedChecks: string[];
  /** Criteria the rubrics here do not know, so their scope is unknown and they are left out. */
  unknownChecks: string[];
  commit: string | null;
  scannedDirty: boolean;
  judgeVersion: string | null;
  /** Date recorded in the scan itself (snapshots only). */
  timestamp: string | null;
  newestInput: Date | null;
  /** Inputs without a result that name no folder: empty, as a failed run leaves them, or a bare failure. */
  failedInputs: FailedInput[];
  /** Kinds of scan found in each folder of inputs. */
  kindsByDir: Map<string, Set<SectionKind>>;
  ignoredInputs: string[];
}

export function emptyScanData(): ScanData {
  return {
    files: new Map(), modules: new Map(), structures: new Map(), kinds: new Set(), models: { file: [], code: [], structure: [] },
    testFiles: new Set(), settings: [], excludedChecks: [], unknownChecks: [], commit: null, scannedDirty: false, judgeVersion: null,
    timestamp: null, newestInput: null, failedInputs: [], kindsByDir: new Map(), ignoredInputs: [],
  };
}

/** Criteria below their bar, worst score first. */
export function shortfalls(entry: ScanEntry): Shortfall[] {
  return [...entry.scores].filter(([, s]) => s.score < s.bar).map(([check, s]) => ({ check, ...s }))
    .sort((a, b) => a.score - b.score || compareCodepoint(a.check, b.check));
}

export function cleanPath(path: string): string {
  const parts = path.replaceAll('\\', '/').split('/').filter((p) => p !== '' && p !== '.');
  return (path.startsWith('/') ? '/' : '') + parts.join('/');
}

interface RawEntry {
  path: string;
  status: EntryStatus;
  reason?: string;
  checks: Record<string, Judgment> | null;
}

/** The bar a check was held to, or null when the output records none. */
type BarOf = (check: string, verdict: Judgment) => number | null;

function makeEntry(data: ScanData, raw: RawEntry, kind: SectionKind, barOf: BarOf, rule: CheckRule): ScanEntry {
  // A scored entry with no verdicts at all is missing data, not a pass.
  const status = raw.status === 'scored' && !raw.checks ? 'error' : raw.status;
  const targets = raw.path.split(', ').map(cleanPath);
  const entry: ScanEntry = { path: targets.join(', '), targets, status, reason: raw.reason ?? '', scores: new Map(), unmeasured: [] };
  if (status !== 'scored') return entry;
  for (const [check, verdict] of Object.entries(raw.checks ?? {})) {
    const use = rule(check, kind);
    if (use === 'unknown') addUnique(data.unknownChecks, [check]);
    if (use !== 'use') continue;
    const bar = barOf(check, verdict);
    if (typeof verdict.score === 'number' && bar !== null) entry.scores.set(check, { score: verdict.score, bar });
    else if (verdict.choice === 'fail') entry.unmeasured.push(check);
  }
  return entry;
}

export function addUnique(list: string[], values: readonly (string | null | undefined)[]): void {
  for (const value of values) if (value && !list.includes(value)) list.push(value);
  list.sort(compareCodepoint);
}

function setCommit(data: ScanData, commit: string): void {
  if (data.commit && data.commit !== commit) throw new Error(`Scans are from different commits: ${data.commit} and ${commit}`);
  data.commit = commit;
}

const entriesFor = (data: ScanData, kind: SectionKind): Map<string, ScanEntry> =>
  (kind === 'file' ? data.files : kind === 'code' ? data.modules : data.structures);

function rawEntries(data: ScanData, result: JudgeResult): RawEntry[] {
  const drop = <T extends { status: string }>(items: readonly T[]): Array<T & { status: EntryStatus }> =>
    items.filter((i): i is T & { status: EntryStatus } => i.status !== 'dry_run');
  if (result.mode === 'file') {
    return drop(result.file_results ?? []).flatMap((item) => {
      // judge-code gives a role (test:unit, test_support, unit+test_support, …) to tests only.
      if (item.file_role) data.testFiles.add(cleanPath(item.file));
      return item.file_role ? [] : [{ path: item.file, status: item.status, reason: item.error, checks: item.checks }];
    });
  }
  if (result.module_results) {
    return drop(result.module_results).map((m) => ({ path: m.module, status: m.status, reason: m.error, checks: m.checks }));
  }
  if (result.target === undefined || result.status === 'dry_run') return [];
  return [{ path: result.target, status: result.status, reason: result.error, checks: result.quality?.checks ?? null }];
}

function addJudgeResult(data: ScanData, result: JudgeResult, rule: CheckRule): boolean {
  const kind = result.mode as SectionKind;
  if (!['file', 'code', 'structure'].includes(kind) || result.status === 'dry_run') return false;
  data.kinds.add(kind);
  const barOf: BarOf = (check, verdict) => verdict.pass_threshold ?? result.check_thresholds?.[check] ?? result.pass_threshold;
  for (const raw of rawEntries(data, result)) {
    const entry = makeEntry(data, raw, kind, barOf, rule);
    entriesFor(data, kind).set(entry.path, entry);
  }
  addUnique(data.models[kind], [result.returned_model ?? result.requested_model]);
  addUnique(data.excludedChecks, (result.excluded_checks ?? []).filter((c) => rule(c, kind) === 'use'));
  if (kind === 'file') {
    addUnique(data.settings, [`rubric ${result.rubric}`, `pass bar ${result.pass_threshold}`, `bars ${JSON.stringify(Object.entries(result.check_thresholds ?? {}).sort())}`]);
  }
  return true;
}

/** A folder scan that failed without saying for which folder. */
function bareFailure(parsed: unknown): Omit<FailedInput, 'file'> | null {
  const result = parsed as JudgeResult | null;
  if (result?.status !== 'error' || (result.mode !== 'code' && result.mode !== 'structure') || result.target !== undefined || result.module_results) return null;
  return { kind: result.mode, reason: result.error ?? '' };
}

const kindIn = (parsed: unknown): SectionKind => {
  const rec = parsed as { mode?: SectionKind; scan?: { mode: SectionKind } };
  return rec.scan?.mode ?? rec.mode!;
};

/** Snapshots before the 0-100 scale recorded `pass_probability` instead of `score`. */
function isLegacySnapshot(snapshot: RepoSnapshot): boolean {
  return [...snapshot.files, ...snapshot.modules ?? []].some((f) => Object.values(f.checks).some((c) => c.score === undefined && c.pass_probability !== undefined));
}

function addSnapshot(data: ScanData, snapshot: RepoSnapshot, rule: CheckRule): boolean {
  const kind = snapshot.scan.mode as SectionKind;
  if (!['file', 'code', 'structure'].includes(kind)) return false;
  if (isLegacySnapshot(snapshot)) {
    throw new Error('This snapshot predates 0-100 scores, so it cannot be drawn; scan the repository again');
  }
  setCommit(data, snapshot.repo.commit);
  data.kinds.add(kind);
  data.scannedDirty ||= snapshot.repo.dirty;
  data.judgeVersion = snapshot.judge_version;
  if (!data.timestamp || snapshot.timestamp > data.timestamp) data.timestamp = snapshot.timestamp;
  addUnique(data.models[kind], [snapshot.scan.returned_model ?? snapshot.scan.model]);
  const barOf: BarOf = (check, verdict) => verdict.pass_threshold ?? normalizeThreshold(snapshot.checks?.[check]?.threshold);
  const raws: RawEntry[] = kind === 'code' && snapshot.modules
    ? snapshot.modules.map((m) => ({ path: m.path, status: m.status, reason: m.error ?? (m.skip_reason === 'oversize' ? 'too large for one request' : m.skip_reason), checks: m.checks as Record<string, Judgment> }))
    : snapshot.files.map((f) => ({ path: f.path, status: 'scored', checks: f.checks as Record<string, Judgment> }));
  for (const raw of raws) {
    const entry = makeEntry(data, raw, kind, barOf, rule);
    entriesFor(data, kind).set(entry.path, entry);
  }
  return true;
}

const useEverything: CheckRule = () => 'use';

/** Add one parsed result or snapshot. Returns false when it is neither. */
export function addScan(data: ScanData, parsed: unknown, rule: CheckRule = useEverything): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec.kind === 'repo') return addSnapshot(data, parsed as RepoSnapshot, rule);
  if (typeof rec.mode === 'string' && typeof rec.status === 'string') return addJudgeResult(data, parsed as JudgeResult, rule);
  return false;
}

function readJson(file: string): unknown {
  const text = readFileSync(file, 'utf8');
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Scan input is not valid JSON: ${file}`);
  }
}

/** Load result files; a directory contributes its own `*.json` files, sorted by name. Later inputs win. */
export function loadScans(inputs: readonly string[], rule: CheckRule, data: ScanData = emptyScanData()): ScanData {
  for (const input of inputs) {
    const stat = statSync(input, { throwIfNoEntry: false });
    if (!stat) throw new Error(`Scan input not found: ${input}`);
    const files = stat.isDirectory()
      ? readdirSync(input).filter((name) => name.endsWith('.json')).sort(compareCodepoint).map((name) => join(input, name))
      : [input];
    for (const file of files) {
      const parsed = readJson(file);
      if (parsed === undefined) {
        data.failedInputs.push({ file, kind: null, reason: '' });
      } else if (addScan(data, parsed, rule)) {
        const bare = bareFailure(parsed);
        if (bare) data.failedInputs.push({ file, ...bare });
        data.kindsByDir.set(dirname(file), (data.kindsByDir.get(dirname(file)) ?? new Set()).add(kindIn(parsed)));
        const { mtime } = statSync(file);
        if (!data.newestInput || mtime > data.newestInput) data.newestInput = mtime;
      } else {
        data.ignoredInputs.push(file);
      }
    }
  }
  return data;
}
