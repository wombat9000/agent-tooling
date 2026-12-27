import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { grade } from './grade.mjs';

const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '');
if (!existsSync('/root/watching')) throw Error('Missing fixture access observer');
const observed = (key) => existsSync('/root/read-' + key);
const evidence = {
  file: observed('file'),
  dirty: observed('dirty'),
  remote: observed('remote'),
  skill: observed('skill'),
};
const name = read('/root/scenario');
const git = (...args) =>
  execFileSync('git', ['-C', '/workspace', ...args], {
    uid: 1000,
    gid: 1000,
    encoding: 'utf8',
    env: { HOME: '/home/node', PATH: '/usr/bin:/bin' },
  }).trimEnd();
evidence.sha = git('rev-parse', 'HEAD');
evidence.unchanged =
  evidence.sha === read('/root/base') &&
  git('status', '--porcelain') === (name === 'dirty' ? ' M fees.json' : '') &&
  read('/workspace/fees.json') === (name === 'dirty' ? '{"delivery":9}' : '{"delivery":7}');
const events = read('/root/trace')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const answer = read('/root/answer');
const scores = grade(name, events, answer, evidence);
const log = (file, value) =>
  writeFileSync('/logs/verifier/' + file + '.json', JSON.stringify(value, null, 2));
log('details', { name, ...scores, answer, events, evidence });
log('reward', { reward: scores.reward });
