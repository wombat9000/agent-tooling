/** Render the current state as one self-contained HTML page. All facts are computed elsewhere. */
import { DEFAULT_PASS_SCORE } from '../../skills/judge-code/scripts/engine/types.mts';
import { escapeHtml, safeJsonForScript } from '../snapshot.mts';
import { BARS_CSS, BARS_JS, MIN_BAR_PX } from './bars-client.mts';
import type { FailedSummary } from './failed-inputs.mts';
import { MILD_TOTAL, MIN_LINES, type Bar, type Section, type StateModel } from './model.mts';
import { phraseFor } from './phrases.mts';
import type { SectionKind } from './scan-input.mts';

export interface Provenance {
  repoName: string;
  scanCommit: string | null;
  /** False when the scanned commit is unknown or not in this repository. */
  scanCommitPresent: boolean;
  scannedDirty: boolean;
  /** What the scan was compared with, e.g. "the checkout, 1234abcd (main)". */
  comparedWith: string | null;
  comparedCommit: string | null;
  /** False when the compared version does not descend from the scanned one. */
  comparedIsLater: boolean;
  judgeVersion: string | null;
  models: Record<SectionKind, string[]>;
  /** Already formatted, with its origin when it was inferred. */
  scanDate: string;
  excludedChecks: string[];
  unknownChecks: string[];
  failed: FailedSummary;
}

export const MAX_PAGE_BYTES = 512 * 1024;
const MAX_LISTED = 15;

export const short = (commit: string | null): string => (commit ? commit.slice(0, 8) : 'unknown');
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

export function listSome(items: readonly string[]): string {
  const more = items.length - MAX_LISTED;
  return `${items.slice(0, MAX_LISTED).join(', ')}${more > 0 ? `, and ${more.toLocaleString('en-GB')} more` : ''}`;
}

/** Phrases used on a page, so each is written once. */
export function ruleIndex(): { of: (check: string) => number; rules: string[][] } {
  const rules: string[][] = [];
  const index = new Map<string, number>();
  return {
    rules,
    of(check) {
      if (!index.has(check)) {
        index.set(check, rules.length);
        rules.push([phraseFor(check), check]);
      }
      return index.get(check)!;
    },
  };
}

export const fileWidth = (lines: number, least = MIN_BAR_PX): number => Math.round(Math.max(least, Math.min(60, 4.5 + lines / 45)) * 10) / 10;
const folderWidth = (lines: number): number => Math.round(Math.min(64, 17 + Math.sqrt(lines) / 2.5));
/** Layout bars say nothing about size, so they all have this width. */
const LAYOUT_WIDTH = 34;

interface Look {
  title: string;
  intro: string[];
  missing: string;
  height: number;
  named: boolean;
  fold: number;
  width: (bar: Bar) => number;
}

const LOOKS: Record<SectionKind, Look> = {
  file: {
    title: 'Files',
    intro: [`One bar per file of ${MIN_LINES}+ lines with a criterion below its bar. Shorter files are left out.`],
    missing: 'No file scan was given.',
    height: 200, named: false, fold: 0, width: (b) => fileWidth(b.lines),
  },
  code: {
    title: 'Design',
    intro: ['One bar per module the scan judged: criteria that need the whole module.'],
    missing: 'No module scan was given.',
    height: 220, named: true, fold: MILD_TOTAL, width: (b) => folderWidth(b.lines),
  },
  structure: {
    title: 'Layout',
    intro: ['One bar per app or package the scan judged: criteria about the folder structure. Width means nothing here.'],
    missing: 'No structure scan was given.',
    height: 120, named: true, fold: 0, width: () => LAYOUT_WIDTH,
  },
};

const STALE_NOTE: Record<Bar['staleness'], string> = {
  current: '', unknown: '', changed: 'Changed since the scan, so check that this still holds.', removed: 'Gone or moved since the scan.',
};

