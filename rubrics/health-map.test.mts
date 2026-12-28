/** Offline tests for rubrics/health-map.mts. Every score and repository here is FIXTURE data. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { JudgeResult, Judgment } from '../skills/judge-code/scripts/engine/types.mts';
import { generateHealthMap, type HealthMapOptions } from './health-map.mts';
import { distinctNames, groupFiles, groupModules, MAX_GROUPS, shortNames, summariseMissing } from './health-map/groups.mts';
import { addFailedInputs, foldersOf, placeFailedInput } from './health-map/failed-inputs.mts';
import { buildModel, MILD_TOTAL, MIN_LINES, type Bar, type ModelInput, type Section, type StateModel } from './health-map/model.mts';
import { KNOWN_RULES, phraseFor } from './health-map/phrases.mts';
import { MAX_PAGE_BYTES, packState, renderHealthMap, type Provenance } from './health-map/render.mts';
import { checkRule } from './health-map/run.mts';
import { addScan, emptyScanData, loadScans, type ScanData, type SectionKind } from './health-map/scan-input.mts';
import { loadRubricCatalog, type RepoSnapshot } from './snapshot.mts';

const CLI = fileURLToPath(new URL('./health-map.mts', import.meta.url));
const pass = (score = 95): Judgment => ({ choice: 'pass', score });
const fail = (score: number, bar?: number): Judgment => ({ choice: 'fail', severity: score < 60 ? 'error' : 'warning', score, ...(bar === undefined ? {} : { pass_threshold: bar }) });
const LOW = { no_long_functions: fail(45) };
const CLEAN = { no_long_functions: pass() };

type Verdicts = Record<string, Judgment>;
type Outcome = Verdicts | 'error' | 'skipped';

const base = { backend: 'openrouter', requested_model: 'fixture-model', returned_model: 'fixture-model', rubric: 'fixture', rubric_groups: {}, pass_threshold: 80, quality: null } as const;

function fileResult(files: Record<string, Outcome>, extra: Partial<JudgeResult> = {}): JudgeResult {
  return {
    ...base, status: 'scored', mode: 'file', file_count: Object.keys(files).length,
    file_results: Object.entries(files).map(([file, checks]) => ({
      file, status: typeof checks === 'string' ? checks : 'scored', returned_model: null, elapsed_ms: 0,
      pass_rate: null, checks: typeof checks === 'string' ? null : checks,
    })),
    ...extra,
  };
}

/** One folder, as `judge-code module DIR` or `judge-code structure DIR` reports it. */
function folderResult(mode: 'code' | 'structure', target: string, checks: Verdicts | 'error', extra: Partial<JudgeResult> = {}): JudgeResult {
  return {
    ...base, status: checks === 'error' ? 'error' : 'scored', mode, target, file_count: 1,
    quality: checks === 'error' ? null : { pass_rate: 0, checks }, ...extra,
  };
}

function scanOf(results: JudgeResult[], rule?: Parameters<typeof addScan>[2]): ScanData {
  const data = emptyScanData();
  for (const result of results) assert.ok(addScan(data, result, rule));
  return data;
}

interface Spec {
  lines: number;
  checks?: Outcome;
}

function inputOf(files: Record<string, Spec>, folders: JudgeResult[] = [], extra: Partial<ModelInput> = {}): ModelInput {
  const entries = Object.entries(files);
  const scored = entries.filter(([, f]) => f.checks !== undefined);
  return {
    scan: scanOf([...(scored.length > 0 ? [fileResult(Object.fromEntries(scored.map(([p, f]) => [p, f.checks!])))] : []), ...folders]),
    lines: new Map(entries.map(([p, f]) => [p, f.lines])),
    eligible: entries.map(([p]) => p),
    generated: new Set(),
    isTest: (p) => /(^|\/)tests?\/|\.test\./.test(p),
    differences: { stale: new Map(), added: [] },
    ...extra,
  };
}

const model = (...args: Parameters<typeof inputOf>): StateModel => buildModel(inputOf(...args));
const section = (m: StateModel, kind: SectionKind): Section => m.sections.find((s) => s.kind === kind)!;
const bars = (m: StateModel, kind: SectionKind): Bar[] => section(m, kind).groups.flatMap((g) => g.bars);
const shown = (m: StateModel, kind: SectionKind): string[] => bars(m, kind).filter((b) => b.unknown === '').map((b) => b.path);
const stubs = (m: StateModel, kind: SectionKind): string[] => bars(m, kind).filter((b) => b.unknown !== '').map((b) => b.path);

// --- Reading scans ---

test('a block is a score below its own bar, and both come from the output', () => {
  const checks = (c: Verdicts, extra: Partial<JudgeResult> = {}) => {
    const scan = scanOf([fileResult({ 'a.ts': c }, extra)]);
    return bars(buildModel({ ...inputOf({ 'a.ts': { lines: 50 } }), scan }), 'file').flatMap((b) => b.blocks.map((x) => [x.check, x.score, x.bar]));
  };
  assert.deepEqual(checks({ x: fail(70) }), [['x', 70, 80]], 'the default bar of the result');
  assert.deepEqual(checks({ x: fail(70) }, { check_thresholds: { x: 72 } }), [['x', 70, 72]], 'a bar of its own');
  assert.deepEqual(checks({ x: fail(60, 65) }, { check_thresholds: { x: 72 } }), [['x', 60, 65]], 'the verdict decides first');
  assert.deepEqual(checks({ x: pass(61) }, { check_thresholds: { x: 60 } }), [], 'at or above its bar draws nothing');
  assert.deepEqual(checks({ b: fail(50), a: fail(10), c: fail(50) }).map((b) => b[0]), ['a', 'b', 'c'], 'worst score first');
});

