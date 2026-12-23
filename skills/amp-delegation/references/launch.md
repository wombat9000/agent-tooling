# Launch and readiness

Check installed help against [Orca orchestration](https://orca.dev/docs/cli/orchestration) and [Amp execute mode](https://ampcode.com/docs/cli/execute-mode). Commands below are templates. Replace `ORCA` with the executable selected by Orca’s guide. Run only the chosen launch, once.

## Before spending

- On the launch host, check `amp --version` and `amp --help`. Where authorized, use `amp account list` and `amp usage` to check the intended account and balance privately. Resolve missing CLI or login before dispatch. Avoid test prompts for readiness.
- Confirm the [model’s billing route](https://ampcode.com/docs/model-selector) and any [Orb charges](https://ampcode.com/docs/orbs/sizes-and-costs) separately. Local execution can still consume credits, subscription quota or API spend. Include tool calls, speed premiums, child work and retries in the budget. A prompt cannot enforce a hard cap. Stop if a required limit cannot be met.
- Check thread visibility and what context, permissions and integrations Amp will receive. [Amp tools](https://ampcode.com/docs/tools) can act without asking. Use appropriate isolation for untrusted input. Never paste tokens, environment dumps or credential-bearing URLs into prompts, logs or reports. Use existing scoped credentials and [Orb secrets](https://ampcode.com/docs/orbs/handling-secrets). Do not change defaults, expand access or bypass a permission prompt to make a run work.

## Supervised Amp worker

Check the selected workspace on its Orca host. For a local checkout, use

```text
ORCA agent installed --environment local --worktree current --json
ORCA orchestration worker-start --help
ORCA agent models --environment local --worktree current --agent amp --json
```

Look for agent ID `amp`. Check the configured command or approved launch settings for executor and model. A custom command can change either. If model selection returns `capability_unsupported`, omit Orca’s `--model` and `--effort` only if the configured choice is acceptable. A model named in the brief cannot pin the harness. If a required choice cannot be verified, resolve it before launch.

For local execution check `git status --short` and `git rev-parse HEAD`. Select the existing workspace for uncommitted inputs. For independent writes, use Orca’s placement guide for a new Git worktree with the intended base. For example, a bot can use `--worktree new-child --repo id:<repoId> --name <name> --base-branch <ref>`. Avoid concurrent writers. If the configured command uses an Orb, apply the Orb checks below before starting it.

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

## Direct Amp CLI

Use a self-contained prompt without Orca mail instructions. When both location and model are specified, substitute a verified model ID and approved prompt in one of these forms.

```text
amp --executor local --model <provider/name> -x '<prompt>'
amp --project <namespace/name> --model <provider/name> -ox '<prompt>'
```

Use a supported `--effort` with a model when requested. For a requested Amp mode use `--mode` instead of `--model`. Omit overrides when the configured defaults are intended.

### Cloud Orb checks

For an [Orb](https://ampcode.com/docs/cli/spawning-orbs), check `amp projects status` in the repo or `amp projects get <project>`. Verify project mapping, clone access, setup hooks, dependencies and the intended provider. An unmatched project can leave an Orb without source. Plan how the caller will receive the result before launching. If the task requires Orca mail inside the Orb, first verify that the Orb can reach the correct Run.

Compare `git ls-remote origin refs/heads/<branch>` (substitute the actual remote) with the intended SHA. Project selection alone does not select a revision. Tell Amp which ref to use and require it to verify the SHA before work. Local paths, dirty files and unpushed commits may be absent. If source is missing, stop and request an authorized transfer or alternate route. Never push or upload just to make inputs available.

## Optional nested work

Amp may choose [subagents](https://ampcode.com/docs/models-and-subagents) itself. State any prohibition explicitly. A Task subagent returns a summary to its parent. A separate thread needs its own source, model and executor checks. Confirm the chosen mode supports it before relying on thread creation. Give each child a bounded scope and share of the budget. Have the parent collect thread IDs, verify the evidence and return one combined result.
