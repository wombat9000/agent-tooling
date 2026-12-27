---
name: judge-code
description: Lint production and test Kotlin or TypeScript files, module bundles, or directory structures against binary code-quality and testing rubrics plus optional repo conventions, inspect errors and warnings directly in source, and guide small behavior-preserving refactors. Use for rubric-based linting, architectural reviews, or before-and-after scoring.
---

# Judge production and test code

The bundled `$SKILL_DIR/rubrics/*.json` files are an **open, readable style guide**, not a hidden grading key. Read their criteria whenever you want to understand what a rule expects—either from the `Rule criteria:` legend printed below findings, via `judge-code explain <check-id...>`, via `judge-code list --verbose`, or by reading `$SKILL_DIR/rubrics/*.json` directly.

1. Pick the right scope (no separate command is needed for tests—test files are automatically classified and linted alongside production files):
   - **File linting (default):** `judge-code <path...>` or `judge-code --changed [base-ref]` runs all `file`-scoped checks across bundled production and test rubrics using the fast model (`typesafe/jev-1.14`; add `--deep` for `liquid/d1.2-ultra`). Test files (`*.test.*`, `*.spec.*`, `e2e/*`, `test/*`, `tests/*`, `playwright.config.*`, etc.) are automatically classified by test kind (`unit`, `integration`, `e2e_browser`, `test_support`, `other`) on the fast model (`typesafe/jev-1.14` / `haiku` / `gpt-6-luna`) and routed to matching test rubrics (`testing-core`, `testing-unit`, `testing-integration`, `testing-e2e`, or `playwright`), while non-Playwright test helpers skip cleanly with zero Stage 2 calls.
   - **Module architecture:** `judge-code module <path...>` evaluates whole module/feature directory bundle(s)—including mixed production + test directories and test-only directories such as `e2e/`—against all `file` + `module` checks using `liquid/d1.2-ultra`. When sibling production files fit within the 128 KiB bundle cap, they are passed read-only as `production_files_context` for test-suite checks.
   - **Directory layout:** `judge-code structure <path>` evaluates folder layout, concern separation, and integration hygiene from a compact structural manifest using `liquid/d1.2-ultra`.
