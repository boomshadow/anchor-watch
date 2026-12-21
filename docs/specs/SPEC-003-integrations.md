---
title: "Integrations"
description: "Behavioral expectations for the plugs that run anchor-watch where a repository works: the GitLab CI/CD components drift-check (job anchor-watch, anchor-watch drift) and index-check (job index-check, anchor-watch index --check), their stage and image inputs, drift-check's branch_pipelines and skip_renovate inputs, rules (once per change; merge request pipelines only by default), credentials, stored or supplied by the runner its tags choose, and overrides; the GitHub Actions drift-check and index-check, Docker actions running the same commands in pull_request workflows, with fetch-depth: 0 required, a fork's pull request skipped, the job's own checkout trusted for git, Dependabot and required checks; using them from another GitLab instance by mirror or with include: remote and include: cache; the Claude Code plugin anchored-development and its marketplace anchor-watch, with the spec, adr and drift-check skills run through the plugin's own local plug, and how a user or a repository enables it at a pinned version; the pre-commit hooks index-check, drift-check and index, which run the release's local plug through hooks/anchor-watch-hook on the pushed commit, and hooks/pre-push, which runs them for every pushed ref; the Renovate preset that offers only released versions and updates URLs, image inputs and a pinned plugin marketplace, and offers Renovate's pre-commit manager only released hook versions; the version literal every plug carries and scripts/version.sh that keeps it in step with the release tag; and how this repository's own pipeline tests its components. The local plug is specified in SPEC-002."
status: accepted
tags: [integrations, plugs, gitlab, ci-components, catalog, include-remote, github-actions, forks, renovate, versioning, release, local-plug, claude-code, plugin, marketplace, skills, pre-commit]
---

# Integrations

anchor-watch reaches a repository through plugs: small files that run the anchor-watch image at a pinned version, at the right moment, and hold no logic of their own (ADR-001). Each carries the version as a literal, and a release changes all of them together (ADR-006).

| Plug | Where it runs | Specified in |
|---|---|---|
| `templates/drift-check.yml` | A GitLab pipeline | this spec |
| `templates/index-check.yml` | A GitLab pipeline | this spec |
| `actions/drift-check/action.yml` | A GitHub Actions workflow | this spec |
| `actions/index-check/action.yml` | A GitHub Actions workflow | this spec |
| `plugin/bin/anchor-watch-local`, linked as `bin/anchor-watch-local` | A developer's machine | SPEC-002, "The Local Plug" |
| `plugin/` (the Claude Code plugin) | A developer's Claude Code session | this spec |
| `.pre-commit-hooks.yaml`, with `hooks/anchor-watch-hook` and `hooks/pre-push` | A developer's `git push` | this spec |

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

`drift-check` runs Claude Code with the job's environment (SPEC-002), and needs one of:

- `CLAUDE_CODE_OAUTH_TOKEN`, a Claude subscription token from `claude setup-token`;
- `ANTHROPIC_API_KEY`;
- a cloud provider's variables, such as `CLAUDE_CODE_USE_BEDROCK`, `AWS_REGION` and `ANTHROPIC_MODEL`, with the provider's own credentials: stored, or supplied by the runner through the provider's credential chain, such as EKS Pod Identity or IRSA.

A provider's settings that are not secrets can be plain job `variables:`, set in an override (below). Credentials the runner supplies reach only jobs that run on it, so for them the job's `tags:`, also set in an override, choose the credentials; on any other runner the job has none and exits 2.

A stored credential is a CI/CD variable, masked. It is not protected: GitLab gives protected variables only to protected branches and tags, and the job runs for feature branches. A masked, unprotected variable is still readable by anyone who can push a branch whose CI configuration prints or sends it; GitLab's masked and hidden variables keep it out of the UI, and limiting who can push branches limits who can reach it ([CI/CD variable security](https://docs.gitlab.com/ci/variables/#cicd-variable-security)).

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

