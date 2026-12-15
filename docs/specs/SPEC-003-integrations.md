---
title: "Integrations"
description: "Behavioral expectations for the plugs that run anchor-watch where a repository works: the GitLab CI/CD components drift-check (job anchor-watch, anchor-watch drift) and index-check (job index-check, anchor-watch index --check), their stage and image inputs, drift-check's branch_pipelines and skip_renovate inputs, rules (once per change; merge request pipelines only by default), credential and overrides; the GitHub Actions drift-check and index-check, Docker actions running the same commands in pull_request workflows, with fetch-depth: 0 required, a fork's pull request skipped, the job's own checkout trusted for git, Dependabot and required checks; using them from another GitLab instance by mirror or with include: remote and include: cache; the Renovate preset that offers only released versions and updates URLs and image inputs; the version literal every plug carries and scripts/version.sh that keeps it in step with the release tag; and how this repository's own pipeline tests its components. The local plug is specified in SPEC-002."
status: accepted
tags: [integrations, plugs, gitlab, ci-components, catalog, include-remote, github-actions, forks, renovate, versioning, release, local-plug]
---

# Integrations

anchor-watch reaches a repository through plugs: small files that run the anchor-watch image at a pinned version, at the right moment, and hold no logic of their own (ADR-001). Each carries the version as a literal, and a release changes all of them together (ADR-006).

| Plug | Where it runs | Specified in |
|---|---|---|
| `templates/drift-check.yml` | A GitLab pipeline | this spec |
| `templates/index-check.yml` | A GitLab pipeline | this spec |
| `actions/drift-check/action.yml` | A GitHub Actions workflow | this spec |
| `actions/index-check/action.yml` | A GitHub Actions workflow | this spec |
| `bin/anchor-watch-local` | A developer's machine | SPEC-002, "The Local Plug" |

## The GitLab Components

The two files in `templates/` are GitLab CI/CD components. This repository's GitLab mirror, `gitlab.com/boomshadow-dev/anchor-watch`, is a CI/CD Catalog project, and every release publishes them there under the release's version.

| Component | Job | Runs | Needs a credential |
|---|---|---|---|
| `drift-check` | `anchor-watch` | `anchor-watch drift` (SPEC-002) | Yes |
| `index-check` | `index-check` | `anchor-watch index --check` (SPEC-001) | No |

Each defines exactly one job and nothing else: no `workflow:`, no `default:`, no global keywords. A pipeline can include either one, or both.

### Inputs

| Input | Default | Meaning |
|---|---|---|
| `stage` | `test` | The stage the job runs in |
| `image` | `docker.io/boomshadow/anchor-watch:<version>`, the release the component belongs to | The image the job runs in |
| `branch_pipelines` | `false` | `drift-check` only. Whether the job also runs in branch pipelines (Rules, below) |
| `skip_renovate` | `false` | `drift-check` only. Whether the job skips Renovate's branches (Rules, below) |

`image` exists for pulling the same version through a mirror or a Dependency Proxy. The job runs the commands of the version the component was released with, so an image of another version can lack them.

