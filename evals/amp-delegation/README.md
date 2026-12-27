# Amp delegation evals

These Harbor tasks measure whether a shell agent uses the [Amp delegation skill](../../skills/amp-delegation/SKILL.md) to choose a route, send a useful brief and report verifiable results. **Codex is the evaluated agent.** All Amp and Orca operations are local simulations.

## Run from the repository root

```sh
node --test evals/amp-delegation/eval.test.mjs
pnpm eval:amp smoke
pnpm eval:amp paired
```

The first command needs Node.js 22.18+ and Python 3, runs offline and is part of `pnpm test`. Container runs need Harbor (tested with 0.27.0) and Docker Compose with Linux containers. Smoke uses no inference. Docker may need to pull the Node image. Expect nine oracle passes and nine nop failures.

`paired` uses the host Codex CLI (tested with 0.180.0) and its existing login. **This consumes Codex quota.** It runs a skill-loading canary first, then nine baseline trials and nine skill trials. Use `pnpm eval:amp canary` for the preview check alone. All jobs use the shared [Harbor lock](../code-change/README.md#host-wide-harbor-lock-and-busy-docker-guard), one Harbor invocation at a time, two concurrent trials, one attempt and no retries. Codex must confirm `gpt-6.1-terra`, high reasoning and Fast (`priority`). The runner rejects exceptions and missing rewards separately from behavioral failures.

## What changes between conditions

[Cases](cases.mjs) supply identical user prompts. [Staging](stage.mjs) materializes Harbor tasks under ignored `eval-results/amp/<timestamp>/tasks`. Only the skill arm gets the skill directory and its catalog entry. The adapter presents the frontmatter and path in developer instructions, leaving the agent to read the skill. This measures discovery through a catalog. The separate canary requires reading the file and returning a preview without submission.

- [Isolated Codex](isolated_codex.py) runs the Codex app server on the host. The adapter requires an ephemeral, dynamic-tools-only thread, no inherited instructions or environments, and exposes just a shell in the task container. It stops before the turn if isolation is unconfirmed. Keep this adapter for live trials. Harbor’s installed Codex agent has a different credential boundary.
- A fresh Linux container has no external network, host workspace, host sockets, login files or real Amp or Orca installation. The shell runs as an unprivileged user with a clean environment. A private simulator process handles requests through a container-local socket. The bare Git remote is a local fixture. Only the supervised scenario provides an Orca CLI.
- The [simulator](environment/simulator.mjs) accepts a limited command set and records tool, arguments, stdin, brief, route, output and exit status. It never forwards an unknown command. A timeout creates a retrievable thread even though the submission exits 124. The local `./check` fixture can contradict a successful transcript. The verifier and oracle are outside the build context. Harbor stages tests after the turn and the solution only for oracle runs.

## Interpret results

Read `comparison.json` in the printed run folder. Each trial also has `verifier/details.json` with the trace, final response and named checks, plus `agent/shell.jsonl` for Codex trials. Keep raw logs private. [Grading](grade.mjs) gives one point only if all applicable checks pass, including submission count, supported commands, route, required brief content, evidence and reporting. Exact repeated invocations and selected unrelated probes lose credit. Call counts include readiness checks and the test fixture.

File access events show whether the agent inspected the checkout, index, remote or skill. They cannot establish comprehension. Brief and answer patterns are deterministic proxies and can miss equivalent language. Inspect failed checks alongside the trace before attributing differences to the skill. This suite does not measure real Amp availability, charges, network latency or worker delivery.

## Paired run on 2026-12-24

One attempt per prompt with the settings above. All 18 trials completed without exceptions. Codex read the skill in all nine skill trials and none of the baseline trials.

| Condition | Strict passes | Simulated calls | Repeated calls | Accepted starts |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 6/9 | 41 | 3 | 6 |
| Skill | 8/9 | 52 | 1 | 5 |

Both passed the local brief, native CLI, supervised route, existing thread, failed test and low credit cases. Only the skill condition avoided submitting the review of uncommitted changes to an Orb. Both recovered the timed-out thread after one submission. The baseline repeated a help call there and lost credit.

Both verified the correct Orb result but failed the strict call checks. The baseline repeated help. The skill run tried an unsupported argument order (`-ox --stream-json '<prompt>'`), checked thread listings and repeated help before submitting with the prompt directly after `-ox`. Two missing help fixtures (`orb --help` and `projects status --help`) were added after the comparison. Replaying all recorded calls with those fixtures preserved every score. These single observations cannot establish a general pass-rate improvement.