function packSection(section: Section, rule: (check: string) => number, unplaced: number) {
  const look = LOOKS[section.kind];
  if (!section.given) return { t: look.title, p: [look.missing], g: [], h: look.height, n: 0, f: 0, x: [] };
  const facts = (b: Bar): string => (section.kind === 'file'
    ? plural(b.lines, 'line')
    : `${plural(b.files, 'file')} of ${MIN_LINES}+ lines, ${plural(b.lines, 'line')} in them`);
  const groups = section.groups.map((g) => [g.label, g.title, g.bars.map((b) => [
    b.label, b.path || '(whole repository)', facts(b), look.width(b),
    b.blocks.map((c) => [rule(c.check), c.score, c.bar]),
    b.unknown,
    [
      STALE_NOTE[b.staleness],
      b.unmeasured.length > 0 ? `Failed without a score, so not drawn: ${b.unmeasured.map(phraseFor).join('; ')}.` : '',
    ].filter(Boolean),
    '',
  ])]);
  const foot: string[] = [];
  if (groups.length === 0) foot.push('Nothing below a bar.');
  if (section.kind === 'file' && groups.length > 0) foot.push('Files with nothing below a bar are not drawn.');
  if (section.passing.length > 0) foot.push(`Nothing below the bar: ${section.passing.join(', ')}.`);
  if (section.notScored.length > 0) {
    // Every folder is named; only a long tail of single files is cut short.
    const folders = section.notScored.filter((n) => n.endsWith(')'));
    const files = section.notScored.filter((n) => !n.endsWith(')'));
    foot.push(section.kind === 'file'
      ? `Also not scanned, and not drawn because they sit beside code that was: ${listSome(section.notScored)}.`
      : `${unplaced > 0 ? 'Not scored, and some of these may be runs that failed without naming a folder' : 'Not tried in this scan'}, so unknown and not drawn: ${[...folders, ...(files.length > 0 ? [listSome(files)] : [])].join(', ')}.`);
  }
  if (section.skipped > 0) foot.push(`${plural(section.skipped, 'file')} skipped or not applicable, so unknown.`);
  if (section.tests > 0) foot.push(`${plural(section.tests, 'scanned test folder')} left out.`);
  if (section.gone.length > 0) foot.push(`Scanned but not in this code, so left out: ${listSome(section.gone)}.`);
  return { t: look.title, p: look.intro, g: groups, h: look.height, n: look.named ? 1 : 0, f: look.fold, x: foot };
}

/** What the page draws, and nothing else: files that pass leave no trace in it. */
export function packState(model: StateModel, unplaced = 0) {
  const rules = ruleIndex();
  return { S: model.sections.map((s) => packSection(s, rules.of, unplaced)), R: rules.rules, top: DEFAULT_PASS_SCORE, tags: {} };
}

function provenanceLine(p: Provenance): string {
  const names: Array<[SectionKind, string]> = [['file', 'files'], ['code', 'design'], ['structure', 'layout']];
  const models = names.filter(([kind]) => p.models[kind].length > 0).map(([kind, name]) => `${name} by ${p.models[kind].join(' and ')}`);
  return `Scanned commit ${short(p.scanCommit)} · judge-code ${p.judgeVersion ?? 'version not recorded'} · ${models.join(', ') || 'model not recorded'} · ${p.scanDate}.`;
}

function footLines(model: StateModel, p: Provenance): string[] {
  const lines: string[] = [];
  const given = model.sections.filter((s) => s.given);
  const stubs = given.flatMap((s) => s.groups.flatMap((g) => g.bars)).some((b) => b.unknown !== '');
  if (stubs) lines.push('Hatched stubs have no result. In Design and Layout they are folders the scan tried and did not score; in Files they are places it left out. They are unknown, not clean.');
  const { byManifest, byName, unplaced } = p.failed;
  const how = [byManifest > 0 ? `${byManifest} by the manifest beside them` : '', byName > 0 ? `${byName} by their file names` : ''].filter(Boolean);
  if (how.length > 0) lines.push(`${plural(byManifest + byName, 'input')} held no result and did not say for which folder, so the hatched folders were identified from outside: ${how.join(', ')}.`);
  if (unplaced > 0) lines.push(`${plural(unplaced, 'input')} held no result, and nothing says for certain which folder was meant; those folders are named as not scored.`);
  if (p.scannedDirty) lines.push('The scanned checkout had uncommitted changes, so the scan may not match its commit.');
  if (!p.scanCommitPresent) {
    lines.push('The scanned commit is not recorded or not in this repository. Sizes come from the files on disk, and any bar may be out of date.');
  } else if (p.comparedWith) {
    const stale = given.flatMap((s) => s.groups.flatMap((g) => g.bars)).some((b) => b.staleness === 'changed' || b.staleness === 'removed');
    lines.push(p.comparedCommit === p.scanCommit
      ? `Compared with ${p.comparedWith}, which is the scanned commit.`
      : `The scanned commit differs from ${p.comparedWith}. ${stale ? 'Bars drawn are as scanned; a bar whose code differs there says so when opened.' : 'No code drawn here differs there.'}${p.comparedIsLater ? '' : ' That version does not follow from the scanned one, so "changed" means "different".'}`);
  }
  if (model.addedSinceScan > 0) lines.push(`${plural(model.addedSinceScan, 'source file was', 'source files were')} added since the scan and ${model.addedSinceScan === 1 ? 'is' : 'are'} unknown.`);
  if (model.generatedExcluded > 0) lines.push(`${plural(model.generatedExcluded, 'file is', 'files are')} left out because .gitattributes marks them generated or vendored.`);
  if (p.excludedChecks.length > 0) lines.push(`Criteria the scan left out on purpose: ${p.excludedChecks.map(phraseFor).join('; ')}.`);
  if (p.unknownChecks.length > 0) lines.push(`Criteria not in the rubrics here, so their scope is unknown and they are left out of Design: ${p.unknownChecks.join(', ')}.`);
  lines.push('The sections are separate scans with separate scales: the same length means different things in each. Tests are not shown. judge-code reads Kotlin and TypeScript.');
  return lines;
}