## The Claude Code Plugin

The repository is a Claude Code plugin marketplace named `anchor-watch` (`.claude-plugin/marketplace.json` at its root). It lists one plugin, `anchored-development`, whose files are `plugin/`. Claude Code copies only a plugin's own directory into its plugin cache, so everything the plugin runs is inside `plugin/`, including the local plug, `plugin/bin/anchor-watch-local`; `bin/anchor-watch-local` at the repository root is a link to it (ADR-009).

The marketplace's entry fetches the plugin with a `git-subdir` source: this repository's `plugin/` directory at the release tag (`ref`), which every release sets to its own version. So the plugin a user installs is always a released one, whichever ref they added the marketplace at, including none: a marketplace added from the default branch lists unreleased skills but installs the plugin of the release named in that entry.

### Skills

The plugin's skills are written in the Agent Skills format: their frontmatter uses only the fields that format defines (`name`, `description`, `license`, `compatibility`, `metadata` and `allowed-tools`), so they also load outside Claude Code.

| Skill | What it does |
|---|---|
| `spec` | The spec lifecycle (create, update, delete) under the rules of the repository's own SPEC-000, and regenerating or checking both indexes |
| `adr` | The same for ADRs |
| `drift-check` | Runs `anchor-watch drift` exactly as CI does, after a commit and with no prompt, reports what it finds, and, when asked, reconciles the findings that are safe to fix, stopping at those that are not |

Each skill runs anchor-watch through the plugin's own plug, as `"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" <command>`. Claude Code substitutes the plugin's installed path, so the plug that runs is the one released with the plugin, whatever else is on the user's `PATH`. Each skill's `allowed-tools` pre-approves exactly the plug commands it runs, one rule per command with a trailing ` *`, which also matches the command with no arguments: `index` for `spec` and `adr`, and `drift` and `index` for `drift-check`. The skills tell Claude to run the command on its own, since a command with anything chained onto it is not pre-approved. A plugin installed under a path that contains spaces or quotes may not match its rules, and the user is then asked before the command runs. While the plugin is enabled, `plugin/bin/` is also on the `PATH` of Claude Code's shell, after the user's own entries.

The skills hold the framework's writing conventions. A repository's own conventions live in its `AGENTS.md` (or `CLAUDE.md`), which the skills read and which win where the two differ. The plugin carries no `package.json`, so installing it runs no dependency install.

### Enabling It

A user adds the marketplace at a release and installs the plugin:

```sh
claude plugin marketplace add boomshadow/anchor-watch#<version>
claude plugin install anchored-development@anchor-watch
```

A repository enables it for everyone who works in it, pinned to a release, in its committed `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "anchor-watch": {
      "source": { "source": "github", "repo": "boomshadow/anchor-watch", "ref": "<version>" }
    }
  },
  "enabledPlugins": { "anchored-development@anchor-watch": true }
}
```

Claude Code honours a repository's marketplace and plugin settings only after the developer accepts the folder's workspace trust dialog. A plugin enabled only in project settings loads once each developer has installed it, with `claude plugin install anchored-development@anchor-watch --scope project`.

The plugin's `version` in `plugin/.claude-plugin/plugin.json` is the release version. Claude Code keeps an installed copy until that version changes, so a marketplace pinned to a release stays on that release's plugin, and moving the pin to a newer release brings the newer plugin with `claude plugin update`.

Claude Code registers one marketplace per name for a user. Repositories that pin `anchor-watch` to different releases share that registration, so which release a session's plugin comes from follows the pin Claude Code registered last. Keeping repositories on the same release, which the Renovate preset does as it moves each pin, avoids that.

## The pre-commit Hooks

