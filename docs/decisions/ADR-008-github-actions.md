---
title: "GitHub Actions: Two Docker Actions That Skip Forks and Trust Only the Job's Own Checkout"
description: "Repositories on GitHub run anchor-watch through two Docker actions in actions/, drift-check and index-check, which run the release's published image with the same commands as the GitLab components and take no inputs: the credential comes from the step's environment. drift-check skips a pull request from a fork, in the image's own one-shot, because GitHub withholds secrets from it and the check never runs a fork's change with the repository's credential; index-check needs no secret and runs on forks. GitHub runs a Docker action as root over a workspace the runner's user owns, so drift-check marks /github/workspace, the job's own checkout, safe for git in its container through git's command-scope environment, and nothing else. The actions are pinned by release tag and offered by Renovate from GitHub releases. Rejected: a composite action that installs tools on the runner, a JavaScript action, serving pull_request_target, an input that opts into running forks, an action at the repository root, and running the action as the workspace's owner."
status: accepted
tags: [github-actions, plugs, docker-action, forks, secrets, safe-directory, pinning, renovate, drift-detection, index-generation]
---

# ADR-008: GitHub Actions: Two Docker Actions That Skip Forks and Trust Only the Job's Own Checkout

## Context

anchor-watch reaches a repository through thin plugs that run its image at a pinned version (ADR-001). GitLab pipelines have the two components; a repository hosted on GitHub that runs its CI there has had nothing. This project's own CI runs on GitLab, from a pull mirror, and stays there: the actions are for other repositories.

A GitHub pull request can come from a fork, and the fork's author controls the change. GitHub gives a `pull_request` workflow for a fork's pull request none of the base repository's secrets. A `pull_request_target` workflow does get them, on the fork's change, which is the case the drift check exists never to serve (ADR-003).

GitHub runs a Docker action's container as root, with the job's workspace mounted at `/github/workspace` and set as the working directory. The runner's own user owns that checkout, so git, run as root inside the container, refuses it as a repository owned by another user. A Docker action cannot choose the user its container runs as. SPEC-001 refuses to weaken git's ownership check for `anchor-watch index --check --ref` on a developer's machine, where a repository owned by another user can be another person's.

By default `actions/checkout` fetches a pull request's merge commit one commit deep, so neither the pull request's base commit nor its head commit is in the clone.

wiwa5607 proposed a composite action that ran the index check with tools installed on the runner.

## Decision

- **Two Docker actions mirror the two components.** `actions/drift-check/action.yml` runs `anchor-watch drift`, and `actions/index-check/action.yml` runs `anchor-watch index --check`, each in `docker://docker.io/boomshadow/anchor-watch:<version>`, the image of the release the action belongs to. A repository uses them as `boomshadow/anchor-watch/actions/<action>@<version>`. They hold no logic: the commands, and everything they decide, are the image's, identical to what the components run.
- **They take no inputs and set no outputs.** The step's exit code is the result, and the step's log has the findings. The credential, `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` from a secret, is set in the step's `env:`, never as an input.
- **A fork's pull request is skipped by the image.** In a `pull_request` event whose head repository is not its base repository, `anchor-watch drift` prints why as a workflow notice and exits 0 before preparing anything (SPEC-002, "Pull Requests From Forks"). The rule lives in the image's one-shot rather than in the action, so there is one implementation, tested with the rest of the drift check. `index-check` needs no secret and runs on forks. `pull_request_target` stays refused (SPEC-002).
- **Only the job's own checkout is trusted.** `drift-check` sets git's `safe.directory` to `/github/workspace` in its container's environment, through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0` and `GIT_CONFIG_VALUE_0`, which git reads in its command scope, where it honours `safe.directory`. Nothing else is marked safe, and the image's code is unchanged: a repository another user owns is still refused everywhere else, with the explanation SPEC-001 gives. This differs from a developer's machine because the workspace is not another person's repository: it is the checkout this job made, its git configuration written by this job's own `actions/checkout` step, owned by the runner only because GitHub mounts it into a root container. A change under review cannot reach `.git/config`, which is not part of a commit; whoever can change the workflow can already run anything in the job. `index-check` reads the working tree and runs no git, so it sets nothing.
- **History is fetched when missing.** The documented workflow checks out with `fetch-depth: 0`. Without it, `anchor-watch drift` deepens the clone and fetches the pull request's base and head commits from `origin` by id, which GitHub serves for any commit reachable from its refs, with the credentials `actions/checkout` keeps in the repository's configuration.
- **The pin is the release tag** (ADR-006). The tag names the action files of that release, and they name the image of that release. Renovate's preset reads the actions' versions from GitHub releases rather than tags, so a tag whose release failed is never offered, as for the components. Each action's `image` line is a version literal that `scripts/version.sh` keeps in step with the other plugs.
- **They are tested without GitHub Actions.** The image's tests cover the fork skip, the fetch from a one-commit-deep checkout of a merge commit, and each action file's shape. No workflow in this repository runs them.

