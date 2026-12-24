# Optional Orca integration

Read this before launching from Orca. Follow the calling bot’s instructions and the user’s choices across Codex, Claude, Antigravity and other agents. Respect limits on further delegation in the worker preamble. Never forward the preamble or private identifiers to another thread.

## Choose a route

Load the installed `orchestration` guide with `ORCA skills get orchestration`. Substitute the session’s Orca executable for `ORCA` throughout. Use that guide for placement, Items, worker lifecycle and recovery. See [Orca orchestration](https://orca.dev/docs/cli/orchestration) for command details.

- For existing work, locate the original Dispatch or Amp thread before starting anything.
- For a supervised report, use `worker-start --agent amp` if its configuration satisfies the request. Use `orca-cli` for a one-way handoff.
- For an authorized direct CLI task, use the [native Amp workflow](launch.md). If supervision is required, keep the command under an authorized worker that can report back. Never launch both routes.

Apply the same account, cost, data and source checks in [launch and readiness](launch.md) to supervised work. Pinning the Orca host alone cannot guarantee where Amp executes. An Orb may lack the Orca executable or access to the originating Run. Verify that reporting path if required, or have the supervising caller collect and relay the thread result.

## Supervised Amp worker

Check the selected workspace on its Orca host. For a local checkout, run these checks.

```text
ORCA agent installed --environment local --worktree current --json
ORCA orchestration worker-start --help
ORCA agent models --environment local --worktree current --agent amp --json
```

Look for agent ID `amp`. Check the configured command or approved launch settings for executor and model. A custom command can change either. If model selection returns `capability_unsupported`, omit Orca’s `--model` and `--effort` only if the configured choice is acceptable. A model named in the brief cannot pin the harness. If a required choice cannot be verified, resolve it before launch.

Select the existing workspace for uncommitted inputs. For independent writes, use Orca’s placement guide for a new Git worktree with the intended base. For example, a bot can use `--worktree new-child --repo id:<repoId> --name <name> --base-branch <ref>`.

### Example for a local read-only review

Assume the caller is in the intended local Git workspace, local Amp is approved with its configured model, and the task has no associated Item. Save this as a temporary `review.txt` outside the repo.

```text
In the current agent-tooling checkout, check whether the README’s pnpm test:rubrics command has a matching package.json script at HEAD.
Use git rev-parse HEAD, git show HEAD:README.md and git show HEAD:package.json. If either file is missing, report that gap and stop.
Read only. Do not run tests, edit, commit, push, contact other services or start subagents or threads.
Include the HEAD SHA, commands, file evidence and any mismatch in your worker_done report. If reporting fails, follow the receipt and leave the evidence in your final answer.
Placement: this machine (local), the user requested local review.
```

```text
ORCA orchestration worker-start --environment local --agent amp --worktree current --spec-file /path/to/review.txt --json
```

For a bot’s local Item add `--item <number>` per the guide. Record the Run, Task, Dispatch and workspace. Follow the receipt’s `next` and yield for Orca’s wake. A successful launch does not prove a completed turn.

## Collect evidence and recover

- **Orca Dispatch.** Use the worker’s `worker_done` and receipt. On a gap or escalation, inspect `ORCA orchestration worker-show --dispatch <id> --json` and `ORCA orchestration worker-read --dispatch <id> --limit 50 --json`. Check source and truncation. Output can be a transcript or terminal fragments. Idle, silence or a final-looking line alone cannot settle a Task.
- **Amp evidence.** [Verify the result](results.md) against the original inputs. If the worker could not report, distinguish recovered evidence from an accepted `worker_done`.
- **Follow-up.** Send clarification to the owned Dispatch with `ORCA orchestration send --to dispatch:<id> --subject '<topic>' --body '<message>'`. Answer a question with `reply` per the guide. A send to a finished worker can start new billable work. Use one channel to avoid duplicate work.
- **Failed delivery.** Follow only the CLI’s recovery instructions. Preserve the request ID and payload. Never type into the worker terminal, impersonate its completion or start a duplicate.
- **Uncertain start or failed worker.** Follow the receipt and `ORCA skills get orchestration --reference references/recovery-and-cleanup.md`. A timeout or unverifiable liveness cannot justify a restart. Report unresolved state and stop.
