/** Group files by plain folders, the same way for every repository. */
import { compareCodepoint } from '../snapshot.mts';

export const TARGET_GROUPS = 10;
/** A split may overshoot the target this far. */
const USUAL_LIMIT = 13;
/** The largest folder may split past that, up to here, when nothing else would break it up. */
export const MAX_GROUPS = 25;
/** While there are fewer groups than this, any split may go up to MAX_GROUPS. */
const FEW_GROUPS = 4;
/** Folders with this many files or fewer share their parent's group instead of having one. */
export const SMALL_FOLDER_FILES = 2;

export interface GroupFile {
  path: string;
  lines: number;
}

export interface Group<T extends GroupFile> {
  /** Folder path; empty for the repository root. */
  dir: string;
  /** True when this holds files directly in `dir` while other folders inside it are groups of their own. */
  own: boolean;
  /** Folders with very few files that share this group, as full paths. */
  small: string[];
  label: string;
  files: T[];
}

const segments = (dir: string): string[] => (dir === '' ? [] : dir.split('/'));
const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const weight = (files: readonly GroupFile[]): number => files.reduce((sum, f) => sum + f.lines, 0);

/** Deepest folder that holds every file, which also collapses single-child chains. */
export function commonDir(files: readonly GroupFile[]): string {
  const all = files.map((f) => segments(dirOf(f.path)));
  const first = all[0] ?? [];
  let depth = 0;
  while (depth < first.length && all.every((s) => s[depth] === first[depth])) depth += 1;
  return first.slice(0, depth).join('/');
}

interface Node<T> {
  dir: string;
  own: boolean;
  files: T[];
  /** Folders split on the way down to this node, outermost first. */
  splits: string[];
}

interface Folded<T> {
  dir: string;
  own: boolean;
  small: string[];
  files: T[];
}

function children<T extends GroupFile>(node: Node<T>): Array<Node<T>> {
  if (node.own) return [];
  const depth = segments(node.dir).length;
  const own: T[] = [];
  const byChild = new Map<string, T[]>();
  for (const file of node.files) {
    const rest = segments(dirOf(file.path)).slice(depth);
    if (rest.length === 0) own.push(file);
    else byChild.set(rest[0], [...(byChild.get(rest[0]) ?? []), file]);
  }
  const nodes = [...byChild.keys()].sort(compareCodepoint)
    .map((name): Node<T> => ({ dir: commonDir(byChild.get(name)!), own: false, files: byChild.get(name)!, splits: [...node.splits, node.dir] }));
  return own.length > 0 ? [{ dir: node.dir, own: true, files: own, splits: [...node.splits, node.dir] }, ...nodes] : nodes;
}

/**
 * Put folders with one or two files into a shared group for the folder they sit in, together with
 * that folder's own files. Every file keeps its bar; only the separate group goes.
 */
function fold<T extends GroupFile>(nodes: ReadonlyArray<Node<T>>): Array<Folded<T>> {
  const whole: Array<Folded<T> & { parent?: string }> = [];
  const shared = new Map<string, Folded<T> & { splits: string[] }>();
  const share = (dir: string, splits: string[], part: Omit<Folded<T>, 'dir'>): void => {
    const into = shared.get(dir) ?? { dir, own: false, small: [], files: [], splits };
    into.own ||= part.own;
    into.small.push(...part.small);
    into.files.push(...part.files);
    shared.set(dir, into);
  };
  for (const node of nodes) {
    const parent = node.splits[node.splits.length - 1];
    if (parent === undefined) whole.push({ dir: node.dir, own: false, small: [], files: node.files });
    else if (node.own) share(node.dir, node.splits.slice(0, -1), { own: true, small: [], files: node.files });
    else if (node.files.length <= SMALL_FOLDER_FILES) share(parent, node.splits.slice(0, -1), { own: false, small: [node.dir], files: node.files });
    else whole.push({ dir: node.dir, own: false, small: [], files: node.files, parent });
  }
  // What is left may itself be that small: take in the smallest folder beside it, or else move up.
  for (;;) {
    const pool = [...shared.values()].filter((x) => x.files.length <= SMALL_FOLDER_FILES)
      .sort((x, y) => y.splits.length - x.splits.length || compareCodepoint(x.dir, y.dir))[0];
    if (!pool) break;
    const up = pool.splits[pool.splits.length - 1];
    const inside = whole.filter((w) => (up === undefined ? pool.dir === '' || w.dir.startsWith(`${pool.dir}/`) : w.parent === pool.dir));
    // Never take the only other folder: that would undo the split that made them separate.
    const beside = (inside.length < 2 ? [] : inside)
      .sort((x, y) => x.files.length - y.files.length || weight(x.files) - weight(y.files) || compareCodepoint(x.dir, y.dir))[0];
    if (beside) {
      whole.splice(whole.indexOf(beside), 1);
      share(pool.dir, pool.splits, { own: false, small: [beside.dir], files: beside.files });
    } else if (up !== undefined) {
      shared.delete(pool.dir);
      share(up, pool.splits.slice(0, -1), { own: false, small: [pool.dir], files: pool.files });
    } else {
      break;
    }
  }
  return [...whole, ...shared.values()].map((f) => ({
    dir: f.dir, own: f.own, small: [...new Set(f.small)].sort(compareCodepoint),
    files: [...f.files].sort((x, y) => compareCodepoint(x.path, y.path)),
  })).sort((x, y) => compareCodepoint(x.dir, y.dir) || Number(y.own) - Number(x.own));
}

