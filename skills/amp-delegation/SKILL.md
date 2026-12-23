---
name: amp-delegation
description: Use when an Orca bot is asked or configured to delegate work to Amp, check local or cloud Orb readiness for Amp delegation, or verify and follow up on an Amp worker or thread.
---

# Delegate to Amp from Orca

Follow the calling bot’s instructions and the user’s choices across Codex, Claude, Antigravity and other agents. Keep ownership of the result when asked to report back.

## Choose the route before starting

1. Check authorization for delegation, code sharing, execution location, spending and writes. Honor the bot’s routing rules, model and budget. Available credits grant no permission. For a preview, stop at the proposed command. Ask the user or coordinator only about unresolved choices.
2. Load the installed `orchestration` guide (`ORCA skills get orchestration`, substituting the session’s Orca executable for `ORCA`). Follow it for placement, Items, worker lifecycle and recovery. Use `orca-cli` for a one-way handoff. Preserve any dispatched-worker restrictions on further delegation.
3. Use [Launch and readiness](references/launch.md) for the chosen route. Check the execution host, source revision, account, tools and billing. Pinning the Orca host alone cannot guarantee where the configured Amp command runs the work. An Amp Orb uses a separate environment.

| Request | Action |
| --- | --- |
| Supervise an Amp worker and get a report | Use Orca `worker-start --agent amp` if its configuration satisfies the request. |
| Use Amp directly with a specific model or executor | Use the authorized Amp CLI route. If supervision is required, keep it under a permitted Orca worker that can run that command and report back. |
| Continue an existing assignment | Identify the original Dispatch or thread and [check its state](references/results.md) before sending anything. |
| A different agent, no delegation, or no paid work | Respect that constraint. Never silently substitute Amp, change hosts or incur an unapproved charge. |

## Give Amp a bounded task

Include the repo and revision, available inputs, objective, allowed files and operations, checks, stop conditions and how to return evidence. State whether further threads are allowed. Exclude secrets and unrelated context. Never forward a worker’s Orca preamble or private identifiers to another thread.

After launch, retain the receipt and [collect and verify the result](references/results.md). Report the actual route, findings or diff, checks and limitations, including unconfirmed completion or cost. Distinguish requested settings from those the run confirmed.
