---
title: "The pre-commit Hooks Run the Local Plug on the Pushed Commit"
description: "anchor-watch is a pre-commit hook repository with three hooks: index-check and drift-check on pre-push, and index by hand. Each is a script hook that runs the release's own local plug through hooks/anchor-watch-hook, passing the commit pre-commit reports as pushed: --ref to the index check, and --head to the drift check, which gains --head alone to compare that commit with where it left the remote's default branch, as CI does. drift-check is listed by a repository's choice, and recommended. hooks/pre-push runs the hooks once for every pushed ref, for repositories with core.hooksPath and for pushes of several refs. Rejected: docker_image hooks, checking the working tree, checking only what the push adds, computing the merge base in the hook, leaving drift-check unrecommended, and relying on pre-commit's own pre-push hook alone."
status: accepted
tags: [pre-commit, hooks, local-plug, plugs, pre-push, drift-detection, indexes, renovate]
---

# ADR-011: The pre-commit Hooks Run the Local Plug on the Pushed Commit

## Context

A drift check or a stale index found in CI costs a pipeline and a second push. Checking before the push gives the same answer sooner, on any host, and [pre-commit](https://pre-commit.com) is the common way repositories share such checks: a repository lists hooks from a hook repository at a tag, and pre-commit checks that repository out and runs them. The hooks were proposed by wiwa5607, with a `core.hooksPath` pre-push script, multi-ref push handling, the `SKIP=` guidance and their tests. ADR-001 places them here, as one more thin plug at the release's version.

Four facts about pre-commit and git decide the design:

- **A `docker_image` hook gets none of pre-commit's environment.** pre-commit runs it as `docker run --rm -u <uid>:<gid> -v <working directory>:/src:rw,Z --workdir /src <entry>`. The container never sees `PRE_COMMIT_TO_REF`, and only the working directory is mounted, so a linked worktree's git directory, which lives elsewhere, is missing. On an SELinux host, `:Z` also relabels the repository for that one container.
- **On pre-push, pre-commit names the commit being pushed** in `PRE_COMMIT_TO_REF`, and the remote's previous commit, or the parent of the first new commit, in `PRE_COMMIT_FROM_REF`. The working tree can differ from both: a fix can be staged but not committed, and the pushed branch need not be the checked-out one.
- **pre-commit's own pre-push hook checks only the first ref** a push updates, and **`pre-commit install` refuses to run when `core.hooksPath` is set**, as it is in repositories that keep their own git hooks.
- **The local plug already runs anchor-watch on a developer's machine correctly**: the image of its release, the repository and a linked worktree's git directory mounted at their own paths, no network, the developer's own `claude` for the drift check (SPEC-002, "The Local Plug").

## Decision

`.pre-commit-hooks.yaml` lists three hooks, specified in SPEC-003, "The pre-commit Hooks":

| Hook | Stage | Runs |
|---|---|---|
| `index-check` | `pre-push` | `anchor-watch index --check --ref <pushed commit>` |
| `drift-check` | `pre-push` | `anchor-watch drift --head <pushed commit>` |
| `index` | `manual` | `anchor-watch index` |

- **Script hooks that run the local plug.** Each hook's entry is `hooks/anchor-watch-hook <hook>`, which runs `plugin/bin/anchor-watch-local` from the same checkout pre-commit made at the pinned tag. The hooks carry no version of their own: the tag is the version, and the plug of that tag names the image. The script is glue, like the plug: it turns `PRE_COMMIT_TO_REF` into an option and nothing more.
- **The pushed commit, read from git objects.** The index check passes `--ref` (SPEC-001), so a fix that is not committed fails, as it would in CI. The drift check passes `--head`. When pre-commit names no pushed commit, for a push that carries a root commit, the pushed local ref stands in for it. A pushed tag is not checked: its commit was checked on its branch.
- **The whole branch, as CI judges it.** The drift check compares the pushed commit with where it left the remote's default branch, not with what the remote had before the push, so a local pass predicts the CI verdict on the same branch. `anchor-watch drift` gains `--head` alone for this: the local rule with the given commit as the head (SPEC-002, "Choosing the Commits").
- **The drift check is recommended, and costs a Claude run on every push.** pre-commit runs only the hooks a repository lists, so each repository chooses. The documentation lists both pre-push hooks and says what `drift-check` costs, because the check is what catches drift before CI does. A failing hook stops the push; `SKIP=drift-check` skips it once.
- **A large branch is still checked whole.** A diff over 200,000 characters reaches the agent as a file it reads page by page, and only a diff over 750,000, after lock files are summarized, is refused (SPEC-002, "The Ceiling"). A long-lived branch that a byte cap would once have refused, which a developer would then check commit by commit, is checked as CI checks it.
- **`hooks/pre-push` runs the hooks for every pushed ref.** Installed as a repository's git pre-push hook, in `.git/hooks/` or its `core.hooksPath` directory, it runs `pre-commit run --hook-stage pre-push` once per ref with that ref's commits, chosen as pre-commit's own hook chooses them, and fails the push if any ref fails. It names no version, so a copy does not go stale.
- **Renovate moves the `rev`.** Renovate's own `pre-commit` manager reads the `rev` from git tags; the preset overrides that to GitHub releases, which exist only for published releases, as it does for the GitHub Actions. A repository turns the manager on itself, since it then updates every hook the repository lists.

### Rejected: `docker_image` hooks

A `docker_image` hook for the index check needs no script, but the container cannot see `PRE_COMMIT_TO_REF`, so it can only check the working tree; it cannot read a linked worktree's git directory; and it runs with the network and relabels the repository on SELinux hosts. The local plug already solves each of these, and a script hook reaches it.

### Rejected: checking the working tree

An index fixed in the working tree but not committed would pass the hook and fail CI, and pushing a branch other than the checked-out one would check the wrong branch. A pre-push hook judges what is pushed.

### Rejected: checking only what the push adds

`--base PRE_COMMIT_FROM_REF --head PRE_COMMIT_TO_REF` runs the model on less, but its range means different things for a new branch and for an update, it judges a few commits without the rest of the branch they belong to, and its verdict can disagree with CI's on the same branch. A check that predicts CI is worth the larger run. Checking only the newest commits was also how a developer got a long branch under the previous tooling's byte cap; the ceiling above leaves room for such a branch whole.

### Rejected: computing the merge base in the hook script

The script could find the remote's default branch and the merge base itself and pass both `--base` and `--head`. That is the drift check's own commit-choosing logic, repeated in bash; a plug holds no logic (ADR-001). `--head` alone keeps it in the command, where it is tested once.

### Rejected: presenting the drift check as an optional extra

A Claude run on every push, including pushes that only update a draft, is a real cost, and pre-commit leaves the choice to each repository anyway. But the check is the reason to run hooks before a push: drift found locally is fixed before CI runs, without a second push. The documentation recommends it and states the cost, rather than treating it as an extra.

### Rejected: relying on pre-commit's own pre-push hook alone

It checks the first pushed ref and lets the rest through, and it cannot be installed in a repository with `core.hooksPath`. A short script, shipped and tested here, closes both gaps without changing how the hooks themselves run.

## Consequences

- A repository adds the hooks with a `rev:` and no copied files, and Renovate moves the `rev` with every other anchor-watch pin.
- The hooks need Docker, and `drift-check` needs Claude Code at least as new as the image's, the same as the local plug.
- `drift-check` compares with the remote's default branch as `origin` knows it, whichever remote a push goes to, and a repository with no `origin` gets exit 2 on every push until it adds one or skips the hook. In the usual fork workflow, `origin` is the fork and the pull request targets `upstream`: when the fork's default branch has fallen behind `upstream`'s, the comparison takes in every commit `upstream` has added since, and the check judges them as part of the change. Keeping the fork's default branch in step with `upstream` (and `git fetch origin`) keeps the comparison to the branch's own change.
- A branch that is not an Anchored Development tree, such as `gh-pages`, fails both hooks, and is pushed with `SKIP=`. So is a branch whose change is over the drift check's ceiling, which the check asks to split.
- pre-commit sets unstaged changes aside while its pre-push hooks run and restores them after. A Claude run makes that window minutes long, and an edit made in it can be discarded; the documentation says to commit or stash before pushing.
- A push of several refs checks only the first unless `hooks/pre-push` is installed in place of pre-commit's own hook.
- `anchor-watch drift --head <rev>` is new, a minor change to the command (ADR-006).