The repository is a [pre-commit](https://pre-commit.com) hook repository: `.pre-commit-hooks.yaml` at its root lists three hooks, and a repository uses them by naming this repository and a release tag in its `.pre-commit-config.yaml`. pre-commit checks out this repository at that tag, so the hooks run the plugs of that release (ADR-011).

```yaml
repos:
  - repo: https://github.com/boomshadow/anchor-watch
    rev: <version>
    hooks:
      - id: index-check
      - id: drift-check   # recommended: a Claude run on every push
```

| Hook | Stage | Runs |
|---|---|---|
| `index-check` | `pre-push` | `anchor-watch index --check --ref <the pushed commit>` (SPEC-001) |
| `drift-check` | `pre-push` | `anchor-watch drift --head <the pushed commit>` (SPEC-002, "Choosing the Commits") |
| `index` | `manual` | `anchor-watch index`, which rewrites both indexes in the working tree |

- **Every hook runs the local plug.** Each is a `script` hook whose entry is `hooks/anchor-watch-hook <hook>`, and that script runs `plugin/bin/anchor-watch-local` from the same checkout, so the image is the one the release's local plug names, the repository and a linked worktree's git directory are mounted at their own paths, and the container has no network (SPEC-002, "The Local Plug"). The hooks need what the local plug needs: Docker, and for `drift-check` the developer's own `claude`. None is a `docker_image` hook: pre-commit gives a `docker_image` hook's container none of its environment, so it could not know the pushed commit, and mounts only the working directory, which a linked worktree's git directory is outside of.
- **The pushed commit, not the working tree.** pre-commit names the commit being pushed in `PRE_COMMIT_TO_REF`; the script passes it as `--ref` to the index check and as `--head` to the drift check. For a push that carries a root commit, such as a first push or a push to a remote with no remote-tracking refs, pre-commit sets no `PRE_COMMIT_TO_REF`, and the script uses the pushed local ref, `PRE_COMMIT_LOCAL_BRANCH`, instead. A fix that is edited or staged but not committed is not what is pushed, and does not pass. Pushing a branch other than the checked-out one checks that branch. With neither variable, as in `pre-commit run` by hand, `index-check` reads the working tree and `drift-check` checks `HEAD`.
- **Tags are not checked.** A push to `refs/tags/…` (`PRE_COMMIT_REMOTE_BRANCH`) passes with a notice and runs nothing: a tag names a commit already checked on its branch, and an old tag can predate the repository's specs.
- **The whole branch, as CI checks it.** `drift-check` compares the pushed commit with where it left the remote's default branch, `origin/HEAD` or `origin/main`, whatever the push already sent before and whichever remote it is pushed to. A pass predicts the CI check of the same branch, and every push costs a Claude run of the branch's whole change; a change over the drift check's ceiling exits 2 and asks to be split (SPEC-002, "The Ceiling"). It needs an `origin` remote with one of those refs: without one, and for a branch with no common history with it, it exits 2 and stops the push. In a fork, where `origin` is the fork and `upstream` the repository a pull request targets, a fork default branch that has fallen behind `upstream`'s brings `upstream`'s later commits into the comparison; keeping it in step keeps the check to the branch's own change.
- **Both pre-push hooks are recommended.** pre-commit runs only the hooks a repository lists, so each repository chooses. `index-check` needs no credential and no model. `drift-check` costs a Claude run on every push, and catches drift before CI does. `SKIP=drift-check git push` skips it once, and `git push --no-verify` skips every hook.
- **Exit codes** are the local plug's: 0 passes the push; 1 (drift, or a stale index) and 2 (no verdict, such as Docker not running) stop it. A branch that is not an Anchored Development tree, such as an orphan `gh-pages` branch with no `docs/specs`, also exits 2; push it with `SKIP=index-check,drift-check`.
- **pre-commit stashes unstaged changes for the whole run.** On pre-push, pre-commit sets the working tree's unstaged changes aside and restores them when its hooks finish, which with `drift-check` can take minutes. An edit made to the working tree in that time can conflict with the restore, and pre-commit then discards it. The hooks read only git objects, so commit or stash before pushing, and don't edit while a push runs. The script takes exactly one argument, the hook's name; anything else exits 2 and runs nothing. A hook given `args:` in a repository's configuration therefore fails.
- **The `index` hook** runs only by hand, `pre-commit run --hook-stage manual index`, and only when the repository lists it, with `stages: [manual]`.

### Every Pushed Ref

pre-commit's own pre-push hook checks only the first ref a push updates, and `pre-commit install` refuses to install when `core.hooksPath` is set. `hooks/pre-push` is a git pre-push hook for both cases: installed as the repository's pre-push hook, in `.git/hooks/` or the `core.hooksPath` directory, it runs `pre-commit run --hook-stage pre-push` once for every ref the push updates, with that ref's commits and the remote's name and URL. It is POSIX `sh` and names no version: the hooks it runs are the ones the repository's configuration pins, so a copy of it does not go stale.

- It chooses each ref's commits as pre-commit's own hook does: the remote's old commit, when the repository has it; otherwise the parent of the first commit no ref of that remote has. A deletion, and a ref that adds no commit, are skipped. A push that carries a root commit has nothing to diff from, and runs with `--all-files`.
- `PRE_COMMIT_TO_REF` names each ref's pushed commit, the `--all-files` case included.
- Every ref runs, and the push fails, exit 1, when any ref's run fails, or when the commits a ref adds cannot be listed; a failing `git` never skips a ref. Without `pre-commit` on `PATH` it fails, and says to install it or push with `--no-verify`.

## The Renovate Preset

`default.json` is a Renovate preset for repositories that use the components, the GitHub Actions or the plugin. A repository extends it as `github>boomshadow/anchor-watch#<version>`, and Renovate's preset manager proposes newer versions of that reference from this repository's tags. It:

- **Offers only released component versions.** Renovate's `gitlabci` manager reads `include: component:` versions from git tags, and a tag exists before its release does: one whose preflight or scans failed stays a tag, with no image. The preset reads this project's component versions from its GitLab releases instead, which exist only once the image is published (ADR-006).
- **Offers only released GitHub Action versions.** Renovate's `github-actions` manager reads `uses: boomshadow/anchor-watch/actions/<action>@<version>` versions from git tags too; the preset reads them from this repository's GitHub releases, which follow the GitLab releases.
- **Updates remote includes**, in `.gitlab-ci*.yml` files and YAML files under `.gitlab/`. A custom manager finds `https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/` and proposes newer versions from this repository's GitHub releases, which are copies of the GitLab releases.
- **Updates the `image` input**, in the same files. A custom manager finds an `image:` value inside an include's `inputs:` that names `boomshadow/anchor-watch:<version>` under any registry or proxy prefix, and proposes the same versions. A job's own `image:` is left to Renovate's `gitlabci` manager.
- **Updates a pinned plugin marketplace.** In a repository's `.claude/settings.json`, a custom manager finds the `ref` of a `github` source for `boomshadow/anchor-watch` and proposes newer versions from this repository's GitHub releases. It reads `repo` and `ref` written next to each other, in either order, as the example under "Enabling It" writes them; a `git` source by URL, or other fields between the two, is not updated.
- **Offers only released versions of the pre-commit hooks.** Renovate's `pre-commit` manager reads the `rev` of `boomshadow/anchor-watch` in `.pre-commit-config.yaml` from git tags; the preset reads it from this repository's GitHub releases instead, as for the GitHub Actions. The manager is off unless a repository turns it on (`"pre-commit": { "enabled": true }`), and the preset leaves that to the repository, since turning it on updates every hook the repository lists.
- **Groups them**, so a component, an action, a URL, an image input, the plugin marketplace and the pre-commit hooks move in one update. The group also takes in any other pin of the image that Renovate finds, such as a job's own `image:`, whether it names the image as `boomshadow/anchor-watch` or `docker.io/boomshadow/anchor-watch`.

Renovate looks GitHub releases and `github>` presets up on github.com wherever it runs, so a Renovate instance outside GitHub needs a github.com token for both, or it is rate-limited.

## Version Literals

Every plug carries the release version as a literal, because a consumer fetches a plug by tag and can look nothing else up. Most name the image as `docker.io/boomshadow/anchor-watch:<version>`; the Claude Code plugin's manifest and the marketplace's entry for it state the version alone. `scripts/version.sh` keeps those literals in step. It lists the plugs in one place, and runs under POSIX `sh`.

| Command | Exit codes |
|---|---|
| `scripts/version.sh check` | 0 every plug names the same version, and `release-notes/<that version>.md` holds more than whitespace; 1 otherwise, or when another tracked file carries a literal; 2 usage, a listed plug missing, or no git work tree |
| `scripts/version.sh check --tag <tag>` | As `check`, and 1 also when the plugs name another version than `<tag>`, or `<tag>` is not a semantic version that can be a Docker tag; an empty `<tag>` is a usage error |
| `scripts/version.sh set <version>` | Rewrites every plug's literal to `<version>`, keeping each file's mode, then checks, so it exits 1 until the new version's release notes exist; 2 when `<version>` is not a semantic version that can be a Docker tag, and nothing is rewritten |

A semantic version here has no build metadata (`+…`), which a Docker tag cannot hold.

Each plug is listed with the line that uses its literal: a template's `image` default, an action's `image`, the local plug's image assignment. That line must carry the version exactly once, and any other literal in the plug, such as one in a comment, must agree with it.

Two plugs carry the version on its own, with no image around it: the Claude Code plugin's manifest, as its `"version"`, and the marketplace's entry for the plugin, as the `"ref"` it fetches the plugin at. They are listed the same way, each states its version exactly once, and both must agree with the other plugs; `set` rewrites them too. A release's tag therefore names itself in the marketplace it ships. A tracked link to a plug, such as `bin/anchor-watch-local`, is checked through the plug it points at. The pre-commit hooks carry no literal of their own: a repository's `rev` is the release tag, and the hooks run the local plug of that release, which carries the version.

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
- ADR-009 — the Claude Code plugin: why a plugin, its layout, and how it reaches the local plug
- ADR-011 — the pre-commit hooks: why they run the local plug, check the pushed commit and the whole branch, and recommend the drift check
- Tests live in `test/version.test.mjs`: `scripts/version.sh` (check, check --tag, set, usage, the line in use, tracked files only, release notes), and the shipped plugs: one version across them, each template's shape (inputs, a single job, no component context or input functions, no credential input) and rules (never scheduled; once per change, with an open merge request in its merge request pipeline), and each action's shape (a Docker action running the release's image with the component's command, no inputs, no environment). `test/drift.test.mjs` covers the fork skip, the refusal of a shallow GitHub checkout and the stop-commands markers; `test/index.test.mjs` covers trusting only the GitHub job's own workspace. `test/plugin.test.mjs` covers the plugin as it ships: the marketplace entry's pinned source and the manifest, each skill's frontmatter (Agent Skills fields only, a matching name), that every plug command a skill runs matches one of its rules and a longer command name does not, that the plugin carries no package manifest, and the preset's rule for a pinned marketplace. `test/hooks.test.mjs` covers the pre-commit hooks as they ship: the manifest's hooks, stages and entries; `hooks/anchor-watch-hook` through the local plug with the docker and claude stubs (the pushed commit, not the working tree, for both checks; the working tree and `HEAD` without one; regenerating; refusing other arguments); `hooks/pre-push` with a pre-commit stub (an update, a new branch, an unknown remote commit, several refs with one failing, deletions and refs that add nothing, a root commit, a failing `git`, and no pre-commit); and the preset's rule for the pre-commit manager. The `component-test` job's child pipeline runs the branch's `index-check` against this repository.
