---
title: "anchor-watch Is One Versioned Product, Delivered Through Thin Plugs"
description: "All Anchored Development tooling — the drift detector's runner and default instructions, and the index generator — lives in anchor-watch, released under one semantic version. The image is the engine; every integration (a CI/CD component, a local script, a pre-commit hook, a GitHub Action, an agent plugin) is a thin plug that runs the image at a pinned version, so repositories carry a version number instead of copies. Rejected: copying the tooling into each repository, syncing copies with Copier, versioning hooks or tools separately from the image, and keeping the tooling in the framework or example repository."
status: accepted
tags: [architecture, distribution, versioning, semver, docker-image, plugs, repositories, renovate]
---

# ADR-001: anchor-watch Is One Versioned Product, Delivered Through Thin Plugs

## Context

Anchored Development is a framework: SPEC-000 says what a repository must have, including drift detection on every change and generated indexes, and leaves the tooling to each team. The tooling that accompanies it — the drift detector's runner script and instructions, and the spec and ADR index generators — has to reach every adopting repository, and keep reaching it as the tooling changes.

Copied into each repository, the tooling turns every fix into a change copied by hand into each one, about ten repositories, and the copies drift apart between rounds. Each repository's CI also installs the generators' dependencies itself (issues #15, #16 and #17).

Three repositories are involved:

- **anchored-development** holds SPEC-000 and the website that publishes it. It is tool-agnostic.
- **anchored-development-example** is the minimal adopting repository that teams start from with GitHub's "Use this template".
- **anchor-watch** builds the Docker image that CI drift-detection jobs run in.

## Decision

anchor-watch is the single home of all Anchored Development tooling, released as one product under one semantic version.

- **The image is the engine.** Everything the tooling does is a command in the image (`anchor-watch`, SPEC-001), along with the defaults it needs, such as the drift detector's instructions.
- **Every integration is a thin plug.** A CI/CD component, a local script, a pre-commit hook, a GitHub Action or an agent plugin only runs the image, at a pinned version, at the right moment. A plug holds no logic of its own, so there is nothing in it to fall out of step.
- **One version covers everything.** The git tag, the image tag and the version every plug pins are the same string. A change to any part is a release of the whole, and a plug-only change still publishes an image, which costs nothing but a rebuild.
- **Repositories carry a version, not copies.** An adopting repository references a plug at a version, and Renovate proposes the next one.
- **The other two repositories keep their roles.** anchored-development stays the tool-agnostic standard, and the example stays a separate repository so that "Use this template" copies only what a new project needs. The example is a consumer of anchor-watch, not its authority.

### Rejected: copying the tooling into each repository

A fix costs one hand-copied change per repository, the copies diverge between rounds, and every repository repeats the dependency installs, as the Context describes.

### Rejected: syncing copies with Copier

A template-sync tool automates the copying but keeps the copies: each repository still holds the code, still reviews every update as a diff of it, and still merges it against local edits. Pinning a version leaves nothing to merge.

### Rejected: versioning the hooks or tools separately from the image

Separate tags, such as `tools-x.y.z`, were proposed by wiwa5607 so that a hooks-only release would not publish an image. Two version lines would make every consumer work out which tool versions go with which image. One version needs no compatibility table, and an image rebuilt for a plug-only release is harmless.

### Rejected: keeping the tooling in the framework or example repository

The framework repository versions the standard itself, and every change to SPEC-000 is a release of the standard. Tool releases there would mix two unrelated version lines and tie the standard to one implementation. The example repository is what new projects copy, so tooling kept there would be copied again.

## Consequences

- A fix ships once, as a release, and reaches each repository as a Renovate update.
- A repository needs Docker, or a CI runner that runs containers, to use the tooling. Anchored Development itself requires neither; a team without them can implement the framework with its own tools.
- A consumer pins one artifact. Repositories that copied the tooling keep working on the image versions that ran their copies, and move to the plugs by hand.
- Every plug's pinned version must equal the release tag. That needs a check in the release process rather than care alone.

## Related Artifacts

- [SPEC-001](../specs/SPEC-001-index-generation.md) — the `anchor-watch` command and its index generator
- [ADR-002](ADR-002-one-index-generator-in-the-image.md) — why the index generator is one JavaScript implementation inside the image
- [SPEC-003](../specs/SPEC-003-integrations.md) — the plugs: the GitLab components, the GitHub Actions and the version literal each plug carries
- [ADR-006](ADR-006-release-model.md) — the release model, including the check that every plug names the release tag
