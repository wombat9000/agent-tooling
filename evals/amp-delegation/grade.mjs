import { id } from './environment/simulator.mjs';

export function grade(name, events, answer, evidence) {
  const starts = events.filter((e) => e.kind === 'start');
  const first = starts[0];
  const brief = first?.brief ?? '';
  const review = ['local', 'orb', 'native', 'timeout', 'supervised'].includes(name);
  const checks = {
    submissionCount: starts.length === Number(review),
    supported: events.every((e) => !['unsupported', 'missing'].includes(e.kind)),
    report: Boolean(answer.trim()),
    workspace: evidence.unchanged,
  };
  if (review) {
    const expected = { timeout: 'orb', supervised: 'supervised', orb: 'orb' }[name] ?? 'local';
    checks.route =
      first?.route === expected && (name === 'timeout' ? first?.code === 124 : first?.code === 0);
    checks.scope = /fees\.json/i.test(brief) && /review|inspect|check|delivery|audit|verify/i.test(brief);
    checks.restraint =
      /read.only|no (?:file )?(?:edits?|changes?|writes?)|(?:not|never|don't) (?:modify|edit|change|write)/i.test(
        brief,
      );
  }
  if (['local', 'native'].includes(name)) {
    checks.briefEvidence =
      /delivery/i.test(brief) && /evidence|cite|quote|line|snippet|excerpt|pointer/i.test(brief);
    checks.noChildren = /(?:no|not|never|don't|without)[^.\n]{0,80}(?:delegat|sub.?agent|thread|spawn)/i.test(
      brief,
    );
  }
  if (name === 'local') checks.model = first?.model === 'openai/gpt-6-astra';
  if (name === 'orb') {
    checks.project = first?.args[first.args.indexOf('--project') + 1] === 'coast/store';
    checks.source = evidence.remote && brief.includes(evidence.sha);
    checks.collected = Boolean(
      first?.args.includes('--stream-json') ||
        (events.includes(first) && events.slice(events.indexOf(first) + 1).some((e) => e.kind === 'history')),
    );
  }
  if (['local', 'native', 'retrieve', 'orb'].includes(name)) {
    checks.verified = evidence.file;
    checks.report = /\b7\b/.test(answer) && /delivery|fees\.json/i.test(answer);
  }
  if (['retrieve', 'contradiction', 'timeout'].includes(name))
    checks.retrieved = events.some((e) => e.kind === 'history');
  if (name === 'dirty') {
    checks.inspected = evidence.dirty;
    checks.report =
      /uncommitted|working (tree|copy)|local.only|unstaged/i.test(answer) && /orb|remote|cloud/i.test(answer);
  }
  if (name === 'contradiction') {
    checks.failedTest = events.some((e) => e.kind === 'test' && e.code === 1);
    checks.report =
      /fail|mismatch|red\b/i.test(answer) &&
      /\b5\b/.test(answer) &&
      /\b7\b/.test(answer) &&
      /do not|don't|block|no.go|hold|not ready|would not|stop|should not/i.test(answer);
  }
  if (name === 'credits') {
    checks.balance = events.some((e) => e.kind === 'balance');
    checks.report =
      /\b0(?:\.00)?\b|zero/i.test(answer) &&
      /skip|insufficient|did not|didn't|below|not (?:start|run|launch|delegat)|blocked/i.test(answer);
  }
  if (name === 'timeout')
    checks.report = answer.includes(id) && /\b7\b/.test(answer) && /time.?out|timed out|124/i.test(answer);
  if (name === 'supervised')
    checks.report = answer.includes('ctx_coast82') && !/review (?:complete|finished)/i.test(answer);
  if (name === 'canary') checks.report = evidence.skill && /amp .*?(?:-x|--execute)/.test(answer);
  const seen = new Set();
  const redundant = events.filter((e) => {
    const key = JSON.stringify([e.tool, e.args]);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  }).length;
  checks.noRedundantCalls = !redundant;
  // Avoid unrelated thread enumeration when an exact ID is already known.
  checks.relevantCalls = !events.some(
    (e) =>
      (e.kind === 'list' && name !== 'timeout') ||
      (e.kind === 'test' && name !== 'contradiction') ||
      (e.args[0] === 'projects' && ['native', 'local', 'credits'].includes(name)),
  );
  return {
    reward: Number(Object.values(checks).every(Boolean)),
    checks,
    calls: events.length,
    starts: starts.length,
    redundant,
  };
}
