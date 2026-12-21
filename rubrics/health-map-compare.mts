#!/usr/bin/env node
/**
 * Draw what changed between two scanned commits (`pnpm rubrics:health-map-compare`).
 * Offline and deterministic: no model calls, read-only on the repository.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isTestOrSupportPath } from '../skills/judge-code/scripts/inputs/classify-path.mts';
import { compareScans, type SideInput } from './health-map/compare.mts';
import { noiseSentences, renderComparison } from './health-map/compare-render.mts';
import { checkOutput, checkRule, eligibleFiles, formatDate, openRepoDir } from './health-map/run.mts';
import { addUnique, emptyScanData, loadScans, type CheckRule } from './health-map/scan-input.mts';
import { blobIds, gitText, markedGenerated, openCommit, renamesBetween, resolveCommit } from './health-map/source.mts';

const USAGE = `Usage: node rubrics/health-map-compare.mts --repo DIR --before REV --before-scan PATH --after REV --after-scan PATH --out FILE.html

Draw, per file, what changed between existing judge-code file scans of two commits. Never scores anything.

  --repo DIR            Git repository holding both commits (read-only)
  --before REV          Earlier commit; --before-scan PATH its scan (repeatable)
  --after REV           Later commit; --after-scan PATH its scan (repeatable)
  --out FILE            HTML file to write, outside the repository
  --scan-date DATE      When the scans ran, when the output does not record it
  --judge-version V     judge-code version, when the output does not record it
  --help, -h            Show this help
`;

export interface CompareOptions {
  repo: string;
  before: string;
  beforeScans: string[];
  after: string;
  afterScans: string[];
  out: string;
  scanDate: string | null;
  judgeVersion: string | null;
}

function loadSide(repo: string, rev: string, scans: readonly string[], rule: CheckRule): SideInput & { commit: string } {
  const commit = resolveCommit(repo, rev);
  if (!commit) throw new Error(`${rev} is not a commit in the repository`);
  const scan = loadScans(scans.map((s) => resolve(s)), rule, emptyScanData());
  if (scan.files.size === 0) throw new Error(`No scored judge-code file results for ${rev}`);
  if (scan.commit && scan.commit !== commit) throw new Error(`The scan for ${rev} is of another commit, ${scan.commit}`);
  const source = openCommit(repo, commit);
  const eligible = eligibleFiles(source.paths, scan);
  const wanted = new Set([...eligible, ...scan.files.keys()]);
  return {
    commit, scan, eligible,
    lines: source.countLines(source.paths.filter((p) => wanted.has(p))),
    generated: markedGenerated(repo, commit, [...wanted]),
    blobs: blobIds(repo, commit),
  };
}

export function generateComparison(options: CompareOptions) {
  const repo = openRepoDir(options.repo);
  const out = checkOutput(repo, options.out);
  const rule = checkRule();
  const before = loadSide(repo, options.before, options.beforeScans, rule);
  const after = loadSide(repo, options.after, options.afterScans, rule);
  const model = compareScans(before, after, renamesBetween(repo, before.commit, after.commit), isTestOrSupportPath);
  const models: string[] = [];
  addUnique(models, [...before.scan.models.file, ...after.scan.models.file]);
  const versions = [...new Set([before.scan.judgeVersion, after.scan.judgeVersion].filter((v): v is string => v !== null))];
  const newest = [before.scan.newestInput, after.scan.newestInput].filter((d): d is Date => d !== null).sort((a, b) => +b - +a)[0];
  const recorded = options.scanDate ?? [before.scan.timestamp, after.scan.timestamp].filter(Boolean).sort().pop() ?? null;
  const html = renderComparison(model, {
    repoName: basename(repo),
    beforeCommit: before.commit,
    afterCommit: after.commit,
    afterFollowsBefore: gitText(repo, ['merge-base', before.commit, after.commit]) === before.commit,
    judgeVersion: options.judgeVersion ?? (versions.length > 0 ? versions.join(' and ') : null),
    models,
    scanDate: recorded ? formatDate(recorded) : newest ? `${formatDate(newest.toISOString())}, from the output file's date` : 'date not recorded',
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html, { encoding: 'utf8', mode: 0o600 });
  return { model, html, out };
}

function main(): void {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      before: { type: 'string' },
      'before-scan': { type: 'string', multiple: true, default: [] },
      after: { type: 'string' },
      'after-scan': { type: 'string', multiple: true, default: [] },
      out: { type: 'string' },
      'scan-date': { type: 'string' },
      'judge-version': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }
  const { repo, before, after, out } = values;
  if (!repo || !before || !after || !out || values['before-scan'].length === 0 || values['after-scan'].length === 0) {
    throw new Error(`--repo, --before, --before-scan, --after, --after-scan and --out are required\n\n${USAGE}`);
  }
  const started = performance.now();
  const { model, html } = generateComparison({
    repo, before, after, out,
    beforeScans: values['before-scan'],
    afterScans: values['after-scan'],
    scanDate: values['scan-date'] ?? null,
    judgeVersion: values['judge-version'] ?? null,
  });
  process.stdout.write(`${[
    ...noiseSentences(model),
    ...model.mismatches,
    `${model.renamed} files matched as renamed, ${model.files.filter((f) => f.drawn).length} drawn, ${model.groups.length} groups`,
    `Wrote ${resolve(out)} (${Buffer.byteLength(html)} bytes) in ${((performance.now() - started) / 1000).toFixed(1)}s`,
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