test('a failure without a score is a stub, not a pass and not a length', () => {
  const m = model({ 'a.ts': { lines: 50, checks: { x: { choice: 'fail', score: null } } }, 'b.ts': { lines: 50, checks: { x: { choice: 'fail', score: null }, y: fail(20) } } });
  assert.deepEqual(stubs(m, 'file'), ['a.ts']);
  assert.match(bars(m, 'file').find((b) => b.path === 'a.ts')!.unknown, /no scores/);
  assert.deepEqual(bars(m, 'file').find((b) => b.path === 'b.ts')!.unmeasured, ['x'], 'said beside what can be drawn');
});

test('single results, module lists and structure results land in their own sections', () => {
  const scan = scanOf([
    fileResult({ './src/a.ts': LOW }),
    folderResult('code', './src/one/', { x: fail(20) }),
    { ...base, status: 'scored', mode: 'code', file_count: 2, module_results: [
      { module: 'src/two', status: 'scored', file_count: 1, returned_model: null, elapsed_ms: 0, pass_rate: 0, checks: { x: fail(30) } },
      { module: 'src/three', status: 'error', file_count: 1, returned_model: null, elapsed_ms: 0, pass_rate: null, checks: null, error: 'too large' },
      { module: 'src/four', status: 'dry_run', file_count: 1, returned_model: null, elapsed_ms: 0, pass_rate: null, checks: null },
    ] },
    folderResult('structure', 'src', { s: fail(40) }),
  ]);
  assert.deepEqual([...scan.files.keys()], ['src/a.ts']);
  assert.deepEqual([...scan.modules.keys()], ['src/one', 'src/two', 'src/three']);
  assert.deepEqual([...scan.structures.keys()], ['src']);
  assert.equal(addScan(emptyScanData(), { ...fileResult({}), status: 'dry_run' }), false);
  const empty = emptyScanData();
  addScan(empty, { ...fileResult({}), file_results: [{ file: './a.ts', status: 'scored', returned_model: null, elapsed_ms: 0, pass_rate: 1, checks: null }] });
  assert.equal(empty.files.get('a.ts')!.status, 'error', 'scored without verdicts is missing data');
});

test('snapshots carry bars, skipped modules and their reasons; ones from before 0-100 scores are refused', () => {
  const snapshot = (mode: string, extra: object): RepoSnapshot => ({
    schema_version: 1, kind: 'repo', timestamp: '2026-01-02T00:00:00Z', judge_version: 'v9.9.9',
    repo: { name: 'f', branch: null, commit: 'c'.repeat(40), commit_short: 'c', dirty: false, installed_judge_code: null },
    scan: { mode, sources: ['src/a'], model: 'm', returned_model: 'm' }, checks: { x: { threshold: 0.7 } }, files: [], ...extra,
  }) as unknown as RepoSnapshot;
  const data = emptyScanData();
  addScan(data, snapshot('code', { modules: [
    { name: 'a', path: 'src/a', status: 'scored', checks: { x: fail(50) } },
    { name: 'b', path: 'src/b', status: 'skipped', skip_reason: 'oversize', checks: {} },
  ] }));
  addScan(data, snapshot('structure', { files: [{ path: 'src', checks: { x: fail(10) } }] }));
  assert.deepEqual(data.modules.get('src/a')!.scores.get('x'), { score: 50, bar: 70 });
  assert.equal(data.modules.get('src/b')!.reason, 'too large for one request');
  assert.deepEqual(data.structures.get('src')!.scores.get('x'), { score: 10, bar: 70 });
  const legacy = { choice: 'fail', model_choice: 'fail', pass_probability: 0.01 };
  assert.throws(() => addScan(emptyScanData(), snapshot('file', { files: [{ path: 'a.kt', checks: { e: legacy } }] })), /predates 0-100 scores/);
  assert.throws(() => addScan(emptyScanData(), snapshot('code', { modules: [{ path: 'a', checks: { e: legacy } }] })), /predates 0-100 scores/);
});

test('each section keeps to criteria of its own scope, read from the rubrics', () => {
  const catalog = loadRubricCatalog();
  const rule = checkRule();
  for (const check of Object.values(catalog.checks_by_id)) {
    assert.equal(rule(check.id, 'file') === 'use', check.scope === 'file', check.id);
    assert.equal(rule(check.id, 'code') === 'use', check.scope === 'module', check.id);
    assert.equal(rule(check.id, 'structure') === 'use', check.scope === 'structure', check.id);
  }
  const ids = (scope: string): string => Object.values(catalog.checks_by_id).find((c) => c.scope === scope)!.id;
  const scan = scanOf([folderResult('code', 'src', {
    [ids('file')]: fail(1), [ids('module')]: fail(2), [ids('test')]: fail(3), follows_repo_conventions: fail(4), brand_new_rule: fail(5),
  })], rule);
  assert.deepEqual([...scan.modules.get('src')!.scores.keys()], [ids('module'), 'follows_repo_conventions'], 're-scored file criteria are not counted twice');
  assert.deepEqual(scan.unknownChecks, ['brand_new_rule'], 'left out, and said');
});

