---
name: amp-delegation
description: Delegate work with the Amp CLI, check readiness for a local run or cloud Orb, and collect, verify or continue an Amp thread. Use when asked or authorized to route a task to Amp or investigate an existing Amp run.
---

# Delegate work with the Amp CLI

You need a shell and the native `amp` CLI. If working in Orca, read the [optional integration](references/orca.md) before choosing a route or launching anything.

## Choose the next action

- **Preview or readiness check.** Review [launch requirements](references/launch.md) and report the proposed command and any blockers. Don’t submit a prompt.
- **Existing thread.** Confirm access and use its exact ID or URL to [inspect the result or follow up](references/results.md). Avoid creating a duplicate.
- **New task.** Confirm the user’s instructions and the calling agent’s rules allow Amp, the execution location, data sharing, model, cost and intended actions. Respect any restrictions on further delegation. Resolve missing authorization before spending or sending data.

For a new thread, use [launch and readiness](references/launch.md) to check the account and source, then choose one approved route. Local execution uses the current directory. A cloud Orb needs its own inputs. Never silently change agent, executor, model or budget to get past a blocker.

## Give Amp a bounded task

Specify the objective, available inputs and revision, allowed operations, checks, stop conditions and whether child threads or subagents are permitted. Ask for the evidence needed to verify the result. Keep secrets and unrelated context out of the prompt.

For example, after checking that local execution and the configured model are approved, run this from a directory with a shareable README. It requests read-only behavior. Use enforced restrictions when required.

```sh
amp --no-ide --executor local -x 'Read only README.md in the current directory. Quote its first Markdown heading and give the line number. If the file or heading is missing, say so and stop. Do not edit files, run project scripts, use external services or start subagents or other threads.'
```

[Check the result](references/results.md) against the original input. For this example, compare the heading and line number with the file. Report the actual route, findings or changes, checks, costs where available and any unverified claims.
