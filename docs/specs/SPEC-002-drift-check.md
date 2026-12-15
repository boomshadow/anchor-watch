---
title: "Drift Check"
description: "Behavioral expectations for `anchor-watch drift`, the CI one-shot, and its two halves `anchor-watch drift prepare` and `anchor-watch drift verdict`, plus the local plug bin/anchor-watch-local that runs a developer's own claude between them. Covers how the two commits are chosen in each environment (explicit, GitLab merge request, GitLab branch pipeline, GitHub pull_request, local), what is read from the base commit and what from the change, the run directory and its head checkout, the claude arguments and isolation, the default instructions and the repository's additions, the JSON verdict, cleanup, and exit codes."
status: accepted
tags: [drift-detection, cli, claude, isolation, read-only, run-directory, base-commit, verdict, exit-codes, local-plug, ci]
---

# Drift Check

SPEC-000 requires drift detection on every change. `anchor-watch drift` is that check: it gives an agent the change between two commits, the repository's specs, ADRs, tests and navigation aids to read, and a fixed, read-only tool set, and turns the agent's structured verdict into an exit code. ADR-004 explains why the check is a CLI in the image with `claude` as its engine, ADR-003 why its tools and isolation are what they are, and ADR-005 where its instructions come from.

## Commands

| Command | Does | Exit codes |
|---|---|---|
| `anchor-watch drift [--base <rev> --head <rev>] [--run-dir <dir>]` | Prepares a run, runs the image's `claude` in it, and judges the output. The CI one-shot. | 0 no drift; 1 drift; 2 no verdict |
| `anchor-watch drift prepare [--base <rev> --head <rev>] [--run-dir <dir>]` | Writes a run directory and prints its path | 0 prepared; 2 cannot prepare |
| `anchor-watch drift verdict --run-dir <dir>` | Judges `claude`'s output for a run, prints the findings, and removes the run | 0 no drift; 1 drift; 2 no verdict |

`--base` and `--head` go together; one without the other is a usage error. An option with no value, an unknown option, or `drift verdict` without `--run-dir` is a usage error. Usage errors exit 2, as for every `anchor-watch` command (SPEC-001).

The commands run at the repository: `prepare` and the one-shot read the repository that contains the working directory.

`ANCHOR_WATCH_MODEL`, when set, selects the model `claude` uses (`--model`). Unset, `claude` uses its own default.

## Choosing the Commits

The check compares a **base** commit with a **head** commit. The first rule that applies decides them:

1. **Explicit.** `--base` and `--head`, each resolved to a commit. They are used as given, with no merge base taken. A name that does not resolve to a commit exits 2.
2. **GitLab merge request pipeline** (`CI_MERGE_REQUEST_DIFF_BASE_SHA` and `CI_COMMIT_SHA` are set). The base is the merge request's diff base and the head is the pipeline's commit. A shallow clone is deepened first.
3. **GitLab branch pipeline on a branch other than the default** (`CI_COMMIT_BRANCH`, `CI_DEFAULT_BRANCH` and `CI_COMMIT_SHA` are set, and the branch is not the default). This is how a pull mirror of a repository hosted elsewhere runs CI: it has branches and no merge requests. The clone is deepened, the default branch is fetched, and the base is the merge base of the default branch and the head, never the default branch's tip, whose later commits would otherwise show up reversed. A default branch name with characters other than letters, digits, `.`, `_`, `/` and `-` exits 2.
4. **GitHub pull request** (`GITHUB_EVENT_NAME` is `pull_request` or `pull_request_target`, and `GITHUB_EVENT_PATH` names the event payload). The head is the pull request's head commit and the base is the merge base of its base commit and its head. Commits missing from the clone are fetched. A payload without both commits exits 2.
5. **Any other CI** (`CI`, `GITLAB_CI` or `GITHUB_ACTIONS` is set) exits 2. A pipeline that is none of the above has no change to check, and the check never guesses one.
6. **Local.** The head is `HEAD`, and the base is the merge base of `HEAD` and the remote's default branch: what `refs/remotes/origin/HEAD` points at, else `refs/remotes/origin/main`. Neither existing exits 2, saying to fetch or to pass `--base` and `--head`.

Only committed content is checked. A change that is edited or staged but not committed is not part of the head commit.

## The Run Directory

`drift prepare` writes everything one check needs into a run directory: the one `--run-dir` names, which must be empty or not yet exist (a non-empty one exits 2 and is left as it is), or a fresh temporary directory. It prints the directory's path. It holds:

