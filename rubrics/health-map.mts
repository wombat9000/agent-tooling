#!/usr/bin/env node
/**
 * Draw one repository's code quality as a self-contained HTML page from existing judge-code output
 * (`pnpm rubrics:health-map`). Offline and deterministic: no model calls, read-only on the repo.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isTestOrSupportPath } from '../skills/judge-code/scripts/inputs/classify-path.mts';
import { addFailedInputs, foldersOf } from './health-map/failed-inputs.mts';
import { buildModel, MIN_LINES } from './health-map/model.mts';
import { renderHealthMap } from './health-map/render.mts';
import { checkOutput, checkRule, eligibleFiles, formatDate, openRepoDir, pinnedJudgeVersion } from './health-map/run.mts';
import { emptyScanData, loadScans } from './health-map/scan-input.mts';
import { differencesSince, gitText, markedGenerated, openCommit, openWorkingTree, resolveCommit } from './health-map/source.mts';
import { readTargetRepoGitInfo } from './snapshot.mts';

const USAGE = `Usage: node rubrics/health-map.mts --repo DIR --scan PATH [--scan PATH ...] --out FILE.html

Draw files, modules and folder structure below their pass bars, from existing judge-code --json output
or rubrics:scan snapshots. Never scores anything.

  --repo DIR            Repository to read (read-only)
  --scan PATH           File, module or structure results: a .json file, or a directory of them
                        (repeatable; later wins). A section whose scan is missing says so.
  --out FILE            HTML file to write, outside the repository
  --against REV         Say what is out of date against this revision (default: the files on disk)
  --scan-commit REV     Commit that was scanned, when the output does not record it
  --scan-date DATE      When it was scanned, when the output does not record it
  --judge-version V     judge-code version, when the output does not record it
  --help, -h            Show this help
`;

export interface HealthMapOptions {
  repo: string;
  scans: string[];
  out: string;
  against: string | null;
  scanCommit: string | null;
  scanDate: string | null;
  judgeVersion: string | null;
}

export function generateHealthMap(options: HealthMapOptions) {
  const repo = openRepoDir(options.repo);
  const out = checkOutput(repo, options.out);
  const scan = loadScans(options.scans.map((s) => resolve(s)), checkRule(), emptyScanData());
  if (scan.files.size + scan.modules.size + scan.structures.size === 0) throw new Error('No scored judge-code results in the scan inputs');

  const rawCommit = options.scanCommit ?? scan.commit;
  const commit = rawCommit ? resolveCommit(repo, rawCommit) : null;
  const source = commit ? openCommit(repo, commit) : openWorkingTree(repo);
  const eligible = eligibleFiles(source.paths, scan);
  const candidates = [...new Set([...eligible, ...scan.files.keys()])];
  const wanted = new Set(candidates);
  const lines = source.countLines(source.paths.filter((p) => wanted.has(p)));

  // Folders of long files only, so tiny ones cannot make a name ambiguous.
  const failed = addFailedInputs(scan, foldersOf(eligible.filter((p) => (lines.get(p) ?? 0) >= MIN_LINES)));

  const against = options.against ? resolveCommit(repo, options.against) : null;
  if (options.against && !against) throw new Error(`--against ${options.against} is not a commit in the repository`);
  const checkout = readTargetRepoGitInfo(repo);
  const comparedCommit = against ?? (checkout.commit === 'unknown' ? null : checkout.commit);

  const model = buildModel({
    scan,
    lines,
    eligible,
    generated: markedGenerated(repo, commit, candidates),
    isTest: isTestOrSupportPath,
    differences: commit ? differencesSince(repo, commit, against) : null,
  });
  const recordedDate = options.scanDate ?? scan.timestamp;
  const html = renderHealthMap(model, {
    repoName: basename(repo),
    scanCommit: commit ?? rawCommit,
    scanCommitPresent: commit !== null,
    scannedDirty: scan.scannedDirty,
    comparedWith: against
      ? `${options.against}, ${against.slice(0, 8)}`
      : comparedCommit ? `the checkout, ${comparedCommit.slice(0, 8)}${checkout.branch ? ` (${checkout.branch})` : ''}${checkout.dirty ? ' with uncommitted changes' : ''}` : null,
    comparedCommit: !against && checkout.dirty ? null : comparedCommit,
    comparedIsLater: commit !== null && comparedCommit !== null && gitText(repo, ['merge-base', commit, comparedCommit]) === commit,
    judgeVersion: options.judgeVersion ?? scan.judgeVersion ?? pinnedJudgeVersion(repo, commit),
    models: scan.models,
    scanDate: recordedDate
      ? formatDate(recordedDate)
      : scan.newestInput ? `${formatDate(scan.newestInput.toISOString())}, from the output file's date` : 'date not recorded',
    excludedChecks: scan.excludedChecks,
    unknownChecks: scan.unknownChecks,
    failed,
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, { encoding: 'utf8', mode: 0o600 });
  return { model, scan, failed, out, html };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      scan: { type: 'string', multiple: true, default: [] },
      out: { type: 'string' },
      against: { type: 'string' },
      'scan-commit': { type: 'string' },
      'scan-date': { type: 'string' },
      'judge-version': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (!values.repo || !values.out || values.scan.length === 0) {
    throw new Error(`--repo, --out and a scan are required\n\n${USAGE}`);
  }
  const started = performance.now();
  const { model, scan, failed, out, html } = generateHealthMap({
    repo: values.repo,
    scans: values.scan,
    out: values.out,
    against: values.against ?? null,
    scanCommit: values['scan-commit'] ?? null,
    scanDate: values['scan-date'] ?? null,
    judgeVersion: values['judge-version'] ?? null,
  });
  const names = { file: 'Files', code: 'Design', structure: 'Layout' };
  process.stdout.write(`${[
    ...model.sections.map((section) => {
      if (!section.given) return `${names[section.kind]}: no scan given`;
      const bars = section.groups.flatMap((g) => g.bars);
      return `${names[section.kind]}: ${bars.filter((b) => b.unknown === '').length} bars in ${section.groups.length} groups (${section.groups.map((g) => g.label).join(', ')}); ${bars.filter((b) => b.unknown !== '').length} not scored`;
    }),
    `Inputs: ${scan.failedInputs.length} without a result (${failed.byManifest} placed by a manifest, ${failed.byName} by file name, ${failed.unplaced} not placed), ${scan.ignoredInputs.length} ignored`,
    `Wrote ${out} (${Buffer.byteLength(html)} bytes) in ${((performance.now() - started) / 1000).toFixed(1)}s`,
  ].join('\n')}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