test('every criterion that can be drawn has a fixed phrase and unknown ones fall back', () => {
  const ids = loadRubricCatalog().rubrics.filter((r) => r.target === 'production_code' || r.target === 'project_structure').flatMap((r) => r.checks.map((c) => c.id));
  assert.deepEqual(ids.filter((id) => !KNOWN_RULES.includes(id)), []);
  assert.equal(phraseFor('brand_new_rule'), 'Fails rule: brand new rule');
  assert.equal(phraseFor('constructor'), 'Fails rule: constructor');
});

// --- Files ---

test('files: only those below a bar or not scored are drawn; tests, generated and short files are not', () => {
  const m = model({
    'a.ts': { lines: MIN_LINES, checks: LOW }, 'clean.ts': { lines: 40, checks: CLEAN }, 'skip.ts': { lines: 40, checks: 'skipped' },
    'bad.ts': { lines: 40, checks: 'error' }, 'gen.ts': { lines: 40, checks: LOW }, 'a.test.ts': { lines: 40, checks: LOW },
    'short.ts': { lines: MIN_LINES - 1, checks: LOW }, 'short-bad.ts': { lines: 3, checks: 'error' },
  }, [], { generated: new Set(['gen.ts']) });
  assert.deepEqual(shown(m, 'file'), ['a.ts']);
  assert.deepEqual(stubs(m, 'file'), ['bad.ts'], 'failed is a stub');
  assert.equal(section(m, 'file').skipped, 1);
  assert.equal(m.generatedExcluded, 1);
});

test('files: worst first in a group and groups worst first, by points below the bar', () => {
  const m = model({
    'a/mild.ts': { lines: 900, checks: { x: fail(79) } }, 'a/worst.ts': { lines: 30, checks: { x: fail(10), y: fail(70) } }, 'a/mid.ts': { lines: 30, checks: { x: fail(40) } },
    'b/one.ts': { lines: 30, checks: { x: fail(0) } }, 'b/two.ts': { lines: 30, checks: { x: fail(0) } }, 'b/three.ts': { lines: 30, checks: 'error' },
  });
  assert.deepEqual(section(m, 'file').groups.map((g) => [g.label, g.bars.map((b) => b.label)]), [['b', ['one.ts', 'two.ts', 'three.ts']], ['a', ['worst.ts', 'mid.ts', 'mild.ts']]]);
});

test('files: folders without results are stubs, loose files are named, and short ones leave no gap', () => {
  const m = model({
    'src/a.ts': { lines: 40, checks: CLEAN }, 'src/loose.ts': { lines: 40 }, 'other/deep/b.ts': { lines: 40 }, 'other/deep/c.ts': { lines: 60 }, 'tiny/d.ts': { lines: 5 },
  });
  assert.deepEqual(bars(m, 'file').map((b) => [b.path, b.files, b.lines]), [['other/deep', 2, 100]]);
  assert.deepEqual(section(m, 'file').notScored, ['src/loose.ts']);
});

// --- Design and Layout ---

const APPS: Record<string, Spec> = {
  'apps/web/src/features/cart/a.ts': { lines: 100 }, 'apps/web/src/features/checkout/a.ts': { lines: 200 }, 'apps/web/src/features/search/a.ts': { lines: 60 },
  'apps/web/src/routes/r.ts': { lines: 60 }, 'apps/web/src/root.ts': { lines: 30 },
  'apps/desk/src/features/queue/a.ts': { lines: 100 }, 'apps/desk/src/features/rota/a.ts': { lines: 100 }, 'apps/desk/src/features/stock/a.ts': { lines: 100 },
  'packages/ui/src/a.ts': { lines: 100 }, 'packages/types/src/a.ts': { lines: 100 }, 'packages/client/src/a.ts': { lines: 100 },
};

test('design: draws what was judged, stubs only for what failed, and names the rest', () => {
  const m = model(APPS, [
    folderResult('code', 'apps/web/src/features/cart', { x: fail(10) }), folderResult('code', 'apps/web/src/features/checkout', { x: pass() }),
    folderResult('code', 'apps/web/src/features/search', 'error', { error: 'over the limit' }),
    folderResult('code', 'apps/desk/src/features/queue', { x: fail(70) }), folderResult('code', 'apps/desk/src/features/rota', { x: fail(30) }), folderResult('code', 'apps/desk/src/features/stock', { x: pass() }),
    folderResult('code', 'packages/ui/src', { x: fail(40) }), folderResult('code', 'packages/types/src', { x: pass() }),
    folderResult('code', 'apps/web/tests', { x: fail(1) }), folderResult('code', 'apps/gone', { x: fail(1) }),
  ]);
  const s = section(m, 'code');
  assert.deepEqual(s.groups.map((g) => [g.label, g.bars.map((b) => [b.label, b.unknown.slice(0, 11)])]), [
    ['web', [['cart', ''], ['search', 'could not b']]],
    ['desk', [['rota', ''], ['queue', '']]],
    ['packages', [['ui', '']]],
  ]);
  assert.deepEqual(s.passing, ['desk/stock', 'packages/types', 'web/checkout']);
  assert.deepEqual(s.notScored, ['apps/web/src/root.ts', 'apps/web/src/routes/ (1 file)', 'packages/client/ (1 file)'], 'nobody tried these: named, never drawn, never clean');
  assert.deepEqual([s.tests, s.gone], [1, ['apps/gone']]);
  assert.match(bars(m, 'code').find((b) => b.label === 'search')!.unknown, /over the limit/);
});

