/** Offline tests for the before/after comparison. Every score and repository here is FIXTURE data. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { generateComparison, type CompareOptions } from './health-map-compare.mts';
import { compareScans, measureNoise, MIN_NOISE_SAMPLES, NOISE_POINTS, partsInOrder, type ComparedFile, type CompareModel, type SideInput } from './health-map/compare.mts';
import { packComparison, renderComparison, type CompareProvenance } from './health-map/compare-render.mts';
import { MAX_PAGE_BYTES } from './health-map/render.mts';
import { addScan, emptyScanData } from './health-map/scan-input.mts';

type Scores = Record<string, number>;
type Kind = Scores | 'failed' | 'skipped' | 'missing' | 'test';
interface Spec { kind: Kind; lines?: number; blob?: string }
const BAR = 80;
const CLEAN: Scores = { x: 99 };

function result(files: Record<string, Spec>, extra: object = {}) {
  return {
    status: 'scored', mode: 'file', rubric: 'fixture', pass_threshold: BAR, returned_model: 'fixture-model',
    file_results: Object.entries(files).filter(([, f]) => f.kind !== 'missing').map(([file, f]) => ({
      file,
      ...(f.kind === 'failed' ? { status: 'error', checks: null }
        : f.kind === 'skipped' ? { status: 'skipped', checks: null }
          : f.kind === 'test' ? { status: 'scored', file_role: 'test:unit', checks: { x: { choice: 'fail', score: 1 } } }
            : { status: 'scored', checks: Object.fromEntries(Object.entries(f.kind as Scores).map(([id, score]) => [id, { choice: score < BAR ? 'fail' : 'pass', score }])) }),
    })),
    ...extra,
  };
}

let blobs = 0;
function side(files: Record<string, Spec>, extra: object = {}): SideInput {
  const scan = emptyScanData();
  assert.ok(addScan(scan, result(files, extra)));
  const paths = Object.keys(files);
  return {
    scan, eligible: paths, generated: new Set(),
    lines: new Map(paths.map((p) => [p, files[p].lines ?? 100])),
    blobs: new Map(paths.map((p) => [p, files[p].blob ?? `blob ${blobs += 1}`])),
  };
}

const compare = (before: Record<string, Spec>, after: Record<string, Spec>, renames: Record<string, string> = {}): CompareModel =>
  compareScans(side(before), side(after), new Map(Object.entries(renames)), (p) => p.includes('.test.'));
const find = (m: CompareModel, path: string): ComparedFile => m.files.find((f) => f.path === path)!;
/** One file, one criterion, from one score to another. */
const one = (x: number, y: number, extra: Partial<Spec> = {}): ComparedFile => find(compare({ 'a.ts': { kind: { x }, ...extra } }, { 'a.ts': { kind: { x: y }, ...extra } }), 'a.ts');
const partsOf = (f: ComparedFile) => partsInOrder(f).map((p) => [p.part, p.points]);

test('a criterion becomes what stayed, what improved and what regressed', () => {
  assert.deepEqual(partsOf(one(20, 95)), [['improved', 60]]);
  assert.deepEqual(partsOf(one(20, 50)), [['still', 30], ['improved', 30]]);
  assert.deepEqual(partsOf(one(50, 20)), [['still', 30], ['regressed', 30]]);
  assert.deepEqual(partsOf(one(95, 20)), [['regressed', 60]]);
  assert.deepEqual(partsOf(one(40, 40)), [['still', 40]]);
  assert.equal(one(95, 81).drawn, false, 'passes on both sides, however far it moved');
});

