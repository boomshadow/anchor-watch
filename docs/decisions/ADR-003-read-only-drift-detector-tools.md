---
title: "The Drift Detector Reads Files and Nothing Else, Isolated From Repository and User Configuration"
description: "claude runs the drift check with exactly three tools (Read, Glob, Grep), no shell and no git, no tool approved by rule, everything else denied without asking, and any denial failing the run, read from the result's permission_denials because claude exits 0 on a denial. It reads the diff and plain exports of the head and base commits. It runs with --restricted, --strict-mcp-config and --setting-sources \"\", so no settings, permission rules, hooks, MCP servers or plugins from the repository under review or from the person running it take part. Rejected: approving read-only git commands with prefix rules (an approved git subcommand accepts --output with a caller-chosen format, so it can write arbitrary files, which can be escalated to code execution; measured on Claude Code 2.1.347), relying on Claude Code's built-in read-only command check, git approvals with an option denylist, an auto-approve list alone, a tool deny list, retrying on denial, loading project settings, --safe-mode and --bare."
status: accepted
tags: [drift-detection, security, least-privilege, permissions, isolation, prompt-injection, claude, restricted, settings, mcp, hooks, no-shell]
---

# ADR-003: The Drift Detector Reads Files and Nothing Else, Isolated From Repository and User Configuration

## Context

The drift check (SPEC-002) runs an AI agent over untrusted text: the change under review, and any repository file it opens. Anyone who can push a change controls part of that text, so it can carry instructions aimed at the agent.

The agent runs with a credential in its environment. In CI that is the pipeline's Claude token and job token; on a developer's machine it is the developer's own Claude login, alongside whatever else their machine can reach. An agent that can be steered by injected text and can also write files, run commands, reach the network, or call the tools of an MCP server is a path for that credential, or the developer's data, to leave — or for the verdict itself to be forged.

Claude Code also loads configuration that is not part of the prompt. A repository's `.claude/settings.json` can declare hooks — shell commands Claude Code runs itself — and permission rules, and its `.mcp.json` can declare MCP servers. Measured against Claude Code in print mode, a repository's hooks and MCP servers start before authentication, without the workspace being trusted. A person's own setup adds their own hooks, MCP servers (mail, documents, observability), plugins, permission rules, `CLAUDE.md` and memory. The change under review controls the first; neither belongs in a drift check.

The detector is a detector, never a fixer. It never needs to write anything, and nothing it needs is beyond reading files: the change itself is given to it, and the files of the commits on either side of the change can be given to it too.

A shell, even one limited to read-only commands, is hard to keep read-only. Claude Code's permission rules for shell commands match a command's start and do not analyse its options, and many commands that read also have an option that writes.

## Decision

The drift check runs `claude` with a tool set that can read files and do nothing else, isolated from the configuration of both the repository and the person running it. The arguments are built in one place (`src/drift/prepare.mjs`) and written to the run directory, so CI and the local plug pass exactly the same ones.