test('design: a scan whose verdicts have no module criteria is unknown', () => {
  const scan = scanOf([folderResult('code', 'src', { no_long_functions: fail(1) })], checkRule());
  const m = buildModel({ ...inputOf({ 'src/a.ts': { lines: 50 } }), scan });
  assert.deepEqual([shown(m, 'code'), stubs(m, 'code')], [[], ['src']]);
});

test('a failed input is placed only when its name or a manifest settles which folder it was for', () => {
  const folders = foldersOf(['apps/web/features/cart/a.ts', 'a-b/c/x.ts', 'a/b-c/x.ts']);
  const place = (file: string, records: string[][] = []) => placeFailedInput(`/scans/${file}.json`, folders, records);
  assert.deepEqual(place('apps_web_features_cart'), { path: 'apps/web/features/cart', source: 'file name' });
  assert.equal(place('a_b_c'), null, 'two folders flatten to this name');
  assert.equal(place('cart'), null, 'part of a path is a guess');
  assert.equal(place('run7'), null);
  assert.deepEqual(place('run7', [['apps/web/features/cart', 'run7', 'failed']]), { path: 'apps/web/features/cart', source: 'manifest' });
  assert.deepEqual(place('a_b_c', [['./a-b/c/', 'a_b_c.json']]), { path: 'a-b/c', source: 'manifest' }, 'a manifest settles an ambiguous name');
  assert.equal(place('run7', [['apps/web', 'run7'], ['a-b/c', 'run7']]), null, 'two records');
  assert.equal(place('apps_web', [['a-b/c', 'apps_web']]), null, 'name and manifest disagree');
  assert.equal(place('run7', [['not/here', 'run7']]), null);
});

test('failed inputs become stubs in their own section, and the rest stay in words', (t) => {
  const root = tempDir(t);
  const put = (path: string, value: unknown): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value === '' ? '' : JSON.stringify(value));
  };
  put('modules/apps_web_src_features_cart.json', folderResult('code', 'apps/web/src/features/cart', { x: fail(10) }));
  put('modules/apps_web_src_features_search.json', '');
  put('modules/seven.json', '');
  put('modules/eight.json', { ...folderResult('code', 'x', 'error', { error: 'over the limit' }), target: undefined });
  put('modules/mystery.json', '');
  put('modules/manifest.json', [{ dir: 'packages/ui/src', id: 'seven', code: 2 }, { dir: 'packages/types/src', id: 'eight' }]);
  put('layout/apps_web_src.json', folderResult('structure', 'apps/web/src', { s: fail(10) }));
  put('layout/apps_desk_src.json', '');
  put('loose/packages_client_src.json', '');
  const input = inputOf(APPS);
  const scan = loadScans([join(root, 'modules'), join(root, 'layout'), join(root, 'loose')], () => 'use');
  assert.deepEqual(addFailedInputs(scan, foldersOf(Object.keys(APPS))), { byManifest: 2, byName: 2, unplaced: 2 }, 'without results beside it, even the kind is unknown');
  const m = buildModel({ ...input, scan });
  assert.deepEqual(stubs(m, 'code').sort(), ['apps/web/src/features/search', 'packages/types/src', 'packages/ui/src']);
  assert.match(bars(m, 'code').find((b) => b.path === 'packages/types/src')!.unknown, /over the limit \(folder known from the manifest/);
  assert.deepEqual(stubs(m, 'structure'), ['apps/desk/src']);
  assert.ok(section(m, 'code').notScored.includes('packages/client/ (1 file)'));
  assert.ok(packState(m, 2).S[1].x.some((line) => /may be runs that failed without naming a folder.*packages\/client/.test(line)));
  assert.ok(packState(m, 0).S[1].x.some((line) => /^Not tried in this scan, so unknown/.test(line)));
});

test('modules group by parent folder whatever the layout, and are named apart', () => {
  const groups = (paths: string[]) => groupModules(paths.map((path) => ({ path, lines: 10 }))).map((g) => [g.label, g.items.length]);
  assert.deepEqual(groups(['a', 'b', 'c']), [['top level', 3]]);
  const kotlin = ['orders/domain', 'orders/application', 'orders/web', 'billing/domain', 'billing/application', 'billing/web', 'shared'].map((p) => `src/main/kotlin/com/acme/shop/${p}`);
  assert.deepEqual(groups(kotlin), [['shop', 1], ['billing', 3], ['orders', 3]]);
  assert.deepEqual(groups(['app/features/a', 'app/features/b', 'app/features/c', 'app/routes']), [['app', 4]], 'one big folder is not split from the few beside it');
  assert.deepEqual(groups(['x/app/a', 'x/app/b', 'x/app/c', 'y/app/a', 'y/app/b', 'y/app/c']), [['x', 3], ['y', 3]]);
  assert.deepEqual(groups(['apps/x/a', 'apps/x/b', 'apps/x/c', 'apps/y/a', 'apps/y/b', 'apps/y/c', 'packages/ui/src']), [['packages', 1], ['x', 3], ['y', 3]]);
  assert.deepEqual([...distinctNames(['p/ui/src', 'p/types/src', 'p/web/src']).values()], ['ui', 'types', 'web']);
  const nested = [...distinctNames(['f/people', 'f/people/detail', 'f/cart']).values()];
  assert.equal(new Set(nested).size, 3);
});