2. When scanning a new repository or scope for the first time, preview with `--dry-run` (optionally `--out /path/to/new-private-dir` to inspect `request.json`) to verify the resolved files, rules, conventions, ignores, and credential checks, and confirm nothing unrelated or secret is included. For routine single-file or `--changed` lints in an already familiar repo, you can run directly.
3. Run live, read the `Rule criteria:` legend printed below findings (or run `judge-code explain <check-id...>` / inspect `$SKILL_DIR/rubrics/*.json`) **before** reporting or refactoring so you evaluate what the rubric actually checks instead of guessing from a rule name, and inspect each `error` (`score < 60/100`) and `warning` (`60/100` up to the rule's pass bar, default `80/100`) directly in the source files.
4. If authorized to edit, make small behavior-preserving refactors for verified findings, run the project's tests and checks, and re-run `judge-code` with the same scope, rubrics, exclusions, and model to compare results.

## Run the CLI

Use Node.js 22.18 or newer. Replace `$SKILL_DIR` with the installed skill directory.

```bash
# List bundled rubrics, check IDs, scopes, and non-default thresholds (add --verbose for full criteria)
node "$SKILL_DIR/scripts/judge-code.mts" list
node "$SKILL_DIR/scripts/judge-code.mts" list --verbose

# Explain the full criteria (instructions, pass, fail) for specific rule IDs (supports --rubric for local JSON)
node "$SKILL_DIR/scripts/judge-code.mts" explain domain_invariants no_long_functions

# Default: fast per-file linter across 1+ files or directories (all file-scoped checks)
node "$SKILL_DIR/scripts/judge-code.mts" src/features/billing

# Lint only git-modified and untracked files (defaults to diffing against main, or HEAD fallback)
node "$SKILL_DIR/scripts/judge-code.mts" --changed
node "$SKILL_DIR/scripts/judge-code.mts" --changed origin/main --deep

# Architectural module scan (file + module checks, liquid/d1.2-ultra by default)
node "$SKILL_DIR/scripts/judge-code.mts" module src/features/billing

# Directory layout scan (structural manifest, liquid/d1.2-ultra by default)
node "$SKILL_DIR/scripts/judge-code.mts" structure src/features/billing

# Preview locally without API calls (and optionally save private request/result artifacts)
node "$SKILL_DIR/scripts/judge-code.mts" src/features/billing --dry-run
node "$SKILL_DIR/scripts/judge-code.mts" module src/features/billing --out /path/to/private-dir --dry-run
```

### Options

- `--deep` — switch to the deep model (`liquid/d1.2-ultra` instead of `typesafe/jev-1.14` for OpenRouter file linting; `sonnet` instead of `haiku` on `--backend claude`).
- `--model ID` — explicit model ID override (full OpenRouter ID on `openrouter`, or CLI model name on `claude` / `codex`).
- `--quiet`, `-q` — print `error`s only and hide borderline `warning`s and warning-only files.
- `--verbose`, `-v` — include full rule `instructions`, `pass`, and `fail` criteria in `judge-code list`.
- `--json` — emit the full structured `JudgeResult` JSON to stdout instead of formatted linter output.
- `--out NEW_DIRECTORY` — optional private output directory (`0700` dir, `0600` files) for `request.json`, `response.txt` (redacting any echoed key), and `result.json` (plus `files/<slug>/` or `modules/<slug>/`). Must be outside any selected source directory. When omitted, nothing is written to disk.
- `--rubric NAME_OR_PATH` — narrow to specific bundled rubric slug(s)/version IDs (e.g. `readability`, `fowler-smells`, `react`, `testing-unit`, `playwright`, `module-design-v2`) or load a repo-local `.json` rubric (repeatable). Omitting `--rubric` runs all applicable bundled production and test rubrics for the active command. Rubrics that declare `applies_to` (such as `react`, matching `.tsx` and runtime `react`/`react-dom` imports, or `playwright`, matching `@playwright/test`/`playwright` imports and `playwright.config.*`) activate automatically on matching targets and skip non-matching targets with zero API calls.
- `--rule CHECK_ID` — narrow to specific check ID(s) (repeatable).
- `--exclude CHECK_ID` — exclude specific check ID(s) (repeatable).
- `--ignore GLOB` — exclude matching paths or basenames (repeatable). Patterns without `/` match basenames or directory segments (e.g. `--ignore '*-test-support.*'`, `--ignore '*.pb.ts'`); patterns with `/` match relative paths (e.g. `--ignore 'legacy/**'`).
- `--conventions FILE` / `--no-conventions` — repo-root `AGENTS.md` is auto-loaded when present (unless `--conventions` or `--no-conventions` is passed). Adds `state.conventions` with precedence over conflicting bundled criteria and includes the module/structure-scoped `follows_repo_conventions` check.
- `--requirements FILE` — optional Markdown or plain text requirements/spec document.
- `--changed [REF]` — lint only git-modified and untracked production and test files relative to `REF` (default `main`, falling back to `HEAD`). Optional positional paths narrow the changed-file set.
- `--max-warnings N` / `--fail-on-warning` — exit `1` if warning count exceeds `N` (`--fail-on-warning` is equivalent to `--max-warnings 0`).
- `--concurrency N` — max concurrent requests for file or multi-module scans (default `16` for OpenRouter, `4` for Codex/Claude).
- `--allow-credentials` — override the best-effort heuristic credential check after reviewing a false positive (never overrides an embedded `OPENROUTER_API_KEY`).
- `--dry-run` — validate inputs, rules, and payloads locally without sending requests.

### Output, severity, and exit codes

Default stdout prints an ESLint-style punch list showing only targets with findings (sorted worst-first by error count, warning count, then lowest score), a compact rule breakdown, a `Rule criteria:` legend listing each distinct triggered rule once with its `pass`/`fail` definitions (omitted on clean runs and filtered by `--quiet`), and a final summary line:

```text
src/features/billing/workflow.ts
  error    no_long_functions            (score 50/100, pass >= 80)
  warning  direct_readability           (score 74/100, pass >= 80)

Rules:
  no_long_functions            1 error
  direct_readability           1 warning

Rule criteria:
  no_long_functions (fowler-smells, file, >=80)
    pass: ...
    fail: ...
  direct_readability (readability, file, >=80)
    pass: ...
    fail: ...

✖ 1 error, 1 warning across 1 of 4 files (typesafe/jev-1.14, 4.1s)
```

Scores are on a `0-100` quality scale where clean code typically scores `90-99/100`:

- **`error`**: `score < 60` (a serious flaw — `50/100` is nowhere near passing, not a coin flip).
- **`warning`**: `60` up to the criterion's pass bar (default `80`). For example, `named_domain_expressions` warns at 65 and passes at 80. Warnings alone allow exit 0 by default. Rules with a `60` pass bar such as `no_primitive_obsession` have no warning band.
- **Pass**: at or above the criterion's pass bar (default `80`).
- **Exit `0`**: 0 errors (and warnings within `--max-warnings`, if set, and `--fail-on-warning` not triggered).
- **Exit `1`**: 1+ errors found (or `--fail-on-warning` / `--max-warnings` exceeded).
- **Exit `2`**: scoring, transport, backend, CLI argument, or input error (e.g. API HTTP error, errored file, invalid flags, or oversize input).

For `named_domain_expressions`, look for a specific policy a name would reveal, such as a special rate or the shared eligibility of several states. A comment can explain why the policy exists. Give the policy itself a name in code when the surrounding names leave it implicit. Routine guards, ordinary unit conversions and already named predicates need no extra layer.

### Inputs, limits, and backends

Select regular `.kt`, `.ts`, `.tsx`, `.mts`, or `.cts` files or directories (plus `playwright.config.*`, or a directory for `structure`). Directory traversal skips symlinks, hidden entries (except React Router's `.server` and `.client` folders), build/generated/dependency directories (`node_modules`, `vendor`, `build`, `dist`, `out`, `target`, `coverage`, `generated`), and paths matched by `--ignore`. Universal cross-language test and test-support conventions (`test/`, `tests/`, `testing/`, `__tests__/`, `__mocks__/`, `__fixtures__/`, `testFixtures/`, `fixtures/`, `androidTest/`, `e2e/`, `*.test.*`, `*.spec.*`, `*.mock.*`, `*_test.*`, `*_spec.*`, `*Test.*`, `*Tests.*`, `*Spec.*`, `playwright.config.*`, `conftest.py`, `test_*.py`) are partitioned into test files for automatic Stage 1 test-kind classification in file/module linting and classified as `test` in `structure`. A 128 KiB input limit applies (per file plus optional docs in file mode; per production/test bundle in `module` mode and manifest in `structure` mode).

Live scoring defaults to [OpenRouter Decisions](https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request) using `OPENROUTER_API_KEY` in the environment, with bounded exponential backoff retries on transient HTTP `429`/`502`/`503`/`504` responses. When `OPENROUTER_API_KEY` is unavailable, pass `--backend codex` (`gpt-6-luna` at `low` reasoning effort) or `--backend claude` (`haiku` across file, `module`, and `structure` modes, `--deep` for `sonnet`, isolated from repository context with thinking disabled via `MAX_THINKING_TOKENS=0`) explicitly. All backends emit the same `0-100` score scale, per-criterion thresholds, and linter/JSON output shape. Keep the same `--backend` across before-and-after runs so scores remain comparable.