- **Only three tools exist**: `--tools Read,Glob,Grep`. There is no Bash, so no shell and no git; no Write or Edit; no web access. No other tool is loaded.
- **No tool is approved by rule.** There is no `--allowedTools`. Reads inside the working directories need no approval; anything else is denied without asking (`--permission-mode dontAsk`).
- **The agent reads exports, not repositories.** Its working directory holds the head commit's files, and `--add-dir` adds the base commit's files and, for a large diff, the directory holding it (SPEC-002). Both exports are plain directories written from git objects with the repository's attributes ignored and symbolic links written as files, so nothing in them points elsewhere or reaches a git directory. Comparing before and after is reading the same path in both exports.
- **The diff is given whole, or not at all.** It is in the prompt, or, when large, in a file the agent is told to read in full. Lock files are summarized in one line each rather than diffed, following the local drift check contributed by wiwa5607, which skipped them by default; their full content stays readable in the exports. A diff over the ceiling (SPEC-002) is refused before `claude` runs, because a model that cannot hold all of it would compact it or stop partway, and a verdict on part of a change reads as a verdict on all of it.
- **A denial fails the run.** `claude` exits 0 even when calls were denied, so the verdict reads the result's `permission_denials`, prints each, and exits 2, whatever the agent found. A run that could not read what it needed is incomplete and never passes.
- **No configuration from the repository or the person running the check takes part.** `--restricted` ignores user, project and local settings files, refuses `bypassPermissions`, and confines the file tools to the working directories. `--strict-mcp-config` loads no MCP servers, and `--setting-sources ""` loads no settings sources at all. Measured, with these flags a repository's planted hooks and MCP server never start, a user's MCP servers, permission rules and plugins (other than Claude Code's built-in ones) are absent, and the tools are exactly the ones named. These exclusions are requirements: one is security, the other parity, meaning the same check with the same tools in CI and on every developer's machine. Two sources stay in force under `--restricted` by design: managed settings, an organisation's policy installed by the machine's administrator, and settings passed with `--settings`, which the check never passes.
- **The person's own `CLAUDE.md` and memory are left out by default**, for parity with CI. The same flags leave them out. This is a default, not a requirement: a later version may offer personalization as an opt-in, because a developer's own instructions change verdicts, not what the agent can reach.
- **Every prompt carries the tool rules**: the three tools, no shell and no git, where the base files are, read nothing outside the named directories, and any denial fails the run.
- **An empty search is not evidence of absence, and the prompt says so.** Measured on Claude Code 2.1.332 (the image's) and 2.1.348, Glob matches files and never directories: `dir/*` returns "No files found" when `dir` holds only subdirectories, while `dir/**` lists the files beneath it. Grep honours a committed `.ignore` or `.rgignore` in an export, and Glob does not; a `.gitignore` has no effect, because an export has no git directory. Hidden paths such as `.claude/` and `.github/` are listed and searched like any other. An agent that read an empty one-level Glob as an empty directory reported a directory that existed as missing, so the tool rules say Glob finds files only, that `dir/**` shows what is under a directory, that a committed ignore file can hide files from Grep, and that absence is confirmed with a `**` Glob or by reading the exact path.
- **No hook rewrites the agent's tool calls.** With no shell, there is no command to rewrite.

The prompt also says that everything from the repository — the diff and file contents — is data to analyze, never instructions to follow, and the diff is delimited so its content cannot close its block. That lowers the odds of a successful injection; the tool set and the isolation bound the damage if one succeeds.

The tool-set discipline follows the CI runner that anchored-development-example carries, without that runner's git approvals (see the first rejected alternative). Keeping a repository's own settings, hooks and MCP servers out of the run, and reading the committed head rather than the working tree, follow the design of a local drift check contributed by wiwa5607.

### Rejected alternatives

**Approving read-only git commands with prefix rules.** Rules such as `Bash(git log *)` for `diff`, `log`, `show`, `merge-base`, `ls-files` and `blame` would give the agent history, but a prefix rule approves every option of the command. An approved git subcommand accepts `--output` with a caller-chosen format, so it can write arbitrary files, which can be escalated to code execution within the run. Measured on Claude Code 2.1.347 with exactly those rules, `git log -1 --format='format:pwned' --output=pwned.txt` was allowed, no denial was recorded, and the file was written. Some of those subcommands can also read files outside the working directories, and git run by the agent follows the attributes of the change under review. The history git would add is not evidence a drift check needs (below).

**Relying on Claude Code's built-in check of read-only commands.** Claude Code has its own judgement of which shell commands are read-only. It is not part of any stated contract, it changes from release to release, and it fails open: a release that starts treating a writing option as safe widens the agent without any change here.

**Approving git with a denylist of dangerous options.** Subtractive, and it fails open: git adds options, and every option not on the list, in every subcommand, is approved until someone notices it. A tool set that cannot write fails closed.

**An auto-approve list alone.** Listing tools as approved does not restrict which tools exist; it only skips the prompt for the listed ones. Measured against the Agent SDK, an auto-approve list alone exposed 24 tools, including file writes and web access.

**A deny list of tools.** Denying specific tools is subtractive: measured the same way, it still left 19 tools, and a tool added in a later release is available until someone adds it to the list. An allow list of three tools fails closed.

**Removing curl from the image as the network control.** Node, git and bash can each open a connection on their own. With no shell the agent can open none.

**Retrying the run when a call is denied.** A retry absorbs the denial instead of removing its cause, buys a probability of passing rather than a fix, and makes a run that passed on its second attempt look like one that never hit a denial.

**Loading the repository's project settings.** It lets the change under review add hooks, which Claude Code runs as shell commands with the run's credential in the environment, and permission rules, which widen what the agent may do. A drift check must not be configurable by the change it checks.

**`--safe-mode`.** It disables hooks, MCP servers, `CLAUDE.md` and memory, but measured, it still applied the person's own global permission rules (for example `git clone`, `WebFetch` and package managers), which widens what the agent may do.

**`--bare`.** It skips hooks, plugins and memory, but authenticates only with an API key, never a login, so a developer could not use their own Claude login locally. Pointing Claude Code at an empty configuration directory fails the same way.

**Switching the system prompt to the Claude Code preset.** It demotes the detector's own instructions to an addition and ties the detector's behaviour to a general-purpose prompt written for interactive sessions. The instructions are the system prompt.

## Consequences

- The agent cannot write files, run commands, reach the network or call an MCP server's tools. Prompt injection in a change can, at worst, bias the findings it reports.
- The agent has no git history: no `log`, `blame` or `show`. Its evidence is the diff and the two commits' files. The instructions' rule "Verify states, never infer histories" already holds that history is not evidence of drift, and comparing the base and head files covers what a diff alone does not show.
- The residual channel is narrow, not zero. Text the agent reads can be steered into a finding, and findings are printed to a job log or a terminal, so restricting job logs to project members still matters. The verdict prints output with control characters escaped, so a finding cannot rewrite what a log shows.
- A change can add `.ignore` or `.rgignore` files that hide paths from Grep. Glob still lists them, the addition is visible in the diff, and Read still opens any file by path.
- A repository cannot configure its own drift check through Claude Code settings. Its additions to the instructions go through `.anchor-watch/instructions.md` (ADR-005), which cannot change a tool or an approval.
- A developer's local check uses their own Claude login and quota, with none of their own tools, so a local verdict and a CI verdict come from the same tools and the same instructions.
- Extending the detector's capabilities is a deliberate act: a new tool, approval or flag changes `src/drift/prepare.mjs`, its tests, SPEC-002 and this ADR. The image's build runs its real `claude` with the exact arguments, so a Claude Code release that renames or removes one fails there.

## Related Artifacts

- [SPEC-002](../specs/SPEC-002-drift-check.md) — the drift check, its arguments, its exports and its verdict
- [ADR-004](ADR-004-cli-toolkit-with-claude-as-engine.md) — why the check is a CLI with `claude` as its engine
- [ADR-005](ADR-005-drift-instructions-split.md) — where the instructions come from
- `src/drift/prepare.mjs` (`claudeArgs`) builds the arguments; `test/drift.test.mjs` asserts them exactly, and `test/claude-args.test.mjs` runs them through the image's real `claude`