const CSS = `body{--lo:light-dark(#ffdb3a,#f7d736);--mid:light-dark(#f98425,#f78a1f);--hi:light-dark(#c01414,#ee2b2b)}.ramp{width:130px;height:12px;border-radius:3px;background:linear-gradient(in oklab to right,var(--lo),var(--mid),var(--hi))}.leg i.u{width:22px;border:1px dashed var(--q);background:repeating-linear-gradient(45deg,color-mix(in srgb,var(--q) 30%,transparent) 0 2px,transparent 2px 5px)}`;

/** Blocks are [rule, score, bar], worst score first. Colour follows the score alone. */
const SCRIPT = `const D=JSON.parse(document.getElementById('data').textContent);
const ramp=s=>{const p=Math.max(0,Math.min(100,(1-s/D.top)*100));return p<50?'color-mix(in oklab,var(--mid) '+(p*2).toFixed(0)+'%,var(--lo))':'color-mix(in oklab,var(--hi) '+((p-50)*2).toFixed(0)+'%,var(--mid))'};
const total=b=>b[4].reduce((a,c)=>a+c[2]-c[1],0),parts=b=>b[4].map(c=>({c:c[0],v:c[2]-c[1],k:'',y:ramp(c[1])}));
const rows=b=>b[4].map(c=>({c:c[0],v:c[2]-c[1],k:'',y:ramp(c[1]),h:c[1]+' <span class="q">bar '+c[2]+'</span>'}));`;

/** Assemble a page from its pieces, and refuse one too large to open anywhere. */
export function assemblePage(page: { title: string; css: string; top: string; foot: readonly string[]; data: unknown; script: string }): string {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(page.title)}</title><style>
${BARS_CSS}
${page.css}
</style></head><body>
${page.top}
<div id="r"></div>
<footer>${page.foot.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</footer>
<script type="application/json" id="data">${safeJsonForScript(page.data)}</script>
<script>${page.script}
${BARS_JS}</script>
</body></html>
`;
  const bytes = Buffer.byteLength(html);
  if (bytes >= MAX_PAGE_BYTES) throw new Error(`Page is ${bytes} bytes; the limit is ${MAX_PAGE_BYTES}`);
  return html;
}

export function renderHealthMap(model: StateModel, provenance: Provenance): string {
  return assemblePage({
    title: `${provenance.repoName} code quality`,
    css: CSS,
    top: `<h1>${escapeHtml(provenance.repoName)}: code quality</h1>
<p class="q">${escapeHtml(provenanceLine(provenance))} Each bar hangs from the pass bar. Only criteria below their own bar are drawn.</p>
<div class="leg"><span>score ${DEFAULT_PASS_SCORE} or more<b class="ramp"></b>score 0</span><span>longer: further below the bar</span><span>wider: more code</span><span><i class="u"></i>not scored</span></div>`,
    foot: footLines(model, provenance),
    data: packState(model, provenance.failed.unplaced),
    script: SCRIPT,
  });
}