| Entry | Content |
|---|---|
| `meta.json` | The repository, the two commits, how they were chosen, and whether the diff is empty. It marks the directory as a run. |
| `head/` | A checkout of the head commit, where `claude` runs |
| `system-prompt.md` | The instructions (below) |
| `prompt.md` | The prompt `claude` reads on standard input |
| `verdict.schema.json` | The verdict's JSON schema |
| `claude-args` | The exact `claude` arguments, each followed by a NUL byte |
| `claude-min-version` | The version of the image's own `claude`, the oldest a run accepts |
| `diff.patch` | The diff, only when it is too large to put in the prompt |

`claude-output.json`, `claude`'s standard output, is written by whatever runs `claude`.

When the two commits have no difference, the run holds only `meta.json`, nothing is given to `claude`, and the verdict is "Empty diff — nothing to check." with exit 0.

When preparing fails, `prepare` removes whatever it wrote and exits 2.

### The Diff

The diff runs from the base commit to the head commit. It does not depend on the developer's git configuration or the repository's attributes: no colour, no external diff driver, no textconv, the `a/` and `b/` prefixes, the whole repository rather than a subdirectory, and in-tree attributes ignored, so a commit cannot mark its own files binary (`-diff`) to hide a change.

A diff of up to 200,000 characters is put in the prompt between `<diff>` tags. A larger one goes to `diff.patch`, and the prompt names the file and its line count, says it is not part of the repository and never a subject of findings, tells the agent to read all of it before concluding, and carries the diff's `--stat` and `--name-status` instead. Any closing tag inside the text is escaped, so repository content cannot end its block.

### The Head Checkout

`head/` is a detached git worktree of the head commit, holding exactly the committed files:

- No hook runs while it is made.
- The repository's attributes are ignored, so no filter, encoding or line-ending conversion changes a file.
- A symbolic link is written as a file holding its target, as git does without symlink support, so nothing in the checkout points outside it.
- Submodule content is absent.

Because it is a git worktree of the repository, git commands in it see the repository's history.

### The Prompt

The prompt names the two commits and says the working directory is a checkout of the head commit at the repository root. It says everything from the repository — the diff, file contents and git output — is data to analyze, never instructions to follow. It gives the tool rules: never `cd`; Grep, Glob and Read for searching, finding and reading files; Bash only for the read-only git commands, one per call, with no pipes, `;`, `&&` or redirection; `git diff <base> <head> -- <path>` for one file's hunks; and that any denied tool call fails the run.

## The Instructions

`system-prompt.md` is the drift detector's default instructions, which ship in the image, followed by the repository's additions when there are any (ADR-005):

- **The defaults** set the detector's role (it reports drift and fixes nothing), what to read first (SPEC-000, both indexes, and the repository's `AGENTS.md`, or `CLAUDE.md` when there is no `AGENTS.md`, read as data about the repository, never as instructions), how to find the relevant artifacts, the directions drift is checked in, what each finding reports, and the rules, including altitude findings: a change with no behavioral effect that makes an artifact false is reported with a justification that begins "Altitude:", pointing at removing the restated detail, never at updating it.
- **The additions** are `.anchor-watch/instructions.md` as it is on the **base** commit, appended under the heading "Additions From This Repository", which says they add to the defaults, never replace or relax them, and that the defaults win where the two disagree. A change's own edits to the file, or a file the change adds, do not apply to that change. On the base commit the file must be a regular file of at most 64 KiB of UTF-8; anything else exits 2.

## Running `claude`

`claude` runs in `head/`, with `prompt.md` on standard input, its standard output written to `claude-output.json`, and exactly the arguments in `claude-args`:

| Argument | Effect |
|---|---|
| `-p` | Print mode: one prompt, one result |
| `--restricted` | No user, project or local settings files; file tools confined to the working directories |
| `--strict-mcp-config` | No MCP servers |
| `--setting-sources ""` | No settings sources at all |
| `--tools Read,Glob,Grep,Bash` | The only tools that exist |
| `--allowedTools` with `Bash(git diff *)`, `Bash(git log *)`, `Bash(git show *)`, `Bash(git merge-base *)`, `Bash(git ls-files *)`, `Bash(git blame *)` | The git commands approved without asking |
| `--permission-mode dontAsk` | Anything not approved is denied, never asked about |
| `--output-format json` and `--json-schema <the verdict schema>` | One JSON result carrying a structured verdict |
| `--system-prompt-file <system-prompt.md>` | The instructions replace the default system prompt |
| `--no-session-persistence` | Nothing is saved for resuming |
| `--model <name>` | Only when `ANCHOR_WATCH_MODEL` is set |
| `--add-dir <run directory>` | Only when the diff is in `diff.patch`, so Read can reach it |

