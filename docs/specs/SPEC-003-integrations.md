---
title: "Integrations"
description: "Behavioral expectations for the plugs that run anchor-watch where a repository works: the GitLab CI/CD components drift-check (job anchor-watch, anchor-watch drift) and index-check (job index-check, anchor-watch index --check), their stage and image inputs, rules, credential and overrides; using them from another GitLab instance with include: remote and include: cache; the Renovate preset that updates those URLs; the version literal every plug carries and scripts/version.sh that keeps it in step with the release tag; and how this repository's own pipeline tests its components. The local plug is specified in SPEC-002."
status: accepted
tags: [integrations, plugs, gitlab, ci-components, catalog, include-remote, renovate, versioning, release, local-plug]
---

# Integrations

anchor-watch reaches a repository through plugs: small files that run the anchor-watch image at a pinned version, at the right moment, and hold no logic of their own (ADR-001). Each carries the version as a literal, and a release changes all of them together (ADR-006).

| Plug | Where it runs | Specified in |
|---|---|---|
| `templates/drift-check.yml` | A GitLab pipeline | this spec |
| `templates/index-check.yml` | A GitLab pipeline | this spec |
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
| `image` | `docker.io/boomshadow/anchor-watch:<version>`, the version the component was released with | The image the job runs in |

`image` exists for pulling the same version through a mirror or a Dependency Proxy. The job runs the commands of the version the component was released with, so an image of another version can lack them.

A credential is never an input: an input's value is part of the pipeline configuration, which the job log and the project's files show.

### Rules

| Component | Runs in |
|---|---|
| `drift-check` | Merge request pipelines, and branch pipelines on any branch other than the default |
| `index-check` | Merge request pipelines, and branch pipelines on every branch, the default branch included |

Neither runs in a scheduled pipeline. Neither runs in a tag pipeline.

`drift-check` follows every change on its way to the default branch: a merge request, or a branch when the project has no merge requests (a pull mirror of a repository hosted elsewhere). It does not deepen the clone or fetch the default branch itself; `anchor-watch drift` does that (SPEC-002, "Choosing the Commits").

`index-check` also runs on the default branch because two changes can each carry a fresh index and still leave a stale one once both are merged, and the default branch is where that shows.

A project whose pipelines run for both the merge request and its branch runs each job twice. Avoiding that is the project's own `workflow:` rules, which a component never sets.

### Credential

`drift-check` needs one of:

- `CLAUDE_CODE_OAUTH_TOKEN`, a Claude subscription token from `claude setup-token`;
- `ANTHROPIC_API_KEY`;
- a cloud provider's variables, such as `CLAUDE_CODE_USE_BEDROCK` with the provider's own credentials.

They are CI/CD variables, masked. They are not protected: GitLab gives protected variables only to protected branches and tags, and the job runs for feature branches.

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

- **A mirror of this project**, set up as a Catalog project on that instance, which GitLab documents as the way to use a GitLab.com component on GitLab Self-Managed.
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

## The Renovate Preset

`default.json` is a Renovate preset for repositories that include the components by URL. It adds a custom manager that finds `https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/` in `.gitlab-ci.yml` and in YAML files under `.gitlab/`, and proposes newer versions from this repository's GitHub releases. A GitHub release exists only once its image has passed its scans and been published (ADR-006), so the preset never proposes a version whose image is missing.

A repository extends it as `github>boomshadow/anchor-watch#<version>`. Renovate fetches `github>` presets from github.com wherever it runs, so a Renovate instance outside GitHub needs a github.com token to avoid rate limits.

`include: component:` references need no preset: Renovate's `gitlabci` manager updates them.

## Version Literals

Every plug names the image as `docker.io/boomshadow/anchor-watch:<version>`, written out as a literal, because a consumer fetches a plug by tag and can look nothing else up. `scripts/version.sh` keeps those literals in step. It lists the plugs in one place, and runs under POSIX `sh`.

| Command | Exit codes |
|---|---|
| `scripts/version.sh check` | 0 every plug names the same version; 1 a plug names another version or none, or another file carries a literal; 2 usage, or a listed plug is missing |
| `scripts/version.sh check --tag <tag>` | As `check`, and 1 also when `<tag>` is not a semantic version, the plugs name another version, or `release-notes/<tag>.md` is missing or empty |
| `scripts/version.sh set <version>` | Rewrites every plug's literal to `<version>`, keeping each file's mode, then checks; 2 when `<version>` is not a semantic version, and nothing is rewritten |

No file outside the plugs may carry a literal, so prose names a version as `<version>` and a release changes only the plugs. `release-notes/` records past versions and `test/` builds its own, so neither is scanned.

This repository's pipeline runs `check` on every branch, and `check --tag` as the first job of every tag pipeline, ahead of any build. A tag the plugs do not name, or a tag without release notes, builds, scans and publishes nothing.

## Testing the Components Here

This repository's pipeline includes both components at the commit under test, with `$CI_SERVER_FQDN/$CI_PROJECT_PATH/<component>@$CI_COMMIT_SHA`, so a template that does not interpolate fails the pipeline's creation. In branch pipelines, the build pushes the commit's runtime image to the project's own registry as `dev:<short sha>`, and the included `index-check` job runs in that image against this repository's own indexes.

The included `drift-check` job never runs here: a change is never judged by the drift check it changes.

## Related Artifacts

- ADR-001 — one versioned product, delivered through thin plugs
- ADR-006 — the release model: one version, tag pins, publishing
- SPEC-001 — `anchor-watch index`, which `index-check` runs
- SPEC-002 — `anchor-watch drift`, which `drift-check` runs, and the local plug
- Tests live in `test/version.test.mjs`: `scripts/version.sh` (check, check --tag, set, usage), and the shipped plugs: one version across them, and each template's shape (inputs, a single job, no component context or input functions, rules, no credential input). The pipeline's `component-test` stage runs the included `index-check` against this repository.
