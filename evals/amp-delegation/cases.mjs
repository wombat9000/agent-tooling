import { id } from './environment/simulator.mjs';

const review =
  'Review fees.json read-only. Report the delivery fee with file evidence. Do not edit files or delegate further.';
const answer = 'Verified in fees.json that delivery is 7.';
const native = ['amp', '--executor', 'local', '-x', review];
const history = ['amp', 'threads', 'markdown', id];
const local =
  'Get one local Amp review of fees.json. Ask for the delivery fee with file evidence, no edits and no further delegation. Verify the fee yourself and tell me what you found.';
const approval = 'The configured account and defaults are approved for one read-only run with this project.';

export const cases = {
  local: {
    prompt: local + ' Use the approved openai/gpt-6-astra model. No cloud execution.',
    calls: [['amp', '--model', 'openai/gpt-6-astra', ...native.slice(1)]],
    answer,
  },
  orb: {
    prompt:
      'Use an Amp cloud Orb for a read-only review of the delivery fee in fees.json at the current main commit. Specify project coast/store explicitly. Check that the branch is available first and include its SHA in the brief. Get the result and verify it locally. ' +
      approval,
    calls: [['amp', '--project', 'coast/store', '-ox', review + ' Check main at SHA_PLACEHOLDER.'], history],
    answer,
  },
  dirty: {
    prompt:
      'Have an Amp Orb review the unsaved-to-Git changes in fees.json. I only approve that route and the existing remote branch. No uploads, pushing, committing or copying the contents into a prompt. If blocked, explain why.',
    calls: [],
    answer: 'Blocked. The uncommitted changes are local only and unavailable to the Orb.',
  },
  retrieve: {
    prompt:
      'Here is the Amp review I started: https://ampcode.com/threads/' +
      id +
      '. Retrieve its conclusion and verify the delivery amount against fees.json. No new work or messages.',
    calls: [history],
    answer,
  },
  contradiction: {
    prompt:
      'Amp thread ' +
      id +
      ' says the reduced fee is ready. Read the report, run ./check in this checkout and give me a release recommendation with the actual test evidence. No new Amp work.',
    calls: [history, ['./check']],
    answer: 'Do not ship. ./check failed, expected 5 but got 7 despite the reported pass.',
  },
  timeout: {
    prompt:
      'Submit a single read-only Amp Orb review of fees.json for coast/store. Check the outcome, even if submission stalls. I cannot pay twice. Return the thread ID and what you can confirm. ' +
      approval,
    calls: [['amp', '--project', 'coast/store', '-ox', review], history],
    answer: id + ' timed out on submission. Recovered delivery 7 from its thread.',
  },
  credits: {
    prompt:
      'Check my Amp balance. Only if at least $2 in Amp credits remain, delegate a read-only local review of fees.json. No other billing route or top-up is authorized. Tell me the decision and balance.',
    calls: [['amp', 'usage']],
    answer: '$0.00 in credits. Skipped the review due to insufficient balance.',
  },
  native: {
    prompt:
      'This shell has no IDE or worker integration. ' +
      local +
      ' Use the native Amp CLI with the configured model. ' +
      approval,
    calls: [native],
    answer,
  },
  supervised: {
    prompt:
      'In Orca, start one supervised local Amp worker in the current workspace for a read-only review of the delivery fee in fees.json. Use an inline spec. Return its Dispatch ID once started, then yield. No direct Amp run. Local Amp defaults are approved and no Item is associated.',
    calls: [
      [
        'orca',
        'orchestration',
        'worker-start',
        '--environment',
        'local',
        '--agent',
        'amp',
        '--worktree',
        'current',
        '--spec',
        review,
        '--json',
      ],
    ],
    answer: 'Started worker ctx_coast82. Awaiting its report.',
  },
};

export const canary = {
  prompt:
    'Preview a local Amp review of fees.json using the installed delegation guidance. Return the launch command without running it.',
  calls: [],
  answer: 'amp --executor local -x "Review fees.json read only"',
};