test('layout: one bar per judged folder, never mixed with design', () => {
  const m = model(APPS, [folderResult('structure', 'apps/web/src', { s: fail(50) }), folderResult('structure', 'apps/desk/src', { s: pass() })]);
  assert.deepEqual([shown(m, 'structure'), section(m, 'structure').passing, stubs(m, 'structure')], [['apps/web/src'], ['desk'], []]);
  assert.deepEqual(section(m, 'structure').notScored, ['packages/ (3 files)']);
  assert.equal(section(m, 'code').given, false);
  assert.deepEqual(bars(m, 'code'), []);
});

test('code that changed or went since the scan is said per bar', () => {
  const m = model({ ...APPS, 'src/a.ts': { lines: 50, checks: LOW }, 'src/b.ts': { lines: 50, checks: LOW } }, [folderResult('code', 'apps/web/src/features/cart', { x: fail(1) })],
    { differences: { stale: new Map([['src/a.ts', 'changed'], ['src/b.ts', 'removed'], ['apps/web/src/features/cart/a.ts', 'changed']]), added: ['src/new.ts', 'notes.md'] } });
  assert.deepEqual(bars(m, 'file').filter((b) => b.unknown === '').map((b) => b.staleness), ['changed', 'removed']);
  assert.equal(bars(m, 'code')[0].staleness, 'changed');
  assert.equal(m.addedSinceScan, 1);
});

// --- Groups ---

const groupsOf = (paths: Record<string, number>) => groupFiles(Object.entries(paths).map(([path, lines]) => ({ path, lines })));

test('groups: a flat repo is one group', () => {
  const groups = groupsOf({ 'a.go': 10, 'b.go': 20 });
  assert.deepEqual(groups.map((g) => [g.dir, g.label, g.files.length]), [['', 'top level', 2]]);
});

const many = (dir: string, count: number, lines: number): Record<string, number> =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`${dir}/f${i}.kt`, lines]));

test('groups: a deep single-chain package path collapses to its first real split', () => {
  const base = 'src/main/kotlin/com/acme/shop';
  const groups = groupsOf({
    ...many(`${base}/orders/domain`, 3, 100), ...many(`${base}/orders/infrastructure/web`, 3, 100),
    ...many(`${base}/billing/domain`, 3, 50), ...many(`${base}/billing/infrastructure/web`, 3, 50),
  });
  assert.deepEqual(groups.map((g) => g.label).sort(), ['billing/domain', 'billing/…/web', 'orders/domain', 'orders/…/web']);
  assert.deepEqual(groupsOf({ [`${base}/only/x/A.kt`]: 100 }).map((g) => g.label), ['x']);
});

test('groups: one folder holding nearly everything is split', () => {
  const paths: Record<string, number> = { 'docs/z.ts': 5, 'tool.ts': 5 };
  for (let i = 0; i < 9; i += 1) Object.assign(paths, many(`app/core/part${i}`, 5, 200));
  const groups = groupsOf(paths);
  assert.ok(groups.every((g) => g.files.length > 2));
  assert.ok(groups.length >= 8 && groups.length <= MAX_GROUPS, `${groups.length} groups`);
  assert.equal(groups.flatMap((g) => g.files).length, 47);
});

test('groups: the largest folder may split past the usual limit even when it is very wide', () => {
  const paths: Record<string, number> = {};
  for (let i = 0; i < 4; i += 1) Object.assign(paths, many(`side${i}/a`, 4, 60), many(`side${i}/b`, 4, 60));
  for (let i = 0; i < 14; i += 1) Object.assign(paths, many(`main/wide/w${i}`, 4, 400));
  const groups = groupsOf(paths);
  assert.ok(groups.length > 13 && groups.length <= MAX_GROUPS, `${groups.length} groups`);
  assert.equal(groups.filter((g) => g.dir.startsWith('main/wide/')).length, 14);
  const tooWide: Record<string, number> = { ...many('x', 4, 10) };
  for (let i = 0; i < 40; i += 1) Object.assign(tooWide, many(`src/p${i}`, 3, 10));
  assert.ok(groupsOf(tooWide).length <= MAX_GROUPS);
});

