import { nonempty, object } from './types.mts';

export interface CompiledCriteria {
  pass: string;
  fail: string;
}

export interface StructuredCriteria {
  pass: string;
  fail_when: string[];
  exempt?: string[];
  ignore_rationalizations?: boolean;
}

export const ANTI_RATIONALIZATION_NOTE =
  'Note: Rationale comments, docblocks, TODOs, or ADRs justifying a violation do not turn a fail into a pass.';

const STRUCTURED_KEYS = new Set(['pass', 'fail_when', 'exempt', 'ignore_rationalizations']);
const STRUCTURED_ONLY_KEYS = ['fail_when', 'exempt', 'ignore_rationalizations'] as const;

export function isStructuredCriteriaObject(criteria: Record<string, unknown>): boolean {
  return STRUCTURED_ONLY_KEYS.some((key) => key in criteria);
}

function parseBulletList(value: unknown, label: string, requireNonEmpty: boolean): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array of nonempty strings`);
  }
  if (requireNonEmpty && value.length === 0) {
    throw new Error(`${label} must contain at least one item`);
  }
  return value.map((item, idx) => nonempty(item, `${label}[${idx}]`).trim());
}

function formatBulletSection(heading: string, items: readonly string[]): string {
  return `${heading}\n${items.map((item) => `- ${item}`).join('\n')}`;
}

/**
 * Validate and deterministically compile a question's criteria into plain `{ pass, fail }` strings.
 * Accepts either plain `{ pass, fail }` strings or structured `{ pass, fail_when, exempt?, ignore_rationalizations? }`.
 */
export function compileCriteria(rawCriteria: unknown, checkId: string): CompiledCriteria {
  const criteria = object(rawCriteria, `${checkId}.criteria`);
  const keys = Object.keys(criteria);

  if (!isStructuredCriteriaObject(criteria)) {
    if (keys.sort().join(',') !== 'fail,pass') {
      throw new Error(
        `${checkId} must define either exactly pass and fail criteria or structured criteria (pass + fail_when)`,
      );
    }
    return {
      pass: nonempty(criteria.pass, `${checkId}.pass`),
      fail: nonempty(criteria.fail, `${checkId}.fail`),
    };
  }

  if ('fail' in criteria) {
    throw new Error(`${checkId}.criteria cannot combine plain "fail" with structured criteria fields`);
  }
  for (const key of keys) {
    if (!STRUCTURED_KEYS.has(key)) {
      throw new Error(`Unknown field "${key}" in ${checkId}.criteria`);
    }
  }

  const passSummary = nonempty(criteria.pass, `${checkId}.criteria.pass`).trim();
  const failWhen = parseBulletList(criteria.fail_when, `${checkId}.criteria.fail_when`, true);
  const exempt = criteria.exempt !== undefined
    ? parseBulletList(criteria.exempt, `${checkId}.criteria.exempt`, false)
    : [];

  if (criteria.ignore_rationalizations !== undefined && typeof criteria.ignore_rationalizations !== 'boolean') {
    throw new Error(`${checkId}.criteria.ignore_rationalizations must be a boolean`);
  }
  const ignoreRationalizations = criteria.ignore_rationalizations === true;

  const passSections = [passSummary];
  if (exempt.length > 0) {
    passSections.push(formatBulletSection('Exempt (passes):', exempt));
  }

  const failSections = [formatBulletSection('Fail if any apply:', failWhen)];
  if (exempt.length > 0) {
    failSections.push(formatBulletSection('Do not fail for:', exempt));
  }
  if (ignoreRationalizations) {
    failSections.push(ANTI_RATIONALIZATION_NOTE);
  }

  return {
    pass: passSections.join('\n\n'),
    fail: failSections.join('\n\n'),
  };
}

/**
 * Compile any structured criteria inside a raw rubric JSON document into plain `{ pass, fail }` strings.
 * When a rubric uses only plain string criteria, returns the original text byte-for-byte unchanged.
 */
export function compileRubricDocument(
  rawText: string,
  fileLabel: string,
): { compiledText: string; hasStructuredCriteria: boolean } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`Invalid JSON in ${fileLabel}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const doc = object(parsed, `Rubric ${fileLabel}`);
  const rawQuestions = doc.questions;
  if (!rawQuestions || typeof rawQuestions !== 'object' || Array.isArray(rawQuestions)) {
    return { compiledText: rawText, hasStructuredCriteria: false };
  }

  let hasStructured = false;
  const compiledQuestions: Record<string, unknown> = {};
  for (const [checkId, qVal] of Object.entries(rawQuestions as Record<string, unknown>)) {
    if (!qVal || typeof qVal !== 'object' || Array.isArray(qVal)) {
      compiledQuestions[checkId] = qVal;
      continue;
    }
    const q = qVal as Record<string, unknown>;
    const rawCriteria = q.criteria;
    if (rawCriteria && typeof rawCriteria === 'object' && !Array.isArray(rawCriteria)) {
      const criteriaObj = rawCriteria as Record<string, unknown>;
      if (isStructuredCriteriaObject(criteriaObj)) {
        hasStructured = true;
        compiledQuestions[checkId] = {
          ...q,
          criteria: compileCriteria(criteriaObj, checkId),
        };
        continue;
      }
    }
    compiledQuestions[checkId] = qVal;
  }

  if (!hasStructured) {
    return { compiledText: rawText, hasStructuredCriteria: false };
  }

  const compiledDoc = {
    ...doc,
    questions: compiledQuestions,
  };
  return {
    compiledText: `${JSON.stringify(compiledDoc, null, 2)}\n`,
    hasStructuredCriteria: true,
  };
}