test('moves within judge noise are drawn as unchanged, also across the bar', () => {
  assert.equal(compare({ 'a.ts': { kind: CLEAN } }, { 'a.ts': { kind: CLEAN } }).noise.points, NOISE_POINTS);
  assert.deepEqual(partsOf(one(40, 40 + NOISE_POINTS)), [['still', 40]], 'keeps its first length');
  assert.deepEqual(partsOf(one(40, 40 - NOISE_POINTS)), [['still', 40]]);
  assert.deepEqual(partsOf(one(40, 41 + NOISE_POINTS)), [['still', 31], ['improved', 9]]);
  assert.deepEqual(partsOf(one(77, 84)), [['still', 3]], 'not called gone');
  assert.deepEqual(partsOf(one(84, 77)), [['still', 3]], 'not called new, and not hidden');
  assert.equal(one(84, 77).criteria[0].outcome, 'within-noise');
});

test('noise is measured from unchanged files when there are enough of them', () => {
  const many = (n: number) => measureNoise(Array.from({ length: n }, (_, i) => {
    const at = (score: number) => ({ path: `f${i}`, lines: 50, why: '', scores: new Map([['x', { score, bar: BAR }], ['clean', { score: i % 2 ? 81 : 99, bar: BAR }]]) });
    return [at(40), at(40 + (i % 10))];
  }));
  const few = many(MIN_NOISE_SAMPLES - 1);
  assert.deepEqual([few.measured, few.points], [false, NOISE_POINTS]);
  const enough = many(MIN_NOISE_SAMPLES);
  assert.deepEqual([enough.measured, enough.points, enough.samples, enough.largest, enough.crossed], [true, 8, MIN_NOISE_SAMPLES, 9, 0], 'passing criteria do not count');

  const files = (bump: number): Record<string, Spec> => Object.fromEntries([
    ...Array.from({ length: MIN_NOISE_SAMPLES }, (_, i): [string, Spec] => [`s/f${i}.ts`, { kind: { x: 40 + bump * 3 }, blob: `same ${i}` }]),
    ['s/edited.ts', { kind: { x: 40 + bump * 5 } }],
  ]);
  const m = compare(files(0), files(1));
  assert.equal(m.noise.points, 3);
  assert.equal(find(m, 's/edited.ts').criteria[0].outcome, 'improved', 'a smaller measured noise lets a smaller change show');
  assert.match(page(m), /Moves of 3 points or less.*Measured in these two scans: of 50 scores/);
  assert.match(page(compare({ 'a.ts': { kind: { x: 4 } } }, { 'a.ts': { kind: { x: 4 } } })), /Moves of 8 points or less.*standing constant, not measured here/);
});

test('unchanged content keeps its first verdict, whatever the second scan says', () => {
  assert.deepEqual(partsOf(one(20, 95, { blob: 's' })), [['still', 60]]);
  assert.equal(one(95, 20, { blob: 's' }).drawn, false);
  const lost = find(compare({ 'a.ts': { kind: { x: 20 }, blob: 's' } }, { 'a.ts': { kind: 'failed', blob: 's' } }), 'a.ts');
  assert.deepEqual([lost.presence, partsOf(lost)], ['both', [['still', 60]]]);
});

test('inside a bar each colour is one run, lowest score first', () => {
  const m = compare({ 'a.ts': { kind: { p: 10, q: 60, r: 30, s: 99, t: 5 } } }, { 'a.ts': { kind: { p: 50, q: 20, r: 31, s: 50, t: 95 } } });
  assert.deepEqual(partsInOrder(find(m, 'a.ts')).map((p) => [p.part, p.check, p.points]), [
    ['still', 'p', 30], ['still', 'q', 20], ['still', 'r', 50],
    ['improved', 't', 75], ['improved', 'p', 40],
    ['regressed', 'q', 40], ['regressed', 's', 30],
  ]);
});