`branch_pipelines` and `skip_renovate` are booleans. A boolean input set inside a larger string is interpolated as the text `true` or `false`, so the component compares each as a quoted string in its rules ([inputs](https://docs.gitlab.com/ci/inputs/#input-types), [troubleshooting](https://docs.gitlab.com/ci/inputs/#yaml-syntax-errors-when-using-inputs-in-rules)). That works the same in a remote include.

A credential is never an input: an input's value is part of the pipeline configuration, which the job log and the project's files show.

### Rules

| Component | Runs in |
|---|---|
| `drift-check` | Every merge request pipeline. With `branch_pipelines: true`, also the branch pipeline of any branch other than the default, until the branch has an open merge request |
| `index-check` | The merge request pipeline of a branch with an open merge request; otherwise the branch pipeline of any branch, the default branch included |

Neither runs in a scheduled pipeline or a tag pipeline.

`drift-check` with `branch_pipelines` at its default, `false`, runs in merge request pipelines only, the usual GitLab convention: a branch is checked once its merge request is open, and each push to it after that. A project with no merge requests, such as a pull mirror of a repository hosted elsewhere, sets `branch_pipelines: true`; with the default it gets no drift check at all. With `true`, a branch's pipelines run the job until a merge request is open, and from then on its merge request pipelines do, so each change is still checked once.

`drift-check` with `skip_renovate: true` never runs for a branch whose name starts with `renovate/`, Renovate's default branch prefix: neither in its merge request pipelines nor, with `branch_pipelines: true`, in its branch pipelines. The default, `false`, checks Renovate's changes like any other. That is what catches a version bump that leaves a document stating the old value (SPEC-002's altitude findings), at the cost of a Claude run for each Renovate update.

| `branch_pipelines` | `skip_renovate` | Merge request pipeline | Branch pipeline, no open merge request | Default branch |
|---|---|---|---|---|
| `false` | `false` | Runs | — | — |
| `false` | `true` | Runs, except for `renovate/` branches | — | — |
| `true` | `false` | Runs | Runs | — |
| `true` | `true` | Runs, except for `renovate/` branches | Runs, except for `renovate/` branches | — |

`drift-check` follows every change on its way to the default branch. It does not deepen the clone or fetch the default branch itself; `anchor-watch drift` does that (SPEC-002, "Choosing the Commits").

`index-check` takes neither input. It needs no credential, and it also runs on the default branch because two changes can each carry a fresh index and still leave a stale one once both are merged, and the default branch is where that shows.

A project whose own `workflow:` rules never create merge request pipelines, while it has merge requests open, runs neither job for a branch with an open merge request. Such a project replaces the job's `rules` with an override (below). A component never sets `workflow:` rules.

### Credential

`drift-check` needs one of:

- `CLAUDE_CODE_OAUTH_TOKEN`, a Claude subscription token from `claude setup-token`;
- `ANTHROPIC_API_KEY`;
- a cloud provider's variables, such as `CLAUDE_CODE_USE_BEDROCK` with the provider's own credentials.

They are CI/CD variables, masked. They are not protected: GitLab gives protected variables only to protected branches and tags, and the job runs for feature branches. A masked, unprotected variable is still readable by anyone who can push a branch whose CI configuration prints or sends it; GitLab's masked and hidden variables keep it out of the UI, and limiting who can push branches limits who can reach it ([CI/CD variable security](https://docs.gitlab.com/ci/variables/#cicd-variable-security)).

### Overrides

Any other keyword is set the way GitLab merges included configuration: a job of the same name after the include, whose keywords merge into the component's. Hashes merge; a list, such as `rules`, or a scalar replaces the component's.

```yaml
include:
  - component: gitlab.com/boomshadow-dev/anchor-watch/drift-check@<version>

anchor-watch:
  allow_failure: true
  tags: [docker]
```

### From Another GitLab Instance

A component can only be included as `include: component:` on the instance that hosts it. Another instance uses the same files in one of two ways:

- **A mirror of this project** on that instance, included as `include: component:` with that instance's project path and a release tag. A component is included by tag, commit or branch without any Catalog release ([component versions](https://docs.gitlab.com/ci/components/#component-versions)); only `~latest` and partial versions need published Catalog versions. The mirror cannot publish to its own Catalog anyway: its tag pipeline needs this project's BuildKit runners and Docker Hub credential. Turn off CI/CD on the mirror so mirrored tags start no pipelines.
- **`include: remote:`** with the file's URL on GitHub, pinned to a release tag, and `include: cache:` so a pipeline does not depend on GitHub being reachable:

  ```yaml
  include:
    - remote: https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/drift-check.yml
      cache: 1 day
      inputs:
        stage: drift-detection
  ```

  `integrity:` may also be given, a hash of the file. It verifies the file on every run, and a Renovate update cannot recompute it, so every update needs the hash changed by hand.

The components use only `spec: inputs`, never component context (`$[[ component.* ]]`) or input functions, so they work as remote includes on GitLab 19.0.

## The GitHub Actions

The two directories in `actions/` are GitHub Actions, used as `boomshadow/anchor-watch/actions/<action>@<version>`. Each is a Docker action that runs the anchor-watch image of the release it belongs to, `docker://docker.io/boomshadow/anchor-watch:<version>`, with the same command as the matching component, in the job's workspace, and sets nothing else (ADR-008).

| Action | Runs | Needs a credential | On a fork's pull request |
|---|---|---|---|
| `drift-check` | `anchor-watch drift` (SPEC-002) | Yes | Skipped with a notice, exit 0 (SPEC-002, "Pull Requests From Forks") |
| `index-check` | `anchor-watch index --check` (SPEC-001) | No | Runs |

Neither takes an input or sets an output: the step's exit code is the result, and the findings or the stale index are in its log. A credential is never an input; the step's environment carries it.

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  anchored-development:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<a version or commit>
        with:
          fetch-depth: 0
      - uses: boomshadow/anchor-watch/actions/index-check@<version>
      - uses: boomshadow/anchor-watch/actions/drift-check@<version>
        env:
          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

- **`fetch-depth: 0` is required** for `drift-check`. It reads the pull request's base and head commits and their history, and fetches nothing itself: in a shallow checkout, `actions/checkout`'s default, it exits 2 and says so. `index-check` reads the working tree and needs no history.
- **The checkout is the workspace.** Both actions run in the job's workspace, `GITHUB_WORKSPACE`. A repository checked out into a subdirectory, with `actions/checkout`'s `path:`, is not supported.
- **Events.** `drift-check` checks a `pull_request` event and exits 2 on any other, `pull_request_target` and a merge queue's `merge_group` included (SPEC-002, "Choosing the Commits"). `index-check` runs on any event.
- **The credential** is `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`, from a repository or organization secret, in the step's `env:`. Anyone who can change a workflow in the repository can read the secrets its workflows use.
- **Forks.** GitHub runs a fork's pull request without the repository's secrets, unless a private repository is set to send them to workflows from fork pull requests. With that setting on, the fork's own version of the workflow runs with the secrets, and the skip protects nothing: never use `drift-check` in a repository with that setting on.
- **Dependabot.** Dependabot's pull requests come from the repository itself but get Dependabot secrets, not Actions secrets. Storing the credential as a Dependabot secret of the same name checks them, which is what catches a version bump that leaves a document stating the old value. Without it, `drift-check` has no credential on those pull requests and exits 2; to skip them instead, give the step `if: github.actor != 'dependabot[bot]'`.
- **Required checks.** A skipped fork's pull request succeeds, so a branch protection rule that requires the `drift-check` job is satisfied without a check having run. Before merging a fork's change, a maintainer brings it into a branch of the repository, where it is checked.
- **Git and the workspace.** GitHub runs a Docker action as root over a workspace owned by the runner's user, and git refuses a repository another user owns. The image trusts that one directory, the job's own checkout, and nothing else (SPEC-001; ADR-008). The actions set no environment, so nothing in a workflow's own environment changes that.
- **Workflow commands.** `drift-check`'s verdict is printed between stop-commands markers, so text in a finding cannot run a workflow command (SPEC-002, "The Verdict").
- **Pinning.** Each action is used at a release tag, which names the action files and, through them, the image of that release. Release tags are immutable on GitHub and on Docker Hub (ADR-006). A pin by commit names the commit a release tag points at, never a branch's.

## The Renovate Preset

`default.json` is a Renovate preset for repositories that use the components or the GitHub Actions. A repository extends it as `github>boomshadow/anchor-watch#<version>`, and Renovate's preset manager proposes newer versions of that reference from this repository's tags. It:

- **Offers only released component versions.** Renovate's `gitlabci` manager reads `include: component:` versions from git tags, and a tag exists before its release does: one whose preflight or scans failed stays a tag, with no image. The preset reads this project's component versions from its GitLab releases instead, which exist only once the image is published (ADR-006).
- **Offers only released GitHub Action versions.** Renovate's `github-actions` manager reads `uses: boomshadow/anchor-watch/actions/<action>@<version>` versions from git tags too; the preset reads them from this repository's GitHub releases, which follow the GitLab releases.
- **Updates remote includes**, in `.gitlab-ci*.yml` files and YAML files under `.gitlab/`. A custom manager finds `https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/` and proposes newer versions from this repository's GitHub releases, which are copies of the GitLab releases.
- **Updates the `image` input**, in the same files. A custom manager finds an `image:` value inside an include's `inputs:` that names `boomshadow/anchor-watch:<version>` under any registry or proxy prefix, and proposes the same versions. A job's own `image:` is left to Renovate's `gitlabci` manager.
- **Groups them**, so a component, an action, a URL and an image input move in one update.

Renovate looks GitHub releases and `github>` presets up on github.com wherever it runs, so a Renovate instance outside GitHub needs a github.com token for both, or it is rate-limited.

## Version Literals

Every plug names the image as `docker.io/boomshadow/anchor-watch:<version>`, written out as a literal, because a consumer fetches a plug by tag and can look nothing else up. `scripts/version.sh` keeps those literals in step. It lists the plugs in one place, and runs under POSIX `sh`.

| Command | Exit codes |
|---|---|
| `scripts/version.sh check` | 0 every plug names the same version, and `release-notes/<that version>.md` holds more than whitespace; 1 otherwise, or when another tracked file carries a literal; 2 usage, a listed plug missing, or no git work tree |
| `scripts/version.sh check --tag <tag>` | As `check`, and 1 also when the plugs name another version than `<tag>`, or `<tag>` is not a semantic version that can be a Docker tag; an empty `<tag>` is a usage error |
| `scripts/version.sh set <version>` | Rewrites every plug's literal to `<version>`, keeping each file's mode, then checks, so it exits 1 until the new version's release notes exist; 2 when `<version>` is not a semantic version that can be a Docker tag, and nothing is rewritten |

A semantic version here has no build metadata (`+…`), which a Docker tag cannot hold.

Each plug is listed with the line that uses its literal: a template's `image` default, an action's `image`, the local plug's image assignment. That line must carry the version exactly once, and any other literal in the plug, such as one in a comment, must agree with it.

No other tracked file may carry a literal, so prose names a version as `<version>` and a release changes only the plugs. `release-notes/` records past versions and `test/` builds its own, so neither is scanned.

Between releases the plugs name the last release, whose notes exist. A release pull request sets the new version, and its checks fail until it adds that version's notes. This repository's own Renovate configuration leaves the actions' image lines alone: they are version literals, moved only by `scripts/version.sh`, and a digest pin there would fail its check.

This repository's pipeline runs `check` on every branch, and `check --tag` as the first job of every tag pipeline, ahead of any build. A tag the plugs do not name, or a tag without release notes, builds, scans and publishes nothing.

## This Repository's Own Pipeline

This repository's changes are drift-checked by the last released `drift-check` component, included at its version like in any consuming repository, with `branch_pipelines: true` because the GitLab project is a pull mirror with no merge requests (ADR-007). Its job runs in branch pipelines on every branch but the default, after the build and the component test, and never in tag or scheduled pipelines.

The branch's own templates are tested in a child pipeline, `ci/component-test.yml`, which a `component-test` job triggers in branch pipelines. The child includes both components at the commit under test, with `$CI_SERVER_FQDN/$CI_PROJECT_PATH/<component>@$CI_COMMIT_SHA`, so a template that does not interpolate fails the child pipeline's creation, and with it the `component-test` job. In branch pipelines, the build pushes the commit's runtime image to the project's own registry as `dev:<short sha>`, and the child's `index-check` job runs in that image against this repository's own indexes. The child's `drift-check` job never runs: a change is never judged by the drift check it changes.

## Related Artifacts

- ADR-001 — one versioned product, delivered through thin plugs
- ADR-006 — the release model: one version, tag pins, publishing
- ADR-007 — this repository's changes are checked by its last release
- ADR-008 — the GitHub Actions: Docker actions, forks skipped, nothing fetched, the job's own checkout trusted for git
- SPEC-001 — `anchor-watch index`, which `index-check` runs
- SPEC-002 — `anchor-watch drift`, which `drift-check` runs, and the local plug
- Tests live in `test/version.test.mjs`: `scripts/version.sh` (check, check --tag, set, usage, the line in use, tracked files only, release notes), and the shipped plugs: one version across them, each template's shape (inputs, a single job, no component context or input functions, no credential input) and rules (never scheduled; once per change, with an open merge request in its merge request pipeline), and each action's shape (a Docker action running the release's image with the component's command, no inputs, no environment). `test/drift.test.mjs` covers the fork skip, the refusal of a shallow GitHub checkout and the stop-commands markers; `test/index.test.mjs` covers trusting only the GitHub job's own workspace. The `component-test` job's child pipeline runs the branch's `index-check` against this repository.
