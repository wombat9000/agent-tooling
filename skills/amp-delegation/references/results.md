# Collect and verify results

## Match the result to the launch

- **Orca Dispatch.** Use the worker’s `worker_done` and receipt. On a gap or escalation, inspect `ORCA orchestration worker-show --dispatch <id> --json` and `ORCA orchestration worker-read --dispatch <id> --limit 50 --json`. Use the session’s Orca executable for `ORCA`. Check source and truncation. Output can be a transcript or terminal fragments. Idle, silence or a final-looking line alone cannot settle a Task.
- **Local Amp CLI.** Check the exit status and final message from `-x`. A completed turn can still contain a question or failing checks.
- **Orb.** Plain `-ox` returns a thread URL at launch. Save it. To wait for the result, add `--stream-json` at launch if supported and check the final result event for errors. Otherwise use the exact [Amp thread](https://ampcode.com/docs/threads) to check for a final response, errors or pending input. An Orb may lack the Orca executable or access to the originating Run. The supervising caller should collect and relay evidence.

If needed and authorized, `amp threads markdown <thread>` renders conversation history. Use the confirmed thread ID or URL, never the latest thread by guess. Check that the response answers this turn. Treat transcripts as sensitive, summarize relevant evidence and omit secrets. Where available, `amp threads usage <thread> --details` gives recorded model and cost information.

## Verify the deliverable

Compare the reported revision and file evidence to the requested source. For edits, inspect the actual diff including staged, untracked and committed changes in the right checkout or approved remote branch. Check scope, tests and any reported PR or commit. Close evidence gaps with targeted checks where permitted. For Orb-only work, obtain a reviewable diff or artifact through an authorized channel before claiming local changes. Report inaccessible evidence and unresolved Task state separately.

## Follow up or recover

- Send clarification to the owned Dispatch with `ORCA orchestration send --to dispatch:<id> --subject '<topic>' --body '<message>'`. Answer a worker question with `reply` per the guide. A send to a finished worker can start new billable work. For a direct Orb follow-up, confirm the same executor and budget before `amp threads continue <thread> -ox '<message>'`. Use one channel to avoid duplicate work.
- If a send fails or delivery is unclear, follow only the CLI’s recovery instructions. Preserve the request ID and payload. Never type into the worker terminal, impersonate its completion or start a duplicate. If reporting failed, distinguish recovered evidence from an accepted `worker_done`.
- For an uncertain start, missing response or failed worker, follow the receipt and `ORCA skills get orchestration --reference references/recovery-and-cleanup.md`. A timeout or unverifiable liveness cannot justify a restart. For direct Amp, reconcile with the original thread before any retry. If identity, authorization or state remains unclear, report the blocker and stop.