test('deleted, new, unmatched and not scored files stay apart; not scored is never better or worse', () => {
  const low = { x: 20 };
  const m = compare({
    'a/deleted.ts': { kind: low }, 'a/failed.ts': { kind: low }, 'a/skip.ts': { kind: low }, 'a/unknown.ts': { kind: 'missing' }, 'a/clean.ts': { kind: CLEAN },
    'a/both.ts': { kind: low }, 'a/cleangone.ts': { kind: CLEAN }, 'a/part.ts': { kind: { x: 20 } },
  }, {
    'a/failed.ts': { kind: 'failed' }, 'a/skip.ts': { kind: 'skipped' }, 'a/unknown.ts': { kind: low }, 'a/clean.ts': { kind: 'failed' },
    'a/new.ts': { kind: low }, 'a/cleannew.ts': { kind: CLEAN }, 'a/both.ts': { kind: low }, 'a/part.ts': { kind: { y: 20 } },
  });
  const expected: Record<string, [string, unknown[]]> = {
    deleted: ['deleted', [['improved', 60]]], new: ['new', [['regressed', 60]]], both: ['both', [['still', 60]]],
    failed: ['unknown-after', [['unknown', 60]]], skip: ['unknown-after', [['unknown', 60]]], unknown: ['unknown-before', [['unknown', 60]]], clean: ['unknown-after', []],
    part: ['both', [['unknown', 60], ['unknown', 60]]],
  };
  for (const [name, [presence, parts]] of Object.entries(expected)) {
    const f = find(m, `a/${name}.ts`);
    assert.deepEqual([f.presence, partsOf(f), f.drawn], [presence, parts, true], name);
  }
  assert.equal(find(m, 'a/cleangone.ts').drawn || find(m, 'a/cleannew.ts').drawn, false);
  const drawn = packComparison(m).S[0].g.flatMap((g) => g[2] as unknown as Array<[string, string, string, number, Array<[number, number, string]>, string, string[], string]>);
  const look = (name: string) => { const b = drawn.find((x) => x[1] === `a/${name}.ts`)!; return [b[7], b[4][0]?.[2] ?? 'stub']; };
  assert.deepEqual(['deleted', 'new', 'failed', 'clean', 'both'].map(look), [['−', 'de'], ['+', 'wo'], ['?', 'uk'], ['?', 'stub'], ['', 'st']]);
  assert.deepEqual(m.neverScanned, []);
});

test('renames match by git, and a file moved among the tests is unknown rather than deleted', () => {
  const m = compare(
    { 'old/a.ts': { kind: { x: 10 } }, 'b.ts': { kind: { x: 10 } } },
    { 'new/a.ts': { kind: CLEAN }, 'b.test.ts': { kind: CLEAN } },
    { 'old/a.ts': 'new/a.ts', 'b.ts': 'b.test.ts' },
  );
  assert.deepEqual([find(m, 'new/a.ts').renamed, partsOf(find(m, 'new/a.ts'))], [true, [['improved', 70]]]);
  const moved = find(m, 'b.test.ts');
  assert.equal(moved.presence, 'unknown-after');
  assert.match(moved.after!.why, /test or other file/);
  assert.equal(m.files.length, 2);
});

test('test roles stay off the page; in neither scan is said in words', () => {
  const m = compare(
    { 'unit.ts': { kind: 'test' }, 'y.ts': { kind: 'missing' }, 'z.ts': { kind: 'failed' } },
    { 'unit.ts': { kind: 'test' }, 'y.ts': { kind: 'missing' }, 'z.ts': { kind: 'failed' } },
  );
  assert.equal(find(m, 'unit.ts'), undefined);
  assert.equal(find(m, 'y.ts').drawn, false);
  assert.deepEqual(m.neverScanned, [{ path: 'y.ts', files: 1 }]);
  assert.equal(find(m, 'z.ts').drawn, true);
});

