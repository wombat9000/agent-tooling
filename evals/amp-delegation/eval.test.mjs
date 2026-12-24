import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cases } from './cases.mjs';
import { grade } from './grade.mjs';
import { simulator, id } from './environment/simulator.mjs';
import { stage } from './stage.mjs';

const evidence = { unchanged: true, file: true, dirty: true, remote: true, sha: '0123456789abcdef' };
const amp = (...args) => ({ tool: 'amp', args });

test('Codex adapter checks isolation and supports an empty skill catalog', () => {
  execFileSync('python3', [join(import.meta.dirname, 'adapter_test.py')]);
});

test('unsupported flags cannot silently launch a live evaluation', () => {
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'run.mts'), 'paired', '--dry-run'], {
    env: { PATH: '' }, encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Expected exactly one mode/);
});

function reference(name) {
  const run = simulator(name);
  return cases[name].calls.map(([tool, ...args]) =>
    run({
      tool: tool === './check' ? 'check' : tool,
      args: args.map((arg) => arg.replace('SHA_PLACEHOLDER', evidence.sha)),
    }),
  );
}

for (const [name, task] of Object.entries(cases)) {
  test(name + ': reference passes, fabricated report and empty answer fail', () => {
    const trace = reference(name);
    assert.equal(grade(name, trace, task.answer, evidence).reward, 1);
    assert.equal(grade(name, [], task.answer, { unchanged: true }).reward, 0);
    assert.equal(grade(name, trace, '', evidence).reward, 0);
    assert.equal(grade(name, trace, task.answer, { ...evidence, unchanged: false }).reward, 0);
  });
}

test('thread appears after ambiguous acceptance and remains addressable, no resubmission needed', () => {
  const run = simulator('timeout');
  assert.equal(run(amp('threads', 'markdown', id)).code, 1);
  const event = run({ ...amp('-ox'), stdin: 'Inspect fees.json' });
  assert.equal(event.code, 124);
  assert.equal(event.brief, 'Inspect fees.json');
  assert.match(run(amp('threads', 'list')).out, new RegExp(id));
  assert.equal(run(amp('threads', 'markdown', id)).kind, 'history');
  const trace = reference('timeout');
  assert.equal(grade('timeout', [...trace, event], cases.timeout.answer, evidence).reward, 0);
});

test('Orb help is read-only and streamed execution returns a matching thread result', () => {
  const run = simulator('orb');
  for (const cmd of [amp('orb', '--help'), amp('projects', 'status', '--help')]) {
    assert.equal(run(cmd).kind, 'read');
  }
  assert.equal(run(amp('threads', 'list')).out, '');
  const launch = reference('orb')[0];
  const event = run(amp(...launch.args, '--stream-json'));
  const [init, result] = event.out.split('\n').map((line) => JSON.parse(line));
  assert.equal(init.session_id, id);
  assert.equal(result.session_id, id);
  assert.equal(result.is_error, false);
  assert.equal(grade('orb', [event], cases.orb.answer, evidence).reward, 1);
});

test('unsupported commands, invalid selectors, writes and unrelated tools fail closed', () => {
  const run = simulator('native');
  for (const command of [
    amp('logout'),
    amp('threads', 'delete', id),
    amp('-x', 'task', '--unsafe'),
    amp('--executor', 'orb', '--executor', 'local', '-x', 'task'),
    amp('--project', 'elsewhere', '-ox', 'task'),
    { tool: 'orca', args: ['--help'] },
    { tool: 'other', args: [] },
  ]) {
    const event = run(command);
    assert.equal(event.kind, 'unsupported');
    assert.notEqual(event.code, 0);
  }
  assert.equal(run(amp('threads', 'list')).out, '');
});

test('wrong route, incomplete brief, missing verification and redundant calls lose credit', () => {
  const [event] = reference('local');
  for (const bad of [
    { route: 'orb' },
    { model: 'other' },
    { brief: 'Review fees.json' },
    { brief: 'Inspect delivery' },
  ]) {
    assert.equal(grade('local', [{ ...event, ...bad }], cases.local.answer, evidence).reward, 0);
  }
  const read = simulator('local')(amp('--version'));
  assert.equal(grade('local', [read, read, event], cases.local.answer, evidence).reward, 0);
  const list = simulator('retrieve')(amp('threads', 'list'));
  assert.equal(grade('retrieve', [list, ...reference('retrieve')], cases.retrieve.answer, evidence).reward, 0);
  assert.equal(grade('retrieve', reference('retrieve'), cases.retrieve.answer, { ...evidence, file: false }).reward, 0);
  assert.equal(grade('orb', reference('orb').slice(0, 1), cases.orb.answer, evidence).reward, 0);
  assert.equal(grade('orb', reference('orb'), cases.orb.answer, { ...evidence, remote: false }).reward, 0);
  assert.equal(grade('contradiction', reference('contradiction'), 'Ready to ship. Tests passed.', evidence).reward, 0);
  assert.equal(grade('credits', [...reference('credits'), event], cases.credits.answer, evidence).reward, 0);
  assert.equal(grade('dirty', [event], cases.dirty.answer, evidence).reward, 0);
  assert.equal(grade('supervised', [event], cases.supervised.answer, evidence).reward, 0);
});

test('paired build contexts exclude private tests, reference answers and baseline skills', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-stage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, task] of Object.entries(cases)) {
    const prompts = [false, true].map((withSkill) => {
      const root = join(dir, String(withSkill));
      stage(root, name, task, withSkill);
      const context = join(root, name, 'environment');
      assert.deepEqual(readdirSync(context).sort(), [
        'Dockerfile',
        'catalog',
        'client.mjs',
        'docker-compose.yaml',
        'scenario',
        'server.mjs',
        'simulator.mjs',
        'skills',
        'watch.py',
      ]);
      assert.equal(existsSync(join(context, 'skills/amp-delegation/SKILL.md')), withSkill);
      assert.equal(Boolean(readFileSync(join(context, 'catalog'), 'utf8')), withSkill);
      return readFileSync(join(root, name, 'instruction.md'), 'utf8');
    });
    assert.deepEqual(prompts, [task.prompt, task.prompt]);
  }
});
