/** Render the before/after page: one bar per file, coloured by what changed. */
import { escapeHtml } from '../snapshot.mts';
import { partsInOrder, type CompareModel, type ComparedCriterion, type ComparedFile, type Outcome, type Part, type Presence, type SideFile } from './compare.mts';
import { MIN_LINES } from './model.mts';
import { assemblePage, fileWidth, listSome, plural, ruleIndex, short } from './render.mts';

export interface CompareProvenance {
  repoName: string;
  beforeCommit: string;
  afterCommit: string;
  afterFollowsBefore: boolean;
  judgeVersion: string | null;
  models: string[];
  scanDate: string;
}

/** Wide enough for the mark under a bar. */
const LEAST_WIDTH = 8;

/** A mark under the bar, so a file on one side only is told apart without colour. */
const TAG: Record<Presence, string> = { both: '', deleted: '−', new: '+', 'unknown-before': '?', 'unknown-after': '?' };

const PART_CLASS: Record<Part, string> = { still: 'st', improved: 'im', regressed: 'wo', unknown: 'uk' };

const OUTCOME_TEXT: Record<Outcome, string> = {
  still: 'still there (fainter)', 'within-noise': 'unchanged: within judge noise', 'same-content': 'unchanged: same content, first score kept',
  improved: 'improved', regressed: 'regressed', deleted: 'file deleted or not matched', new: 'file new or not matched',
  'unknown-before': 'unknown before', 'unknown-after': 'unknown after',
};

function criterionClass(file: ComparedFile, c: ComparedCriterion): string {
  const main: Part = c.outcome === 'improved' || c.outcome === 'deleted' ? 'improved'
    : c.outcome === 'regressed' || c.outcome === 'new' ? 'regressed'
      : c.outcome.startsWith('unknown') ? 'unknown' : 'still';
  return partClass(file, main);
}

const partClass = (file: ComparedFile, part: Part): string => (part === 'improved' && file.presence === 'deleted' ? 'de' : PART_CLASS[part]);

function fileNotes(file: ComparedFile): string[] {
  const why = (side: SideFile | null, word: string): string => (side && side.scores === null ? `Unknown ${word}: ${side.why}.` : '');
  return [
    file.renamed ? `Was ${file.before!.path}.` : '',
    file.presence === 'deleted' ? 'No file after matches it: deleted, or split or rewritten beyond what git matches. Its code may live on elsewhere.' : '',
    file.presence === 'new' ? 'No file before matches it: new, or made from code git could not match.' : '',
    file.sameContent ? 'Same content on both sides, so the first scores are kept.' : '',
    why(file.before, 'before'),
    file.sameContent && file.before?.scores ? '' : why(file.after, 'after'),
  ].filter(Boolean);
}

/** What the page draws, and nothing else: files that pass on both sides leave no trace in it. */
export function packComparison(model: CompareModel) {
  const rules = ruleIndex();
  const bar = (file: ComparedFile) => {
    const parts = partsInOrder(file);
    const order = new Map(parts.map((p, i) => [p.check, i] as const).reverse());
    const lines = [file.before?.lines, file.after?.lines].filter((n): n is number => n !== undefined && n !== 0);
    const facts = lines.length > 1 && lines[0] !== lines[1] ? `${lines[0].toLocaleString('en-GB')} → ${plural(lines[1], 'line')}` : plural(file.lines, 'line');
    const unscored = file.criteria.length === 0 && file.presence.startsWith('unknown') ? `not scored ${file.presence.slice('unknown-'.length)}` : '';
    const unmatched = file.before && file.after ? facts : `${facts} ${file.before ? 'before, no file after' : 'after, no file before'}`;
    return [
      file.name, file.path, unmatched, fileWidth(file.lines, LEAST_WIDTH),
      parts.map((p) => [rules.of(p.check), p.points, partClass(file, p.part)]),
      unscored, fileNotes(file), TAG[file.presence],
      [...file.criteria].sort((a, b) => order.get(a.check)! - order.get(b.check)!).map((c) => [
        rules.of(c.check), criterionClass(file, c), c.before?.score ?? null, c.after?.score ?? null,
        (c.after ?? c.before)!.bar, OUTCOME_TEXT[c.outcome],
        Math.round(Object.values(c.parts).reduce((sum, n) => sum + n, 0) * 10) / 10,
        c.before && c.after && c.before.bar !== c.after.bar ? c.before.bar : 0,
      ]),
    ];
  };
  return {
    S: [{
      t: 'Files',
      p: [`One bar per file of ${MIN_LINES}+ lines on either side, one block per criterion below its bar on either side. Ordered by how far below it was before.`],
      g: model.groups.map((g) => [g.label, g.title, g.files.map(bar)]),
      h: 240, n: 0, f: 0,
      x: [model.groups.length > 0 ? 'A criterion that passes on both sides draws nothing, and a file with nothing else is not drawn.' : 'Nothing is below a bar on either side.'],
    }],
    R: rules.rules,
    tags: { '−': 'deleted or not matched', '+': 'new or not matched', '?': 'unknown on one side' },
  };
}