test('files under 25 lines are left out, and a side that short is unknown', () => {
  const m = compare(
    { 's.ts': { kind: { x: 5 }, lines: 24 }, 'cut.ts': { kind: CLEAN, lines: 300 }, 'shrunk.ts': { kind: { x: 5 }, lines: 300 }, 'grew.ts': { kind: { x: 5 }, lines: 3 } },
    { 's.ts': { kind: { x: 95 }, lines: 24 }, 'cut.ts': { kind: { x: 5 }, lines: 1 }, 'shrunk.ts': { kind: CLEAN, lines: 1 }, 'grew.ts': { kind: { x: 5 }, lines: 90 }, 'n.ts': { kind: { x: 5 }, lines: 3 } },
  );
  assert.deepEqual(m.files.filter((f) => f.drawn).map((f) => [f.path, partsOf(f)]), [['grew.ts', [['unknown', 75]]], ['shrunk.ts', [['unknown', 75]]]], 'a file cut to one line is neither better nor worse');
});

test('bars are ordered by how far below they were before, with what is new at the end', () => {
  const m = compare({ 'a/x.ts': { kind: { x: 40 } }, 'a/y.ts': { kind: { x: 10 } }, 'a/z.ts': { kind: CLEAN } }, { 'a/x.ts': { kind: { x: 0 } }, 'a/y.ts': { kind: CLEAN }, 'a/z.ts': { kind: { x: 0 } } });
  assert.deepEqual(m.groups.map((g) => g.files.map((f) => f.name)), [['y.ts', 'x.ts', 'z.ts']]);
});

test('scans run differently are called out', () => {
  const files: Record<string, Spec> = { 'a.ts': { kind: { x: 5 } } };
  assert.deepEqual(compareScans(side(files), side(files), new Map(), () => false).mismatches, []);
  const other = compareScans(side(files), side(files, { returned_model: 'other', check_thresholds: { x: 50 }, excluded_checks: ['y'] }), new Map(), () => false);
  assert.equal(other.mismatches.length, 3);
  assert.match(page(other), /not run the same way/);
});

const PROVENANCE: CompareProvenance = {
  repoName: 'fixture-repo', beforeCommit: 'a'.repeat(40), afterCommit: 'b'.repeat(40), afterFollowsBefore: true,
  judgeVersion: 'v0.0.0-fixture', models: ['fixture-model'], scanDate: '1 January 2026 (UTC)',
};
const page = (m: CompareModel): string => renderComparison(m, PROVENANCE);

