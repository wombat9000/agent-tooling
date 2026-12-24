# Launch and readiness

Check `amp --version` and `amp --help` on the launch host. Compare options with [Amp execute mode](https://ampcode.com/docs/cli/execute-mode) if the installed CLI differs. Avoid test prompts for readiness.

## Before spending

- Where authorized, use `amp account list` and `amp usage` to check the intended account and balance privately. Resolve missing login or access before launching. Available credits grant no permission.
- Confirm the [model’s billing route](https://ampcode.com/docs/model-selector) and any [Orb charges](https://ampcode.com/docs/orbs/sizes-and-costs) separately. Local execution can still consume credits, subscription quota or API spend. Include tool calls, speed premiums, child work and retries in the budget. A prompt cannot enforce a hard cap. Stop if a required limit cannot be met.
- Check thread visibility and what context, permissions and integrations Amp will receive. [Amp tools](https://ampcode.com/docs/tools) can act without asking. Use appropriate isolation for untrusted input. Never paste tokens, environment dumps or credential-bearing URLs into prompts, logs or reports. Use existing scoped credentials and [Orb secrets](https://ampcode.com/docs/orbs/handling-secrets). Do not change defaults, expand access or bypass a permission prompt to make a run work.
- Local execution still sends context to Amp. Review stdin, attachments and editor context. Use `--no-ide` to exclude the open IDE file and selection when unnecessary.

## Choose the source and executor

**Local.** Work in the intended directory. For Git tasks check `git status --short` and `git rev-parse HEAD`. Select the existing checkout for uncommitted inputs. For independent writes, use an authorized isolated worktree at the intended base. Avoid concurrent writers.

**Cloud Orb.** Confirm the intended provider and environment. If the task needs a repository, check `amp projects status` in the repo or `amp projects get <project>`. Verify project mapping, clone access, setup hooks and dependencies. An unmatched [Orb](https://ampcode.com/docs/cli/spawning-orbs) can start without source.

For a branch review, compare `git ls-remote origin refs/heads/<branch>` (substitute the actual remote) with the intended SHA. Project selection alone does not select a revision. Tell Amp which ref to use and require it to verify the SHA before work. Local paths, dirty files and unpushed commits may be absent. If source is missing, stop and request an authorized transfer or alternate route. Never push or upload just to make inputs available.

## Start one thread

Substitute the approved prompt, project and model in the applicable template. Quote arguments for your shell. For a multiline prompt, pass only the reviewed text on stdin with `-x` or `-ox`.

```text
amp --executor local --model <provider/name> -x '<prompt>'
amp --project <namespace/name> --model <provider/name> -ox '<prompt>'
```

Use a supported `--effort` with a model when requested. For a requested Amp mode use `--mode` instead of `--model`. Omit overrides when the configured defaults are intended. Naming a model in the prompt cannot enforce selection.

Local `-x` waits for the turn and prints its final message. Plain `-ox` returns the new thread URL immediately. Save it. If you need a thread ID for a local run or want to wait for an Orb, add `--stream-json` at launch. See [collecting results](results.md) for what to retain.

## Optional nested work

Amp may choose [subagents](https://ampcode.com/docs/models-and-subagents) itself. State any prohibition explicitly. A Task subagent returns a summary to its parent. A separate thread needs its own source, model and executor checks. Confirm the chosen mode supports it before relying on thread creation. Give each child a bounded scope and share of the budget. Have the parent collect thread IDs, verify the evidence and return one combined result.