/** Still there stays fainter than improved in both themes, so the two differ without hue. */
const CSS = `body{--now:light-dark(#c4c4c4,#525252);--up:light-dark(#22a355,#34d07a);--wo:light-dark(#dc2626,#ff6b6b)}i.st{background-color:var(--now)}i.im{background-color:var(--up)}i.wo{background-image:repeating-linear-gradient(180deg,var(--wo) 0 2px,transparent 2px 4px)}i.de{box-shadow:inset 0 0 0 1.5px var(--up)}i.uk{box-shadow:inset 0 0 0 1px var(--q);background-image:radial-gradient(var(--q) .8px,transparent 1.1px);background-size:4px 4px}.leg em{font:600 12px/1 ui-monospace,monospace}.leg i.de{width:9px}`;

/** Blocks are [rule, points, class]; criteria are [rule, class, before, after, bar, outcome, points, earlier bar]. */
const SCRIPT = `const D=JSON.parse(document.getElementById('data').textContent);
const total=b=>b[4].reduce((a,c)=>a+c[1],0),parts=b=>b[4].map(c=>({c:c[0],v:c[1],k:c[2]})),num=(x,none)=>x===null?none:x;
const rows=b=>b[8].map(c=>({c:c[0],v:c[6],k:c[1],h:num(c[2],b[7]=='+'?'no file':'unknown')+' → '+num(c[3],b[7]=='−'?'no file':'unknown')+' <span class="q">bar '+(c[7]?c[7]+' → ':'')+c[4]+'<br>'+c[5]+'</span>'}));`;

/** How far the judge moves on its own, measured here or not. */
export function noiseSentences(model: CompareModel): string[] {
  const { noise } = model;
  const drawn = `Moves of ${noise.points} points or less are drawn as unchanged.`;
  if (!noise.measured) {
    return [drawn, `That size is the standing constant, not measured here: unchanged files gave ${plural(noise.samples, 'score')} below a bar, too few to measure. Some differences will be the judge, not the code.`];
  }
  return [
    drawn,
    `Measured in these two scans: of ${plural(noise.samples, 'score')} below a bar in files whose content did not change, nine in ten moved that little. The largest moved ${noise.largest} points, and ${noise.crossed} crossed ${noise.crossed === 1 ? 'its' : 'their'} bar, so some differences in changed files are the judge, not the code.`,
  ];
}

export function renderComparison(model: CompareModel, provenance: CompareProvenance): string {
  const p = provenance;
  const comparable = model.mismatches.length > 0
    ? `The two scans were not run the same way, so differences may not come from the code. ${model.mismatches.join('. ')}.`
    : 'Both scans used the same model, rubric, pass bars and criteria. Whether they used the same conventions text is not recorded in the output.';
  const never = model.neverScanned.map((n) => (n.path.endsWith('/') ? `${n.path} (${plural(n.files, 'file')})` : n.path));
  const [drawn, measured] = noiseSentences(model);
  const legend = [
    '<i class="st"></i>still there (fainter)', '<i class="im"></i>improved', '<i class="wo"></i>regressed or new (striped)',
    '<i class="de"></i><em>−</em>deleted or not matched by git', '<em>+</em>new or not matched by git', `<i class="uk"></i><em>?</em>not scored, or under ${MIN_LINES} lines, on one side: unknown`,
    'longer: further below the bar', 'wider: more lines',
  ];
  const foot = [
    'In a bar, what is still there comes first, then what improved, then what regressed, each with the lowest score nearest the line. A criterion that moved part of the way has a piece in two of them; following it lights both.',
    `Files are matched by path, then by git rename detection (${plural(model.renamed, 'drawn file')} matched as renamed). A file split or merged without git seeing a rename appears as deleted and new.`,
    `A side under ${MIN_LINES} lines is unknown, because a file cut to a line or two says little. `
    + 'A shortfall that is gone in one file may have moved to another: this compares files, not code. Files with the same content keep their first scores.',
    comparable,
    never.length > 0 ? `In neither scan, so unknown and not drawn: ${listSome(never)}.` : `Every source file of ${MIN_LINES}+ lines judge-code can read was in at least one scan.`,
    ...(model.generatedExcluded > 0 ? [`${plural(model.generatedExcluded, 'file')} left out because .gitattributes marks them generated or vendored.`] : []),
    'Files only: module and structure scans are not compared. Tests are not shown. judge-code reads Kotlin and TypeScript.',
  ];
  return assemblePage({
    title: `${p.repoName} before and after`,
    css: CSS,
    top: `<h1>${escapeHtml(p.repoName)}: before and after</h1>
<p class="q">${escapeHtml(`Before ${short(p.beforeCommit)}, after ${short(p.afterCommit)}${p.afterFollowsBefore ? '' : ', which does not descend from it'} · judge-code ${p.judgeVersion ?? 'version not recorded'} · ${p.models.join(', ') || 'model not recorded'} · ${p.scanDate}. Each bar hangs from the pass bar.`)}</p>
${model.mismatches.length > 0 ? `<p><b>${escapeHtml(comparable)}</b></p>` : ''}
<div class="leg">${legend.map((l) => `<span>${l}</span>`).join('')}</div>
<p class="q" style="margin-bottom:12px"><b>Judge variation.</b> ${escapeHtml(`${drawn} ${measured}`)}</p>`,
    foot,
    data: packComparison(model),
    script: SCRIPT,
  });
}
