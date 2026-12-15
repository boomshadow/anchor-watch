---
title: "GitHub Actions: Two Docker Actions That Skip Forks, Fetch Nothing and Trust Only the Job's Own Checkout"
description: "Repositories on GitHub run anchor-watch through two Docker actions in actions/, drift-check and index-check, which run the release's published image with the same commands as the GitLab components, take no inputs and set no environment; the credential comes from the step's environment. drift-check skips a pull request from a fork, in the image's own one-shot, because the check never runs a fork's change with the repository's credential; index-check needs no secret and runs on forks. In GitHub mode the check writes nothing to the checkout's git directory, which the runner's user owns: a shallow checkout exits 2 and fetch-depth: 0 is required. The image's git wrapper trusts the job's own workspace, the directory GITHUB_WORKSPACE names, on git's command line, and nothing else. The verdict's output sits between per-run stop-commands markers. The actions are pinned by release tag and offered by Renovate from GitHub releases. Rejected: a composite action that installs tools on the runner, a JavaScript action, serving pull_request_target, an input that opts into running forks, an action at the repository root, running the action as the workspace's owner, fetching missing commits, and setting safe.directory through the action's environment."
status: accepted
tags: [github-actions, plugs, docker-action, forks, secrets, safe-directory, workflow-commands, pinning, renovate, drift-detection, index-generation]
---

# ADR-008: GitHub Actions: Two Docker Actions That Skip Forks, Fetch Nothing and Trust Only the Job's Own Checkout

## Context

anchor-watch reaches a repository through thin plugs that run its image at a pinned version (ADR-001). A repository hosted on GitHub that runs its CI there needs a plug of its own, as GitLab pipelines have the components. This project's own CI runs on GitLab, from a pull mirror, and stays there: the actions are for other repositories.

A GitHub pull request can come from a fork, and the fork's author controls the change. A `pull_request` workflow for a fork's pull request runs without the base repository's secrets, unless a private repository is set to send secrets to workflows from fork pull requests, in which case the fork's own version of the workflow runs with them. A `pull_request_target` workflow runs with the secrets on the fork's change. Both are the case the drift check exists never to serve (ADR-003).

GitHub runs a Docker action's container as root, with the job's workspace mounted at `/github/workspace` and set as the working directory. The runner's own user owns that checkout, so git, run as root inside the container, refuses it as a repository owned by another user, and anything the container writes there stays owned by root after the job, where a persistent runner's own user cannot remove it. A Docker action cannot choose the user its container runs as. An action's `runs.env` adds a variable only when the workflow has not set it already. SPEC-001 refuses to weaken git's ownership check on a developer's machine, where a repository owned by another user can be another person's.

By default `actions/checkout` fetches a pull request's merge commit one commit deep, so neither the pull request's base commit nor its head commit is in the clone.

GitHub reads a line of a step's output that starts with `::` as a workflow command, and a finding is text the model wrote about text the change controls.

wiwa5607 proposed a composite action that ran the index check with tools installed on the runner.

## Decision

- **Two Docker actions mirror the two components.** `actions/drift-check/action.yml` runs `anchor-watch drift`, and `actions/index-check/action.yml` runs `anchor-watch index --check`, each in `docker://docker.io/boomshadow/anchor-watch:<version>`, the image of the release the action belongs to. A repository uses them as `boomshadow/anchor-watch/actions/<action>@<version>`. They hold no logic: the commands, and everything they decide, are the image's, identical to what the components run.
- **They take no inputs, set no outputs and set no environment.** The step's exit code is the result, and the step's log has the findings. The credential, `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` from a secret, is set in the step's `env:`, never as an input.
- **A fork's pull request is skipped by the image.** In a `pull_request` event whose head repository is not its base repository, `anchor-watch drift` prints why as a workflow notice and exits 0 before preparing anything (SPEC-002, "Pull Requests From Forks"). The rule lives in the image's one-shot rather than in the action, so there is one implementation, tested with the rest of the drift check. `index-check` needs no secret and runs on forks. `pull_request_target` stays refused (SPEC-002). The README says never to use `drift-check` in a repository that sends secrets to fork pull requests, where the skip would protect nothing.
- **The checkout's git directory is never written.** In GitHub mode `anchor-watch drift` fetches nothing. A shallow clone, or one without the pull request's base or head commit, exits 2 and says to check out with `fetch-depth: 0`, which the workflow then requires.
- **Only the job's own checkout is trusted.** The image's git wrapper adds `-c safe.directory=<path>` to its own git calls when `GITHUB_ACTIONS` is `true` and the repository is the directory `GITHUB_WORKSPACE` names, compared by real path (SPEC-001). Git honours `safe.directory` given on its command line, and a repository's own configuration cannot set it. Everywhere else git's refusal stands, explained: in GitHub Actions the explanation says that a checkout anywhere else, such as into a subdirectory, is not supported. This differs from a developer's machine because the workspace is not another person's repository: it is the checkout this job made, owned by the runner only because GitHub mounts it into a root container. A change under review cannot reach `.git/config`, which is not part of a commit, and whoever can change the workflow can already run anything in the job. Because the rule is in the image rather than the action's environment, nothing a workflow sets can drop or change it.
- **The verdict cannot issue workflow commands.** In GitHub Actions, everything the verdict prints for a run, errors included, goes to standard output between `::stop-commands::<token>` and `::<token>::`, with a token drawn at random for each run (SPEC-002, "The Verdict"). One stream keeps the order: GitHub reads commands from standard error too, and the two streams can reach the log in either order.
- **The pin is the release tag** (ADR-006). The tag names the action files of that release, and they name the image of that release. Renovate's preset reads the actions' versions from GitHub releases rather than tags, so a tag whose release failed is never offered, as for the components. Each action's `image` line is a version literal that `scripts/version.sh` keeps in step with the other plugs, and this repository's own Renovate configuration leaves those lines alone.
- **They are tested without GitHub Actions.** The image's tests cover the fork skip, the refusal of a shallow checkout with nothing written to it, trusting only the job's own workspace, the stop-commands markers and each action file's shape. No workflow in this repository runs them.