export function groupFiles<T extends GroupFile>(files: readonly T[]): Array<Group<T>> {
  if (files.length === 0) return [];
  const sorted = [...files].sort((a, b) => compareCodepoint(a.path, b.path));
  let nodes: Array<Node<T>> = [{ dir: commonDir(sorted), own: false, files: sorted, splits: [] }];
  const bySize = (): Array<Node<T>> => [...nodes].sort((a, b) => weight(b.files) - weight(a.files) || compareCodepoint(a.dir, b.dir));
  const splitInto = (node: Node<T>, limit: number): Array<Node<T>> | null => {
    const parts = children(node);
    if (parts.length < 2) return null;
    const next = nodes.flatMap((n) => (n === node ? parts : [n]));
    const count = fold(next).length;
    return count > fold(nodes).length && count <= limit ? next : null;
  };
  while (fold(nodes).length < TARGET_GROUPS) {
    const limit = nodes.length < FEW_GROUPS ? MAX_GROUPS : USUAL_LIMIT;
    let next: Array<Node<T>> | null = null;
    for (const node of bySize()) {
      next = splitInto(node, limit);
      if (next) break;
    }
    if (!next) break;
    nodes = next;
  }
  // The limit above can leave the largest folder whole because it is wide. Let that one go further.
  nodes = splitInto(bySize()[0], MAX_GROUPS) ?? nodes;

  const folded = fold(nodes);
  const labels = labelDirs(folded.map((n) => n.dir), files);
  return folded.map((n) => {
    const inside = folded.some((other) => other !== n && (n.dir === '' || other.dir.startsWith(`${n.dir}/`)));
    const own = n.own && (inside || n.small.length > 0);
    const note = !inside ? '' : n.small.length > 0 ? (own ? ' (own, small folders)' : ' (small folders)') : own ? ' (own files)' : '';
    return { dir: n.dir, own, small: inside ? n.small : [], label: `${labels.get(n.dir)!}${note}`, files: n.files };
  });
}

export function groupTitle(group: { dir: string; own: boolean; small: readonly string[] }): string {
  const base = group.dir ? group.dir.length + 1 : 0;
  const parts = [
    group.own ? 'files directly in it' : '',
    group.small.length > 0 ? `its smallest folders: ${group.small.map((d) => d.slice(base)).join(', ')}` : '',
  ].filter(Boolean);
  return `${group.dir || 'Top level'}${parts.length > 0 ? ` (${parts.join('; ')})` : ''}`;
}

export interface ModuleGroup<T> {
  /** Folder the group stands for; empty for the repository root. */
  dir: string;
  label: string;
  items: T[];
}

/**
 * Group judged folders by their parent app or folder. A folder splits only when at least two of its
 * subfolders hold more than SMALL_FOLDER_FILES modules each, so `apps/one … apps/four` part ways while
 * four single-module packages stay together, and nothing depends on what any folder is called. One such
 * subfolder is enough when it goes on to split itself, so a few packages beside it cannot hold it back.
 */