The composite index-check action proposed by wiwa5607 is superseded by `index-check`, which runs the same check as the GitLab component, from the image, with nothing installed on the runner.

### Rejected: a composite action that installs tools on the runner

Installing Node, Python or a YAML library on the runner, then running scripts from the action's repository, is a second implementation of what the image does, with its own versions to pin and drift. A Docker action runs the published image: the same bytes the GitLab components run, scanned before publishing.

### Rejected: a JavaScript action

A JavaScript action runs on the runner's Node with a bundled copy of its dependencies, committed to the repository. The logic would live in the action, not the image, and the bundle would be one more artifact to build, review and keep current.

### Rejected: serving `pull_request_target`

It runs with the base repository's secrets on the fork's change. A drift check reads text the change controls; with a credential in reach, that is the one combination the read-only tool set's threat model excludes.

### Rejected: an input that opts into running forks

On a public repository GitHub never gives a fork's pull request the secrets, so opting in would only turn a clear skip into a failed run. On a private repository set to send secrets to forks' workflows, it would run untrusted changes with the credential. A project that trusts a fork's change pushes it to a branch of its own and opens the pull request from there.

### Rejected: an action at the repository root

The root holds the image's build, and one root action could serve only one of the two checks. Subdirectories named after the components keep the two plugs parallel. The GitHub Marketplace, which wants a single action at the root, is not a goal.

### Rejected: running the action as the workspace's owner

A Docker action's container always runs as root; the action cannot choose another user. A job-level container could, but then the action would not be a plug a step adds: every workflow would have to restructure its job around the image.

## Consequences

- A repository on GitHub adopts anchor-watch with two `uses:` lines and a secret, and moves with each release through Renovate.
- A fork's pull request is never drift-checked by the action; it shows a notice saying why. Checking one means bringing the change into a branch of the repository, a deliberate step by someone with write access.
- The credential is as safe as the repository's write access: anyone who can change a workflow can read the secrets it uses. The README says so.
- `safe.directory` is set for `/github/workspace` inside the action's container only. Anything else that runs git as another user still gets git's refusal and the image's explanation.
- No workflow in this repository runs the actions, so a GitHub change to how Docker actions run surfaces in a consumer's job first.

## Related Artifacts

- [SPEC-003](../specs/SPEC-003-integrations.md) — the actions, their use and the Renovate preset
- [SPEC-002](../specs/SPEC-002-drift-check.md) — choosing the commits in a GitHub pull request, and skipping a fork's
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product delivered through thin plugs
- [ADR-003](ADR-003-read-only-drift-detector-tools.md) — the threat model forks fall under
- [ADR-006](ADR-006-release-model.md) — the release model and tag pins
- `actions/drift-check/action.yml`, `actions/index-check/action.yml`; `src/drift/range.mjs` (`forkSkip`) and `src/drift/run.mjs`
