---
name: drift-check
description: 'Check a change for drift between the code and its Anchored Development artifacts (specs, ADRs, tests, navigation aids) exactly as CI''s anchor-watch job does, and, when asked, reconcile the findings that are safe to fix. Use before pushing a branch, when asked to "run the drift detector" or "check for drift", or when an anchor-watch CI job reports DRIFT findings.'
compatibility: Needs Docker and Claude Code at least as new as the anchor-watch image's. Runs the drift check through the plugin's anchor-watch-local.
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" drift *), Bash("${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" drift), Bash("${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index *), Bash("${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index)
---

# Drift Check

The drift check compares two commits against the repository's specs, ADRs, tests and navigation aids, and reports where they disagree. It is a linter: it finds drift, it doesn't fix it.

## Run it exactly as CI does

1. **Commit first.** The check compares two commits; uncommitted work is in neither, so a run on a dirty working tree doesn't check what you think it checks. Commit only as this repository's own rules allow; if you may not commit, say so and stop.
2. **Run it, from inside the repository:**

   ```bash
   "${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" drift
   ```

   Run it exactly as written and on its own: only the plug's own commands are pre-approved, so don't chain `;`, `&&` or a pipe onto it. The exit code shows in the command's result. It checks from where the branch left the remote's default branch to `HEAD`. Pass `--base <rev> --head <rev>` only to reproduce a specific CI range, never to hand-pick a subset.
3. **Read what it reports.** It takes no prompt: its instructions, its read-only tools and the diff all come from the anchor-watch image, as in CI. Never ask a subagent to "run the drift detector" with your own framing instead, and never summarise your changes to it.

Exit codes: **0** no drift, **1** drift found, **2** no verdict (an error, a refused oversized change, or a tool call the agent was denied). Each finding prints as a `DRIFT:` block naming the file and lines, the affected artifact, the reason, and a suggested direction. An anchor-watch CI job's log carries the same blocks.

The repository's own detector rules, if any, live in `.anchor-watch/instructions.md` and are read from the base commit: an edit to that file applies from the next change, not this one.

## Reconcile findings, when asked to

Fix the findings that are safe, re-run, and repeat until it reports no drift. Surface the rest.

**Safe — fix them on your own.** Make the docs and tests describe what the code already does:

- stale cross-references (paths, SPEC/ADR numbers, renamed or moved symbols);
- frontmatter lagging its body, and regenerated indexes (`"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index`);
- navigation aids such as a structure map in `AGENTS.md`;
- a missing test for behavior that is both implemented and specified;
- prose that is merely stale or mis-worded about behavior the code intentionally has;
- an artifact restating a detail the code owns (an "Altitude:" finding): remove the detail, never update the restated value.

**Not safe — stop and ask.**

- Changing code to match a spec, or deciding a code-versus-spec conflict.
- A finding that reveals a bug, a missing feature, or a capability the code only partly implements, even when a one-line doc edit would "fix" it: that edit quietly shrinks the spec.
- ADR reasoning or rejected alternatives; deleting or superseding specs or ADRs.
- Changing a test's expectations, or a security or supply-chain pin.
- Editing `.anchor-watch/instructions.md`: it changes the criteria, not the description.

**Loop discipline.** Each run surfaces about one to three findings, often different each time, so several rounds are normal. Fix exactly what is flagged, sweeping the same category of stale reference across sibling files in one pass. A finding that returns after you fixed it means your fix was wrong: stop and report it. When consecutive runs return only wording-level findings, the loop has converged: say so and stop. Don't let the branch accumulate rounds of self-correction; every re-run checks the whole branch again.