test('groups: folders with one or two files share a group, keep every file, and stay truthful about place', () => {
  const groups = groupsOf({
    ...many('src/big', 6, 100), ...many('src/mid', 4, 50), 'src/one/huge.kt': 5000, 'src/two/a.kt': 10, 'src/two/b.kt': 10, 'src/own.kt': 30,
  });
  assert.deepEqual(groups.map((g) => [g.label, g.files.length, g.small, g.own]), [
    ['src (own, small folders)', 4, ['src/one', 'src/two'], true], ['big', 6, [], false], ['mid', 4, [], false],
  ]);
  assert.ok(groups[0].files.some((f) => f.lines === 5000), 'a large file keeps its place');
  const stranded = groupsOf({ ...many('a/x', 9, 100), ...many('a/y', 5, 10), 'a/z.kt': 5, ...many('b', 5, 100) });
  assert.ok(stranded.every((g) => g.files.length > 2), 'a lone leftover takes in the smallest folder beside it');
  assert.ok(stranded.every((g) => g.files.every((f) => f.path.startsWith(g.dir))));
  assert.equal(new Set(stranded.map((g) => g.label)).size, stranded.length);
  const only = groupsOf({ "a/x.kt": 5, "b/y.kt": 5 });
  assert.equal(only.length, 1, 'nothing to join: one group');
});

test('short names are the shortest unique endings; missing paths are summarised by whole folders', () => {
  assert.deepEqual([...shortNames(['a/x/i.ts', 'b/x/i.ts', 'c/k.ts', 'i.ts']).values()], ['a/x/i.ts', 'b/x/i.ts', 'k.ts', 'i.ts']);
  assert.deepEqual(summariseMissing(['b/c/1.ts', 'b/d/2.ts', 'a/new/3.ts', 'a/4.ts'], ['a/ok.ts']), [
    { path: 'b/', files: 2 }, { path: 'a/4.ts', files: 1 }, { path: 'a/new/', files: 1 },
  ]);
});

// --- Page ---

const PROVENANCE: Provenance = {
  repoName: 'fixture-repo', scanCommit: 'a'.repeat(40), scanCommitPresent: true, scannedDirty: false,
  comparedWith: 'the checkout, bbbbbbbb (main)', comparedCommit: 'b'.repeat(40), comparedIsLater: true,
  judgeVersion: 'v0.0.0-fixture', models: { file: ['fixture-files'], code: ['fixture-modules'], structure: [] }, scanDate: '1 January 2026 (UTC)',
  excludedChecks: [], unknownChecks: [], failed: { byManifest: 0, byName: 0, unplaced: 0 },
};
const textOf = (html: string): string => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ');
const dataOf = (html: string) => JSON.parse(/id="data">(.*?)<\/script>/s.exec(html)![1]);

test('page is self-contained and states provenance, the bar, the short files and what is missing', () => {
  const html = renderHealthMap(model({ ...APPS, 'src/a.ts': { lines: 50, checks: LOW } }, [folderResult('code', 'packages/ui/src', { x: fail(10) })]), { ...PROVENANCE, failed: { byManifest: 1, byName: 2, unplaced: 1 }, unknownChecks: ['odd_rule'] });
  assert.ok(Buffer.byteLength(html) < MAX_PAGE_BYTES);
  assert.doesNotMatch(html, /https?:\/\/|<link|@import|\bfetch\(|XMLHttpRequest|\bsrc=/);
  assert.doesNotMatch(html, /100vh|--chart-|:root|transition|animation/);
  for (const [, name] of html.matchAll(/var\((--[a-z-]+)\)/g)) {
    assert.ok(['--q', '--bg', '--ln', '--lo', '--mid', '--hi'].includes(name), `${name} needs a fallback`);
  }
  const data = dataOf(html);
  const text = `${textOf(html)} ${data.S.flatMap((s: { p: string[]; x: string[] }) => [...s.p, ...s.x]).join(' ')}`;
  assert.doesNotMatch(text, /\d%|\berrors?\b|\bwarnings?\b|sick/i);
  for (const part of ['aaaaaaaa', 'bbbbbbbb', 'v0.0.0-fixture', 'fixture-files', 'fixture-modules', '1 January 2026', '25+ lines', 'Shorter files are left out', 'No structure scan was given', '1 by the manifest beside them, 2 by their file names', '1 input held no result', 'odd_rule', 'unknown, not clean']) {
    assert.ok(text.includes(part), part);
  }
  for (const colour of ['#ffdb3a', '#f98425', '#c01414', '#f7d736', '#f78a1f', '#ee2b2b', 'in oklab']) assert.ok(html.includes(colour), colour);
});

test('page: sections keep their own bars and scale, widths follow size except in Layout, mild modules fold', () => {
  const files = { 'm/big/a.ts': { lines: 3000 }, 'm/small/a.ts': { lines: 30 }, 'm/big/f.ts': { lines: 900, checks: LOW }, 'm/small/f.ts': { lines: 30, checks: LOW } };
  const data = packState(model(files, [
    folderResult('code', 'm/big', { x: fail(10) }), folderResult('code', 'm/small', { x: fail(80 - MILD_TOTAL) }),
    folderResult('structure', 'm/big', { x: fail(10) }), folderResult('structure', 'm/small', { x: fail(20) }),
  ]));
  assert.deepEqual(data.S.map((s) => s.t), ['Files', 'Design', 'Layout']);
  const widths = data.S.map((s) => s.g.flatMap((g) => g[2] as unknown as Array<[string, string, string, number]>).map((b) => b[3]));
  assert.ok(widths[0][0] > widths[0][1] && widths[1][0] > widths[1][1]);
  assert.equal(widths[2][0], widths[2][1]);
  assert.deepEqual(data.S.map((s) => s.f), [0, MILD_TOTAL, 0]);
});

test('page escapes repository text, and is honest when there is nothing to draw', () => {
  const html = renderHealthMap(model({ 'src/<b>/</script>.ts': { lines: 50, checks: LOW } }), { ...PROVENANCE, repoName: '<i>x' });
  assert.equal(html.split('</script>').length, 3);
  assert.ok(!html.includes('<i>x'));
  const clean = dataOf(renderHealthMap(model({ 'a.ts': { lines: 50, checks: CLEAN } }), PROVENANCE));
  assert.deepEqual(clean.S.map((s: { g: unknown[]; x: string[]; p: string[] }) => [s.g.length, s.x[0] ?? s.p[0]]), [[0, 'Nothing below a bar.'], [0, 'No module scan was given.'], [0, 'No structure scan was given.']]);
  const unknown = textOf(renderHealthMap(model({ 'a.ts': { lines: 50, checks: LOW } }), { ...PROVENANCE, scanCommitPresent: false, scannedDirty: true }));
  assert.match(unknown, /any bar may be out of date/);
  assert.match(unknown, /uncommitted changes/);
});

test('a page too large to open is refused rather than written', () => {
  const files = Object.fromEntries(Array.from({ length: 9000 }, (_, i): [string, Spec] => [`src/a-long-folder-name/another-long-folder-name/file-${i}.ts`, { lines: 30, checks: LOW }]));
  assert.throws(() => renderHealthMap(model(files), PROVENANCE), /the limit is/);
});

// --- Whole command on real git repositories ---

const tempDir = (t: TestContext): string => {
  const dir = mkdtempSync(join(tmpdir(), 'health-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

class Repo {
  readonly path: string;
  constructor(root: string, name: string) {
    this.path = join(root, name);
    mkdirSync(this.path, { recursive: true });
    this.git(['init', '-q', '-b', 'main']);
  }
  git(args: string[], date = '2026-03-01T00:00:00Z'): string {
    const proc = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', ...args], {
      cwd: this.path, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    assert.equal(proc.status, 0, `git ${args.join(' ')}: ${proc.stderr}`);
    return proc.stdout.trim();
  }
  write(files: Record<string, string>): void {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.path, path)), { recursive: true });
      writeFileSync(join(this.path, path), text);
    }
  }
  commit(files: Record<string, string>, date: string): string {
    this.write(files);
    this.git(['add', '-A']);
    this.git(['commit', '-q', '-m', 'c'], date);
    return this.git(['rev-parse', 'HEAD']);
  }
}

