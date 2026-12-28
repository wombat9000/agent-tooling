/** Read-only access to a repository's files, attributes and differences. */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { compareCodepoint } from '../snapshot.mts';

const MAX_GIT_OUTPUT = 512 * 1024 * 1024;

/** Runs git without locks, prompts or lazy fetching, so it can neither write nor use the network. */
export function git(repo: string, args: string[], input?: string): Buffer | null {
  const proc = spawnSync('git', ['-C', repo, ...args], {
    maxBuffer: MAX_GIT_OUTPUT,
    input,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  return proc.error || proc.status !== 0 ? null : proc.stdout;
}

export function gitText(repo: string, args: string[]): string | null {
  return git(repo, args)?.toString('utf8').trim() ?? null;
}

export function resolveCommit(repo: string, rev: string): string | null {
  return gitText(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`]) || null;
}

export function splitNul(buffer: Buffer | null): string[] {
  return buffer ? buffer.toString('utf8').split('\0').filter(Boolean) : [];
}

export interface RepoSource {
  /** Every path, repo-relative with forward slashes, sorted. */
  paths: string[];
  /** Line counts by path; a path that cannot be read is absent. */
  countLines(paths: readonly string[]): Map<string, number>;
}

export function countLines(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

function walk(root: string, prefix = ''): string[] {
  return readdirSync(join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name === '.git' || entry.name === 'node_modules' ? [] : walk(root, path);
    return entry.isFile() ? [path] : [];
  });
}

/** The files on disk: what git tracks, or everything when this is not a git checkout. */
export function openWorkingTree(repo: string): RepoSource {
  const listed = git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return {
    paths: [...new Set(listed ? splitNul(listed) : walk(repo))].sort(compareCodepoint),
    countLines(paths) {
      const out = new Map<string, number>();
      for (const path of paths) {
        try {
          out.set(path, countLines(readFileSync(join(repo, path), 'utf8')));
        } catch {
          // Deleted on disk but still in the index: not part of this checkout.
        }
      }
      return out;
    },
  };
}

export function openCommit(repo: string, commit: string): RepoSource {
  const listed = git(repo, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', commit]);
  if (!listed) throw new Error(`Cannot list commit ${commit} in ${repo}`);
  return {
    paths: splitNul(listed).sort(compareCodepoint),
    countLines(paths) {
      const out = new Map<string, number>();
      const safe = paths.filter((path) => !path.includes('\n'));
      const data = git(repo, ['cat-file', '--batch'], safe.map((path) => `${commit}:${path}\n`).join(''));
      if (!data) throw new Error(`Cannot read files at ${commit} in ${repo}`);
      let offset = 0;
      for (const path of safe) {
        const headerEnd = data.indexOf(10, offset);
        const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(data.toString('utf8', offset, headerEnd));
        offset = headerEnd + 1;
        if (!match) continue;
        const size = Number(match[2]);
        if (match[1] === 'blob') out.set(path, countLines(data.toString('utf8', offset, offset + size)));
        offset += size + 1;
      }
      return out;
    },
  };
}

/** Paths the repository itself marks as generated or vendored in .gitattributes. */
export function markedGenerated(repo: string, commit: string | null, paths: readonly string[]): Set<string> {
  const args = ['check-attr', '-z', '--stdin', ...(commit ? [`--source=${commit}`] : []), 'linguist-generated', 'linguist-vendored'];
  const input = paths.map((p) => `${p}\0`).join('');
  const fields = (git(repo, args, input) ?? Buffer.alloc(0)).toString('utf8').split('\0');
  const out = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (fields[i + 2] === 'set' || fields[i + 2] === 'true') out.add(fields[i]);
  }
  return out;
}

export interface Differences {
  /** Content changed, or removed, since the scan. */
  stale: Map<string, 'changed' | 'removed'>;
  added: string[];
}

/** Compare the scanned commit with another commit, or with the files on disk when `against` is null. */
export function differencesSince(repo: string, scanned: string, against: string | null): Differences | null {
  const raw = git(repo, ['diff', '--name-status', '-z', '-M', '-l2000', scanned, ...(against ? [against] : []), '--']);
  if (!raw) return null;
  const out: Differences = { stale: new Map(), added: [] };
  const fields = splitNul(raw);
  for (let i = 0; i < fields.length;) {
    const status = fields[i];
    if (status.startsWith('R')) {
      // An exact move keeps the scanned content, so its findings still hold.
      if (status !== 'R100') out.stale.set(fields[i + 1], 'changed');
      i += 3;
    } else if (status.startsWith('C')) {
      out.added.push(fields[i + 2]);
      i += 3;
    } else {
      if (status === 'A') out.added.push(fields[i + 1]);
      else out.stale.set(fields[i + 1], status === 'D' ? 'removed' : 'changed');
      i += 2;
    }
  }
  return out;
}

/** Blob id of every file at a commit. Equal ids mean identical content. */
export function blobIds(repo: string, commit: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of splitNul(git(repo, ['ls-tree', '-r', '-z', '--full-tree', commit]))) {
    const tab = line.indexOf('\t');
    out.set(line.slice(tab + 1), line.slice(0, tab).split(' ')[2]);
  }
  return out;
}

/** Renames git detects between two commits, old path to new path. */
export function renamesBetween(repo: string, before: string, after: string): Map<string, string> {
  const fields = splitNul(git(repo, ['diff', '--name-status', '-z', '-M', '-l5000', '--diff-filter=R', before, after, '--']));
  const out = new Map<string, string>();
  for (let i = 0; i + 2 < fields.length; i += 3) out.set(fields[i + 1], fields[i + 2]);
  return out;
}
