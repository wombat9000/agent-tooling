/** Pieces shared by the health map page and the before/after comparison. */
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { classifySourceFile, isSkippedDirPath, isSupportedCodeFilename, isTestOrSupportPath } from '../../skills/judge-code/scripts/inputs/classify-path.mts';
import { CONVENTIONS_CHECK_ID } from '../../skills/judge-code/scripts/rubrics/types.mts';
import { loadRubricCatalog } from '../snapshot.mts';
import type { CheckRule, ScanData } from './scan-input.mts';
import { git } from './source.mts';

/** judge-code version pinned by the repository at the scanned commit, if it installs the skill. */
export function pinnedJudgeVersion(repo: string, commit: string | null): string | null {
  const lock = commit ? git(repo, ['show', `${commit}:skills-lock.json`])?.toString('utf8') : undefined;
  try {
    const ref = JSON.parse(lock ?? '')?.skills?.['judge-code']?.ref;
    return typeof ref === 'string' && ref ? `${ref} (from the repository's skills-lock.json)` : null;
  } catch {
    return null;
  }
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error(`Not a date: ${iso}`);
  return `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)} (UTC)`;
}

/** Real location of a path that may not exist yet, so a symlink cannot hide a write into the repo. */
function realOutput(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realOutput(parent), basename(path));
}

const extensionOf = (path: string): string => /\.[^./]+$/.exec(basename(path))?.[0] ?? '';

/** What a full scan would include: judge-code's own rule, plus any other file type the scan holds. */
export function eligibleFiles(paths: readonly string[], scan: ScanData): string[] {
  const scannedTypes = new Set([...scan.files.keys()].map(extensionOf).filter(Boolean));
  return paths.filter((path) => {
    if (isSkippedDirPath(path, false)) return false;
    if (isSupportedCodeFilename(basename(path))) return classifySourceFile(path) === 'production';
    return scannedTypes.has(extensionOf(path)) && !/\.[cm]?tsx?$/.test(path) && !isTestOrSupportPath(path);
  });
}

/**
 * Which criteria a section shows, by the rubrics' own scope. Module scans re-score file criteria, so
 * only the scope keeps those out of the module section. File mode runs nothing but file criteria, and
 * structure mode nothing but structure criteria, so one the rubrics here do not know is still theirs;
 * in a module scan it could be either, so it stays out and the page says so.
 */
export function checkRule(): CheckRule {
  const catalog = loadRubricCatalog();
  const wanted = { file: 'file', code: 'module', structure: 'structure' } as const;
  return (id, kind) => {
    // judge-code scores conventions with the whole module or the whole structure, never per file.
    if (id === CONVENTIONS_CHECK_ID) return kind === 'file' ? 'elsewhere' : 'use';
    const check = catalog.checks_by_id[id];
    if (!check) return kind === 'code' ? 'unknown' : 'use';
    return check.scope === wanted[kind] ? 'use' : 'elsewhere';
  };
}

export function openRepoDir(path: string): string {
  const repo = realpathSync(resolve(path));
  if (!statSync(repo).isDirectory()) throw new Error(`Not a directory: ${repo}`);
  return repo;
}

/** Refuse to write inside the repository being drawn. */
export function checkOutput(repo: string, path: string): string {
  const out = resolve(path);
  const inside = relative(repo, realOutput(out));
  if (inside === '' || !(inside.startsWith('..') || isAbsolute(inside))) {
    throw new Error('--out must be outside the repository');
  }
  return out;
}