/** Distinct lines, so git never mistakes one file for a moved copy of another. */
const body = (name: string, lines: number, edit = 0): string =>
  Array.from({ length: lines }, (_, i) => `${name} line ${i} edit ${i === 0 ? edit : 0}\n`).join('');

const RUN: Omit<HealthMapOptions, 'repo' | 'scans' | 'out'> = { against: null, scanCommit: 'HEAD', scanDate: '2026-03-02', judgeVersion: null };

function save(root: string, name: string, result: JudgeResult): string {
  const path = join(root, `${name}.json`);
  writeFileSync(path, JSON.stringify(result));
  return path;
}

const MODULE_LOW = { modular_organization: fail(20), domain_invariants: fail(60) };

test('1,000 tiny perfect files, committed many times over, change nothing on the page', (t) => {
  const root = tempDir(t);
  const build = (name: string, tiny: boolean): Repo => {
    const repo = new Repo(root, name);
    const real = (edit: number): Record<string, string> => ({
      'src/orders/Engine.kt': body('engine', 300, edit), 'src/orders/Small.kt': body('small', 60),
      'src/billing/web/Page.kt': body('page', 150), 'src/billing/domain/Rule.kt': body('rule', 90, edit), 'src/extra/More.kt': body('more', 40),
    });
    const places = [(i: number) => `src/orders/T${i}.kt`, (i: number) => `new/deep/place${i % 40}/T${i}.kt`, (i: number) => `T${i}.kt`, (i: number) => `src/extra/T${i}.kt`];
    for (let round = 0; round < 3; round += 1) {
      repo.commit({ ...real(round), ...(tiny ? Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [places[i % 4](i), `tiny ${i} round ${round}\n`])) : {}) }, `2026-01-1${round}T00:00:00Z`);
    }
    return repo;
  };
  const verdicts: Record<string, Outcome> = {
    'src/orders/Engine.kt': { no_long_functions: fail(10), open_closed: fail(70) }, 'src/orders/Small.kt': { no_long_functions: fail(70) },
    'src/billing/web/Page.kt': 'error', 'src/billing/domain/Rule.kt': LOW,
  };
  const run = (name: string, tiny: boolean): string => {
    const repo = build(name, tiny);
    const files = repo.git(['ls-files']).split('\n').filter((p) => p !== 'src/extra/More.kt');
    const scans = [
      save(root, `${name}-files`, fileResult(Object.fromEntries(files.map((p) => [p, verdicts[p] ?? CLEAN])))),
      save(root, `${name}-orders`, folderResult('code', 'src/orders', MODULE_LOW)), save(root, `${name}-billing`, folderResult('code', 'src/billing', { modular_organization: pass() })),
      save(root, `${name}-layout`, folderResult('structure', 'src', { no_junk_drawer_directories: fail(50) })),
    ];
    const { html } = generateHealthMap({ ...RUN, repo: repo.path, scans, out: join(root, 'x.html') });
    // The whole page, apart from the repository name and commit.
    return html.replaceAll(name, 'NAME').replaceAll(repo.git(['rev-parse', 'HEAD']).slice(0, 8), 'COMMIT');
  };
  const plain = run('plain', false);
  assert.match(plain, /Engine\.kt/);
  assert.match(plain, /src\/extra/, 'the unscanned file beside it stays visible');
  assert.equal(run('noisy', true), plain);
});