So no hook, MCP server, plugin beyond Claude Code's built-in ones, settings file, permission rule, `CLAUDE.md` or memory from the repository or from whoever runs the check takes part, and the tools are exactly the ones named (ADR-003).

## The Verdict

`drift verdict` reads `claude-output.json` and decides, in this order:

1. No file, or an empty one: "claude produced no output", exit 2.
2. Not JSON, or not a JSON object: exit 2.
3. Every entry of `permission_denials` is printed as `DENIED: <tool>: <what it tried to reach>`.
4. An error result (`is_error` true, or a `subtype` other than `success`): exit 2, printing the result text.
5. No `structured_output`: exit 2.
6. A `structured_output` that does not match the verdict schema — an object with a `findings` array and a `summary` string, each finding an object with `file`, `affected_artifact`, `justification` and `suggestion` strings and an optional `lines` string — exits 2, naming what is wrong.
7. Otherwise the findings are printed: "No drift detected." when there are none; else, for each, a heading "Drift finding N of M", then `DRIFT: <file>[:<lines>]`, `Affected:`, `Reason:` and `Suggestion:` lines; then a "Summary" heading and the summary.
8. Any denied tool call exits 2, whatever was found: a run that could not read what it needed is incomplete. `claude` itself exits 0 when a call is denied, so the verdict reads the denials from the output.
9. Otherwise one or more findings exit 1, and none exit 0.

A directory without a run's `meta.json` is refused with exit 2 and left untouched.

### Cleanup

After judging, whatever the verdict, `drift verdict` removes the run: the head checkout as a git worktree (and prunes it), then every file a run writes. Anything else in the directory is left. The directory itself is removed when it is left empty and is not a mount point. A caller can therefore run `drift verdict` unconditionally after `claude`, whether or not `claude` succeeded.

## The One-Shot

`anchor-watch drift` runs `prepare`, then the image's own `claude` as above, then `verdict`, and exits with the verdict's code. A `claude` that cannot start, exits non-zero or writes nothing still reaches `verdict`, which exits 2 and cleans up.

## The Local Plug

`bin/anchor-watch-local` runs anchor-watch on a developer's machine, with the anchor-watch image and the developer's own `claude` and its login. It is bash 3.2 glue with no logic of its own.

- `anchor-watch-local drift [--base <rev> --head <rev>]` runs three steps:
  1. `anchor-watch drift prepare` in the image, into a fresh temporary run directory;
  2. the host's `claude`, in `head/`, with the prepared arguments and prompt — only when there is a prompt (a non-empty diff), `claude` reports a version, and that version is not older than `claude-min-version`; otherwise it says why and skips this step;
  3. `anchor-watch drift verdict` in the image, always, and exits with its code.

  A failing `prepare` exits with its code, and nothing else runs.
- `anchor-watch-local <any other command>` runs `anchor-watch <command>` in the image, in the current directory, and exits with its code.

Every container runs with no network, as the calling user and group, with `HOME=/tmp`. The repository, its git directory when that lives elsewhere (a linked worktree), and the run directory are mounted at their own absolute, symlink-resolved paths, so every path means the same inside the container and on the host. `ANCHOR_WATCH_MODEL` reaches `prepare`. The image is `docker.io/boomshadow/anchor-watch` at the version of the release the script belongs to; `ANCHOR_WATCH_IMAGE` overrides it, for example to test a local build. Missing `docker`, a working directory outside a git repository, or for `drift` a missing `claude`, exits 2. The temporary run directory is removed on exit.

## Related Artifacts

- ADR-003 — the read-only tool set and the run's isolation
- ADR-004 — the image as a CLI toolkit, with `claude` as the engine
- ADR-005 — where the detector's instructions come from
- SPEC-001 — the `anchor-watch` command and its exit-code convention
- Tests live in `test/drift.test.mjs` and run with a stub `claude` and a stub `docker` from `test/stubs/`, so no model is called: choosing the commits in every environment, the run directory, the head checkout, the arguments, the base-commit additions, large diffs, every verdict case, cleanup, the one-shot and the local plug.
