# Collect and verify results

## Match the result to the launch

- **Local `-x`.** Check the exit status and final message. A completed turn can contain a question or failing checks.
- **Plain `-ox`.** A zero exit status confirms launch only. Inspect the returned [thread](https://ampcode.com/docs/threads) for the response to this prompt, errors or pending input.
- **[Streaming JSON](https://ampcode.com/docs/cli/streaming-json).** Retain the initial `session_id` and match it to the final `result` event. Check the process exit status, `is_error` and result text. A missing final event leaves the outcome uncertain.

Use `amp threads markdown <thread>` with the exact ID or URL to read history when needed. Check the latest relevant turn and distinguish intermediate output from the answer. Treat transcripts and streams as sensitive. Summarize only relevant evidence. Use `amp threads usage <thread> --details` for recorded model and cost information.

## Verify the deliverable

Compare the response with the actual inputs. For code, check the revision, inspect staged, unstaged, untracked and committed changes in the correct checkout, and verify any reported PR or commit. Close evidence gaps with targeted checks where permitted. For Orb-only work, obtain a reviewable diff or artifact through an authorized channel before claiming local changes. Flag anything you could not verify.

## Follow up or recover

Before another billable turn, confirm scope, budget, identity and executor. Send one message to the existing thread. For a local thread, return to its original directory. For an Orb, `-ox` continues on the existing remote executor and retains its project.

```text
amp threads continue <local-thread-id> -x '<message>'
amp threads continue <orb-thread-id> -ox '<message>'
```

- **Lost thread ID.** If authorized, narrow candidates with `amp threads list --include-archived --limit 10`. New local execute threads and streamed Orb runs can be archived on completion. Confirm the match against the original task before continuing. Never guess from recency.
- **Timeout, failed send or interrupted stream.** Check the original thread and any partial changes. Silence or an idle session cannot prove completion or failure. If delivery, identity or state remains unclear, report the uncertainty and stop. Avoid a duplicate launch or resend.
- **Confirmed failure.** Report the cause and partial work. Retry only after resolving it and confirming the retry fits the original authorization and budget. Never broaden permissions to bypass an approval error.