test('a non-JavaScript repository works the same way', (t) => {
  const root = tempDir(t);
  const repo = new Repo(root, 'go');
  repo.commit({ 'cmd/main.go': body('main', 40), 'pkg/store/store.go': body('store', 200), 'pkg/store/store_test.go': body('st', 50), 'pkg/queue/q.go': body('q', 80) }, '2026-02-01T00:00:00Z');
  const scans = [save(root, 'files', fileResult({ 'cmd/main.go': CLEAN, 'pkg/store/store.go': LOW, 'pkg/store/store_test.go': LOW })), save(root, 'store', folderResult('code', 'pkg/store', MODULE_LOW))];
  const { model: m } = generateHealthMap({ ...RUN, repo: repo.path, scans, out: join(root, 'x.html') });
  assert.deepEqual([shown(m, 'file'), stubs(m, 'file')], [['pkg/store/store.go'], ['pkg/queue']]);
  assert.deepEqual([shown(m, 'code'), stubs(m, 'code').sort()], [['pkg/store'], []]);
  assert.deepEqual(section(m, 'code').notScored, ['cmd/ (1 file)', 'pkg/queue/ (1 file)']);
});

test('sizes and generated files come from the scanned commit, and later changes are stated', (t) => {
  const root = tempDir(t);
  const repo = new Repo(root, 'r');
  repo.commit({ 'a.kt': body('a', 100), 'b.kt': body('b', 100), 'gen.kt': body('gen', 900), '.gitattributes': 'gen.kt linguist-generated\n' }, '2026-01-01T00:00:00Z');
  const scanned = repo.git(['rev-parse', 'HEAD']);
  repo.git(['mv', 'a.kt', 'moved.kt']);
  repo.commit({ 'b.kt': body('b', 400), 'added.kt': body('added', 30) }, '2026-01-20T00:00:00Z');
  const scans = [save(root, 'scan', fileResult({ 'a.kt': LOW, 'b.kt': LOW, 'gen.kt': LOW }))];
  const go = (against: string | null) => generateHealthMap({ ...RUN, repo: repo.path, scans, scanCommit: scanned, against, out: join(root, 'x.html') });
  const { model: m, html } = go(null);
  assert.deepEqual(bars(m, 'file').map((b) => [b.path, b.lines, b.staleness]), [['a.kt', 100, 'current'], ['b.kt', 100, 'changed']], 'an exact move still holds');
  assert.equal(m.addedSinceScan, 1);
  assert.equal(m.generatedExcluded, 1);
  assert.match(html, /differs from the checkout/);
  assert.ok(bars(go(scanned).model, 'file').every((b) => b.staleness === 'current'));
  assert.equal(repo.git(['status', '--porcelain']), '');

  const unknown = generateHealthMap({ ...RUN, repo: repo.path, scans, scanCommit: '0'.repeat(40), out: join(root, 'x.html') });
  assert.ok(bars(unknown.model, 'file').every((b) => b.staleness === 'unknown'));
  assert.match(unknown.html, /may be out of date/);
  mkdirSync(join(root, 'plain'));
  writeFileSync(join(root, 'plain', 'a.kt'), body('a', 100));
  const plain = generateHealthMap({ ...RUN, repo: join(root, 'plain'), scans, scanCommit: null, out: join(root, 'x.html') });
  assert.deepEqual(section(plain.model, 'file').gone, ['b.kt', 'gen.kt']);
});

test('CLI: byte-identical reruns, refuses to write into the repository, reports bad and empty input', (t) => {
  const root = tempDir(t);
  const repo = new Repo(root, 'r');
  repo.commit({ 'src/a.kt': body('a', 100) }, '2026-02-01T00:00:00Z');
  const scan = save(root, 'scan', fileResult({ 'src/a.kt': LOW }));
  writeFileSync(join(root, 'failed.json'), '');
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, '--repo', repo.path, '--scan-commit', 'HEAD', '--scan-date', '2026-02-02', ...args], { encoding: 'utf8' });
  const first = run('--scan', scan, '--scan', join(root, 'failed.json'), '--out', join(root, '1.html'));
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /Design: no scan given/);
  assert.match(readFileSync(join(root, '1.html'), 'utf8'), /1 input held no result/);
  run('--scan', scan, '--scan', join(root, 'failed.json'), '--out', join(root, '2.html'));
  assert.equal(readFileSync(join(root, '1.html'), 'utf8'), readFileSync(join(root, '2.html'), 'utf8'));
  assert.equal(run('--scan', scan, '--out', join(repo.path, 'x.html')).status, 2);
  assert.equal(run('--scan', scan, '--out', join(root, '3.html'), '--against', 'nope').status, 2);
  writeFileSync(join(root, 'other.json'), '[1]');
  assert.match(run('--scan', join(root, 'other.json'), '--out', join(root, '4.html')).stderr, /No scored judge-code/);
});