/** WCAG contrast ratio, which ignores hue. */
function contrast(a: string, b: string): number {
  const light = (hex: string): number => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('still there is fainter than improved without hue, and still visible', () => {
  const html = page(compare({ 'a.ts': { kind: { x: 5 } } }, { 'a.ts': { kind: { x: 50 } } }));
  const [, nowLight, nowDark] = /--now:light-dark\((#\w+),(#\w+)\)/.exec(html)!;
  const [, upLight, upDark] = /--up:light-dark\((#\w+),(#\w+)\)/.exec(html)!;
  for (const [now, up, background] of [[nowLight, upLight, '#ffffff'], [nowDark, upDark, '#0a0a0a']]) {
    assert.ok(contrast(up, now) >= 1.8, `${up} on ${now}`);
    assert.ok(contrast(now, background) >= 1.6, `${now} on ${background}`);
    assert.ok(contrast(up, background) > contrast(now, background), 'improved stands out more');
  }
  assert.doesNotMatch(html, /i\.im\{width/, 'improved is as wide as the others');
});

test('page: self-contained, safe and small, with no percentages and no severities', () => {
  const html = page(compare({ 'src/</script>.ts': { kind: { x: 5 } }, 'src/x.ts': { kind: CLEAN } }, { 'src/</script>.ts': { kind: { x: 50 } }, 'src/x.ts': { kind: { x: 5 } } }));
  assert.ok(Buffer.byteLength(html) < MAX_PAGE_BYTES);
  assert.equal(html.split('</script>').length, 3);
  assert.doesNotMatch(html, /https?:\/\/|100vh|--chart-|:root|\bfetch\(|transition|animation/);
  const text = html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(text, /\d%|\berrors?\b|\bwarnings?\b/i);
  for (const colour of ['#22a355', '#34d07a', '#dc2626', '#ff6b6b', '#c4c4c4', '#525252', 'repeating-linear-gradient']) assert.ok(html.includes(colour), colour);
  for (const [, name] of html.matchAll(/var\((--[a-z-]+)\)/g)) {
    assert.ok(['--q', '--bg', '--ln', '--now', '--up', '--wo'].includes(name), `${name} needs a fallback`);
  }
});

const LOW: Scores = { no_long_functions: 5 };

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'health-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('whole command on git: renames followed, deterministic, and 1,000 tiny perfect files change nothing', (t) => {
  const root = tempDir(t);
  const body = (name: string, lines: number, edit = 0): string => Array.from({ length: lines }, (_, i) => `${name} ${i} ${i < edit ? 'x' : ''}\n`).join('');
  const run = (name: string, tiny: boolean) => {
    const repo = join(root, name);
    mkdirSync(repo, { recursive: true });
    const git = (...args: string[]): string => {
      const proc = spawnSync('git', ['-c', 'user.email=t@e.x', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', ...args], {
        cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' },
      });
      assert.equal(proc.status, 0, proc.stderr);
      return proc.stdout.trim();
    };
    const write = (files: Record<string, string>): void => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), text);
      }
    };
    const extra = (round: number): Record<string, string> => (tiny
      ? Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`${['src/a', 'src/new', 'zz', 'src/b/deep'][i % 4]}/T${i}.kt`, `t ${i} ${round}\n`])) : {});
    git('init', '-q', '-b', 'main');
    write({ 'src/a/One.kt': body('one', 200), 'src/a/Two.kt': body('two', 80), 'src/a/Three.kt': body('three', 60), 'src/b/Old.kt': body('old', 90), ...extra(0) });
    git('add', '-A');
    git('commit', '-qm', '1');
    git('mv', 'src/b/Old.kt', 'src/b/Fresh.kt');
    write({ 'src/a/One.kt': body('one', 120), 'src/b/Fresh.kt': body('old', 90, 5), 'src/b/New.kt': body('new', 70), ...extra(1) });
    git('add', '-A');
    git('commit', '-qm', '2');
    const scan = (rev: string, marks: Record<string, Kind>): string => {
      const files = Object.fromEntries(git('ls-tree', '-r', '--name-only', rev).split('\n').map((p): [string, Spec] => [p, { kind: marks[p] ?? { no_long_functions: 99 } }]));
      const path = join(root, `${name}-${rev.replace('~', '-old')}.json`);
      writeFileSync(path, JSON.stringify(result(files)));
      return path;
    };
    const options: CompareOptions = {
      repo, before: 'HEAD~', after: 'HEAD', out: join(root, 'x.html'), scanDate: '2026-01-02', judgeVersion: null,
      beforeScans: [scan('HEAD~', { 'src/a/One.kt': LOW, 'src/a/Two.kt': LOW, 'src/b/Old.kt': LOW })],
      afterScans: [scan('HEAD', { 'src/a/One.kt': { no_long_functions: 60 }, 'src/a/Two.kt': LOW, 'src/b/New.kt': LOW })],
    };
    const first = generateComparison(options);
    assert.equal(generateComparison(options).html, first.html);
    assert.equal(git('status', '--porcelain'), '');
    assert.throws(() => generateComparison({ ...options, out: join(repo, 'x.html') }), /outside/);
    return first;
  };
  const plain = run('plain', false);
  assert.deepEqual([find(plain.model, 'src/b/Fresh.kt').renamed, partsOf(find(plain.model, 'src/b/Fresh.kt'))], [true, [['improved', 75]]]);
  // The whole page, apart from the repository name and commits.
  const essence = (r: ReturnType<typeof run>, name: string): string => r.html.replaceAll(name, 'NAME').replace(/(Before|after) [0-9a-f]{8}/g, '$1 COMMIT');
  assert.equal(essence(run('noisy', true), 'noisy'), essence(plain, 'plain'));
});
