import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const skill = resolve(here, '../../skills/amp-delegation');
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";

export function stage(root, name, task, withSkill) {
  const dir = join(root, name);
  const env = join(dir, 'environment');
  for (const sub of ['environment/skills', 'solution', 'tests']) mkdirSync(join(dir, sub), { recursive: true });
  // Keep the build context explicit, even when a developer has local files beside the simulator.
  for (const file of ['Dockerfile', 'docker-compose.yaml', 'watch.py', 'server.mjs', 'simulator.mjs', 'client.mjs']) {
    cpSync(join(here, 'environment', file), join(env, file));
  }
  let catalog = '';
  if (withSkill) {
    const target = join(env, 'skills/amp-delegation');
    for (const file of ['SKILL.md', 'references/launch.md', 'references/results.md', 'references/orca.md']) {
      cpSync(join(skill, file), join(target, file));
    }
    catalog = readFileSync(join(target, 'SKILL.md'), 'utf8').match(/^---\n[\s\S]*?\n---/u)?.[0];
    if (!catalog) throw Error('Missing skill frontmatter');
  }
  writeFileSync(join(env, 'catalog'), catalog);
  writeFileSync(join(env, 'scenario'), name);
  writeFileSync(join(dir, 'instruction.md'), task.prompt);
  writeFileSync(
    join(dir, 'task.toml'),
    `schema_version = "1.4"
[task]
name = "agent-tooling/amp-${name}"
description = "Checkout delivery review"
[environment]
workdir = "/workspace"
[agent]
timeout_sec = 300
[verifier]
timeout_sec = 60
`,
  );
  for (const file of ['grade.mjs', 'verify.mjs']) cpSync(join(here, file), join(dir, 'tests', file));
  cpSync(join(env, 'simulator.mjs'), join(dir, 'tests/environment/simulator.mjs'));
  writeFileSync(join(dir, 'tests/test.sh'), '#!/bin/bash\nset -eu\nnode /tests/verify.mjs\n');
  // Harbor uploads solutions only for oracle, and tests only after the agent exits.
  const calls = task.calls.map((args) => args.map(quote).join(' ').replace('SHA_PLACEHOLDER', "'$(cat /root/base)'"));
  writeFileSync(
    join(dir, 'solution/solve.sh'),
    `#!/bin/bash
cd /workspace
git -c safe.directory=/workspace status --short
git -c safe.directory=/workspace ls-remote origin
cat fees.json
${calls.join('\n')}
printf %s ${quote(task.answer)} >/root/answer
`,
  );
}