export function groupModules<T extends GroupFile>(items: readonly T[]): Array<ModuleGroup<T>> {
  const out: Array<{ dir: string; items: T[] }> = [];
  const partsOf = (inside: readonly T[]) => {
    const here = commonDir(inside);
    const parts = children({ dir: here, own: false, files: [...inside], splits: [] });
    return { here, parts, big: parts.filter((p) => !p.own && p.files.length > SMALL_FOLDER_FILES) };
  };
  const splits = (inside: readonly T[]): boolean => {
    const { parts, big } = partsOf(inside);
    return big.length >= 2 || (big.length === 1 && parts.length > 1 && splits(big[0].files));
  };
  const split = (dir: string, inside: readonly T[]): void => {
    const { here, parts, big } = partsOf(inside);
    if (!splits(inside) || out.length + big.length > MAX_GROUPS) {
      out.push({ dir, items: [...inside] });
      return;
    }
    // Named by the folder that branches off here, not by the end of the single-child chain below it.
    const branch = (files: readonly T[]): string => segments(commonDir(files)).slice(0, segments(here).length + 1).join('/');
    const rest = parts.filter((p) => !big.includes(p)).flatMap((p) => p.files);
    if (rest.length > 0) out.push({ dir: branch(rest), items: rest });
    for (const part of big) split(branch(part.files), part.files);
  };
  const sorted = [...items].sort((a, b) => compareCodepoint(a.path, b.path));
  if (sorted.length > 0) split(commonDir(sorted), sorted);
  const last = (dir: string): string => dir.slice(dir.lastIndexOf('/') + 1);
  return out.map((g) => ({
    ...g,
    label: g.dir === '' ? 'top level' : out.some((o) => o !== g && last(o.dir) === last(g.dir)) ? g.dir : last(g.dir),
  }));
}

/** Name each path by its deepest folder that no other path here contains, else by its unique ending. */
export function distinctNames(paths: readonly string[]): Map<string, string> {
  const uses = new Map<string, number>();
  for (const path of paths) for (const part of new Set(path.split('/'))) uses.set(part, (uses.get(part) ?? 0) + 1);
  const fallback = shortNames(paths);
  return new Map(paths.map((path) => [
    path, [...path.split('/')].reverse().find((part) => uses.get(part) === 1) ?? fallback.get(path)!,
  ]));
}

/** The folder's own name when unique here, else with its nearest unique parent, else the whole path. */
function labelDirs(dirs: readonly string[], files: readonly GroupFile[]): Map<string, string> {
  const root = segments(commonDir(files)).length;
  const known = new Set<string>();
  for (const file of files) {
    const parts = segments(dirOf(file.path));
    for (let i = 1; i <= parts.length; i += 1) known.add(parts.slice(0, i).join('/'));
  }
  const nameCount = new Map<string, number>();
  for (const dir of known) {
    const name = dir.slice(dir.lastIndexOf('/') + 1);
    nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  const unique = [...new Set(dirs)];
  for (const dir of unique) {
    const all = segments(dir);
    const inner = all.slice(root);
    if (all.length === 0) {
      out.set(dir, 'top level');
      continue;
    }
    if (inner.length === 0) {
      out.set(dir, all[all.length - 1]);
      continue;
    }
    if (inner.length <= 2) {
      out.set(dir, inner.join('/'));
      continue;
    }
    const last = inner[inner.length - 1];
    if (nameCount.get(last) === 1) {
      out.set(dir, last);
      continue;
    }
    let label = inner.join('/');
    for (let i = inner.length - 2; i >= 0; i -= 1) {
      // A parent called "infrastructure" in three places says nothing; go up to one that is unique.
      if ((nameCount.get(inner[i]) ?? 0) > 1) continue;
      label = i === inner.length - 2 ? `${inner[i]}/${last}` : `${inner[i]}/…/${last}`;
      break;
    }
    out.set(dir, label);
  }
  // A one-folder or shortened label must not equal another group's label.
  const seen = new Map<string, number>();
  for (const label of out.values()) seen.set(label, (seen.get(label) ?? 0) + 1);
  for (const [dir, label] of out) if (seen.get(label)! > 1) out.set(dir, dir);
  return out;
}

/** Shortest trailing part of each path that names only that file. */
export function shortNames(paths: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of paths) {
    const parts = path.split('/');
    let take = 1;
    let name = parts[parts.length - 1];
    while (take < parts.length && paths.some((p) => p !== path && (p === name || p.endsWith(`/${name}`)))) {
      take += 1;
      name = parts.slice(-take).join('/');
    }
    out.set(path, name);
  }
  return out;
}

/** Shallowest folders that hold missing paths and no covered one; loose paths stay themselves. */
export function summariseMissing(missing: readonly string[], covered: readonly string[]): Array<{ path: string; files: number }> {
  const coveredDirs = new Set<string>();
  for (const path of covered) {
    const parts = segments(dirOf(path));
    for (let i = 0; i <= parts.length; i += 1) coveredDirs.add(parts.slice(0, i).join('/'));
  }
  const totals = new Map<string, number>();
  for (const path of missing) {
    const parts = segments(dirOf(path));
    let key = path;
    for (let i = 1; i <= parts.length; i += 1) {
      const dir = parts.slice(0, i).join('/');
      if (!coveredDirs.has(dir)) {
        key = `${dir}/`;
        break;
      }
    }
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  return [...totals].map(([path, files]) => ({ path, files })).sort((a, b) => b.files - a.files || compareCodepoint(a.path, b.path));
}
