---
title: "anchor-watch's Own Changes Are Checked by Its Last Release"
description: "Every change to anchor-watch is drift-checked by the last released drift-check component, included at its version like in any consuming repository, with branch pipelines on because the GitLab project is a pull mirror; Renovate moves it to each new release. The branch's own templates are tested in a child pipeline that runs index-check in the branch's dev image and never runs the branch's drift-check. Rejected: checking a change with the branch's own drift check, running the branch's templates and the release in one pipeline, and leaving anchor-watch's own changes unchecked."
status: accepted
tags: [drift-detection, self-review, components, ci, child-pipeline, renovate, releases]
---

# ADR-007: anchor-watch's Own Changes Are Checked by Its Last Release

## Context

anchor-watch follows Anchored Development, and SPEC-000 requires drift detection on every change. In this repository the drift check is also what changes: a pull request can edit the default instructions, the `claude` arguments that isolate a run, or the component that runs it.

The instructions split (ADR-005) rests on one rule: a change never rewrites the criteria it is judged by. A drift check run from the branch under review would break that rule for this repository alone, since the branch could weaken the check that judges it.

The GitLab project is a pull mirror of the GitHub repository. It has no merge requests, so a branch pipeline is the only place a change is checked (SPEC-003, `branch_pipelines`).

The components are tested in this repository's own pipeline at the commit under test, GitLab's documented way to test a component in its own project. The released `drift-check` component defines the job `anchor-watch`, as the branch's template does, and both `index-check` templates define `index-check`. GitLab merges jobs of the same name from different includes into one job.

## Decision

- **The last release checks every change.** The pipeline includes `gitlab.com/boomshadow-dev/anchor-watch/drift-check@<version>` at the latest released version, like any consuming repository, with `branch_pipelines: true`. Its job runs in branch pipelines on every branch but the default, never in tag or scheduled pipelines, after the build and the component test. Renovate proposes each new release here as it does elsewhere, so the check is always the latest release, one step behind the code it checks.
- **The branch's own templates are tested in a child pipeline.** A `component-test` job triggers a child pipeline (`ci/component-test.yml`) that includes both templates at the commit under test. A template that does not interpolate fails that pipeline's creation, and with it the job. `index-check` runs in the dev image the build pushed for the same commit. The branch's `drift-check` is included, so its inputs are validated, and never runs.
- **The released `index-check` is not included.** The image's test stage and the child pipeline's `index-check` already check this repository's indexes with the branch's own generator. That generator is deterministic and tested, so the release would add a second job of the same name and nothing more.

### Rejected: checking a change with the branch's own drift check

The branch's instructions and `claude` arguments would judge the branch that edits them. A change could relax the check that passes it. Running it as well as the released check would also double the Claude usage of every branch, to judge the same change twice.

### Rejected: the branch's templates and the release in one pipeline

The two includes define the same job names, and GitLab merges jobs of the same name. The real gate would then carry whatever the branch's template added: a key the released template does not set, such as `allow_failure`, would survive the merge. The child pipeline keeps the two apart.

### Rejected: leaving anchor-watch's own changes unchecked

SPEC-000 requires drift detection on every change, and anchor-watch carries specs and ADRs that its code can drift from like any other repository's.

## Consequences

- A change to the drift check judges real changes only once it is released. Before that, the stub-`claude` tests and the end-to-end runs in its pull request are what prove it.
- The drift check on this repository lags the code by one release, by design.
- The project needs the Claude credential as a masked, unprotected CI/CD variable, like any consumer. It is managed in the opentofu repo.
- GitLab reports the child pipeline to GitHub under its own status context, `ci/gitlab/gitlab.com/component-test`. The required check stays the parent pipeline's, and the parent waits for the child (`strategy: depend`).

## Related Artifacts

- [SPEC-003](../specs/SPEC-003-integrations.md) — the components, their inputs, and how this repository tests them
- [ADR-005](ADR-005-drift-instructions-split.md) — no change rewrites the criteria it is judged by
- [ADR-006](ADR-006-release-model.md) — one version, released by tag
- `.gitlab-ci.yml` — the released `drift-check` include and the `component-test` job
- `ci/component-test.yml` — the child pipeline that tests the branch's own templates