The composite index-check action proposed by wiwa5607 is superseded by `index-check`, which runs the same check as the GitLab component, from the image, with nothing installed on the runner.

### Rejected: a composite action that installs tools on the runner

Installing Node, Python or a YAML library on the runner, then running scripts from the action's repository, is a second implementation of what the image does, with its own versions to pin and drift. A Docker action runs the published image: the same bytes the GitLab components run, scanned before publishing.

### Rejected: a JavaScript action

A JavaScript action runs on the runner's Node with a bundled copy of its dependencies, committed to the repository. The logic would live in the action, not the image, and the bundle would be one more artifact to build, review and keep current.

### Rejected: serving `pull_request_target`

It runs with the base repository's secrets on the fork's change. A drift check reads text the change controls; with a credential in reach, that is the one combination the read-only tool set's threat model excludes.

### Rejected: an input that opts into running forks

On a public repository a fork's pull request never gets the secrets, so opting in would only turn a clear skip into a failed run. On a private repository set to send secrets to forks' workflows, it would run untrusted changes with the credential. A project that trusts a fork's change pushes it to a branch of its own and opens the pull request from there.

### Rejected: an action at the repository root

The root holds the image's build, and one root action could serve only one of the two checks. Subdirectories named after the components keep the two plugs parallel. The GitHub Marketplace, which wants a single action at the root, is not a goal.

### Rejected: running the action as the workspace's owner

A Docker action's container always runs as root; the action cannot choose another user. A job-level container could, but then the action would not be a plug a step adds: every workflow would have to restructure its job around the image.

### Rejected: fetching missing commits

Deepening the clone and fetching the pull request's commits from `origin` would let the action work with `actions/checkout`'s default. But the container is root and the git directory is the runner's: the fetch leaves root-owned files there, which break the next `git fetch` as the runner's user and which a persistent runner cannot clean up. `fetch-depth: 0` costs one line in the workflow.

### Rejected: setting `safe.directory` through the action's environment

`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0` and `GIT_CONFIG_VALUE_0` in the action's `runs.env` would put the setting in git's command scope too. But GitHub adds an action's `runs.env` variable only when the workflow has not set it, so a workflow's own `GIT_CONFIG_*` would drop or garble it. In the image's git wrapper, the setting does not depend on anything a workflow sets.

## Consequences

- A repository on GitHub adopts anchor-watch with two `uses:` lines, `fetch-depth: 0` and a secret, and moves with each release through Renovate.
- A fork's pull request is never drift-checked by the action; it shows a notice saying why. A required `drift-check` job is satisfied by the skip, so checking a fork's change means bringing it into a branch of the repository, a deliberate step by someone with write access.
- Dependabot's pull requests get Dependabot secrets, not Actions secrets: they are checked when the credential is also stored as a Dependabot secret, and otherwise exit 2 unless the workflow skips them.
- The credential is as safe as the repository's write access: anyone who can change a workflow can read the secrets it uses. The README says so.
- The image trusts `GITHUB_WORKSPACE` for git only in GitHub Actions and only for that directory. Anything else that runs git as another user still gets git's refusal and the image's explanation.
- No workflow in this repository runs the actions, so a GitHub change to how Docker actions run surfaces in a consumer's job first.

## Related Artifacts

- [SPEC-003](../specs/SPEC-003-integrations.md) — the actions, their use and the Renovate preset
- [SPEC-002](../specs/SPEC-002-drift-check.md) — choosing the commits in a GitHub pull request, skipping a fork's, and the verdict's stop-commands markers
- [SPEC-001](../specs/SPEC-001-index-generation.md) — the ownership rule and its GitHub Actions exception
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product delivered through thin plugs
- [ADR-003](ADR-003-read-only-drift-detector-tools.md) — the threat model forks fall under
- [ADR-006](ADR-006-release-model.md) — the release model and tag pins
- `actions/drift-check/action.yml`, `actions/index-check/action.yml`; `src/git.mjs` (`inGithubWorkspace`), `src/drift/range.mjs` (`forkSkip`), `src/drift/run.mjs` and `src/drift/verdict.mjs`
