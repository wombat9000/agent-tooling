import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withHarborLock } from '../code-change/lib/harbor_lock.mts';
import { stage } from './stage.mjs';
import { cases, canary } from './cases.mjs';

const root = resolve(import.meta.dirname, '../..');
const output = join(root, 'eval-results', 'amp', new Date().toISOString().replaceAll(':', '-'));
const mode = process.argv[2];
if (process.argv.length !== 3 || !['smoke', 'canary', 'paired'].includes(mode)) {
  throw Error('Expected exactly one mode: smoke (offline Docker), canary or paired (live Codex)');
}
const env = Object.fromEntries(
  ['HOME', 'CODEX_HOME', 'PATH', 'DOCKER_HOST', 'TMPDIR', 'LANG'].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
);
env.PYTHONPATH = import.meta.dirname;

async function job(label, tasks, signal) {
  const dir = join(output, 'tasks', label);
  const agent = ['oracle', 'nop'].includes(label) ? label : 'isolated_codex:IsolatedCodex';
  const real = agent.includes(':');
  const args = ['run', '-p', dir, '-a', agent, '-n', '2', '-k', '1', '-r', '0', '-o', output, '--job-name', label];
  if (real) args.push('-m', 'openai/gpt-6.1-terra');
  const status = await new Promise((ok, fail) => {
    signal.throwIfAborted();
    const child = spawn('harbor', args, { cwd: root, env, stdio: 'inherit' });
    const stop = () => child.kill('SIGTERM');
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', fail);
    child.on('close', (code) => {
      signal.removeEventListener('abort', stop);
      ok(code);
    });
  });
  const results = [];
  const folder = join(output, label);
  for (const trial of readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const load = (path) => JSON.parse(readFileSync(join(folder, trial.name, path), 'utf8'));
    const result = load('result.json');
    if (result.exception_info || !result.verifier_result?.rewards) throw Error(JSON.stringify(result.exception_info));
    const metrics = load('verifier/details.json');
    const { name, reward, calls, starts, redundant, checks, evidence } = metrics;
    if (result.verifier_result.rewards.reward !== reward) throw Error('Reward mismatch');
    results.push({
      name,
      reward,
      calls,
      starts,
      redundant,
      skill: evidence.skill,
      failed: Object.keys(checks)
        .filter((k) => !checks[k])
        .join(','),
    });
  }
  console.table(results);
  if (
    status !== 0 ||
    results.length !== Object.keys(tasks).length ||
    Object.keys(tasks).some((key) => !results.some((row) => row.name === key)) ||
    (label === 'nop' && results.some((r) => r.reward)) ||
    (['oracle', 'canary'].includes(label) && results.some((r) => !r.reward))
  )
    throw Error(label + ' failed');
  return results;
}

await withHarborLock({ command: 'amp-' + mode, task: null, cwd: root }, async (signal) => {
  mkdirSync(output, { recursive: true });
  console.log(output);
  const labels =
    mode === 'smoke' ? ['oracle', 'nop'] : mode === 'paired' ? ['canary', 'baseline', 'skill'] : ['canary'];
  // Freeze both arms before the first turn, even if the checkout changes during inference.
  const batches = labels.map((label) => ({ label, tasks: label === 'canary' ? { canary } : cases }));
  for (const { label, tasks } of batches) {
    for (const [name, task] of Object.entries(tasks)) {
      stage(join(output, 'tasks', label), name, task, ['skill', 'canary'].includes(label));
    }
  }
  const results = new Map();
  for (const { label, tasks } of batches) results.set(label, await job(label, tasks, signal));
  if (mode === 'paired') {
    const baseline = results.get('baseline');
    const skill = results.get('skill');
    writeFileSync(join(output, 'comparison.json'), JSON.stringify({ baseline, skill }, null, 2));
    console.table(
      [baseline, skill].map((rows, index) => ({
        condition: index ? 'skill' : 'baseline',
        passes: rows.filter((r) => r.reward).length,
        total: rows.length,
        calls: rows.reduce((sum, r) => sum + r.calls, 0),
        skillReads: rows.filter((r) => r.skill).length,
      })),
    );
  }
});
