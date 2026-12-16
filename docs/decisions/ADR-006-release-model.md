---
title: "One Release Version, Pinned by Tag, Published Only After Its Scans"
description: "A release is a semver git tag that becomes the image tag, the components' Catalog version and the version every plug names. Plugs pin the image by tag alone, because Docker Hub's release tags are immutable; branch and tag checks refuse plugs that disagree, a tag the plugs do not name, and a version without release notes. The tag pipeline scans a candidate in the project's own registry and copies it to Docker Hub only when every scan passes, and the GitLab release it then creates publishes the components to the CI/CD Catalog. A tag whose release fails is never re-tagged, and Renovate is pointed at releases, not tags, so it never offers that version. Rejected: digest pins written into the plugs at release time, a Renovate soak to cover the minutes between a tag and its image, and publishing to Docker Hub before the scans."
status: accepted
tags: [release, versioning, semver, tags, pinning, immutable-tags, docker-hub, catalog, components, renovate, security-scanning]
---

# ADR-006: One Release Version, Pinned by Tag, Published Only After Its Scans

## Context

anchor-watch is one product under one version (ADR-001): the image and every plug that runs it ship together. A consumer pins a plug at a version, and the plug runs the image at a version. Those two versions have to be the same, or a component runs commands its image does not have.

A plug is fetched by tag — `include: component:` at a version, a remote include whose URL holds the tag, a GitHub Action used at a tag — so it can look nothing up when it runs. The version it runs has to be written into the file it is.

The image's digest exists only once the tag pipeline has built it, after the tag that names the release, so a file in the tagged commit cannot carry the digest of the image that commit produces.

Docker Hub release tags in this repository are immutable, as are this repository's release tags on GitHub: once published, a version cannot point anywhere else. A git tag exists before its release does, and a tag whose release fails stays a tag, with no image behind it. Renovate's `gitlabci` manager reads component versions from git tags.

The security scans of a release run against the image the release would publish. Whatever is on Docker Hub can be pulled by anyone pinning that version.

## Decision

**One version.** A release is a semantic-version git tag without a `v`. It is the image's Docker Hub tag, the version under which the components are published to the CI/CD Catalog, the version the GitHub and GitLab releases carry, and the version every plug names. What counts as major, minor or patch is set by what a consumer has to change:

- **Major**: anything a consumer must change by hand — a component's inputs or job names, the `anchor-watch` command's options or exit codes, the verdict format, the path of the repository's additional instructions, the path or shape of its index configuration, the index format, or a tool removed from the image.
- **Minor**: a new capability, and any change to the drift detector's default instructions, since that can change findings.
- **Patch**: fixes, and dependency, Claude Code and base-image refreshes.

**Tag pins.** Each plug that runs the image names it as `docker.io/boomshadow/anchor-watch:<version>`; the Claude Code plugin's manifest carries the same version on its own (ADR-009). The tag is the pin: Docker Hub's immutable release tags mean it always names the image that was released under it. Each release's notes list the digest, for verifying a pull.

**Checked literals.** The version is a literal in each plug, rewritten together by `scripts/version.sh set` in the pull request that prepares the release (SPEC-003). Every branch pipeline checks that the plugs agree, that their version has release notes, and that no other tracked file carries a literal: between releases the plugs name the last release, and a release pull request cannot pass until it adds the new version's notes. The first job of every tag pipeline checks that the plugs name the tag, and nothing builds when they do not.

**Published after the scans.** The tag pipeline builds the release image once and pushes it to the project's own GitLab registry as a candidate. The security jobs scan that candidate by digest. Only when all of them pass is it copied, unchanged, to Docker Hub, and the copy is checked to carry the scanned digest. A tag whose preflight or scans fail publishes nothing. It is never re-tagged: its version is gone for good, and the fix ships as the next version.

**Renovate reads releases, not tags.** This repository's Renovate preset, and the central configuration for the maintainer's own repositories, read component versions from GitLab releases, and remote-include and GitHub Action versions from GitHub releases. A release exists only once its image is published, so Renovate never offers a version whose release failed.

**Releases and the Catalog.** Once the image is on Docker Hub, the pipeline creates the GitLab release with the CI `release:` keyword, which is also what publishes the components to the CI/CD Catalog under that version. The GitHub release is a copy of the GitLab one. Both releases are announcements made after the image exists and has passed its scans.

The release job runs in the GitLab CLI's own image, `gitlab/glab`, pinned by version and digest. The `release:` keyword creates the release with `glab` when the job's image has version 1.58.0 or later, and falls back to the deprecated `release-cli` otherwise; the job's image carries no `release-cli`, so the release is always made by `glab`.

### Rejected: digest pins written into the plugs at release time

A release-time step could rewrite each plug to carry the image's digest. The digest exists only after the tag's pipeline builds the image, so the tagged commit could never hold it: the step would have to push a second commit and a second tag, or publish plugs that differ from the tagged files. With immutable release tags, the tag already names exactly one image.

### Rejected: a Renovate soak for the minutes between a tag and its image

A component version exists as a tag from the moment it reaches the mirror, a few minutes before the image is published. A soak on the components would cover those minutes and nothing else, and every release would wait out the soak to reach consumers. The window is short enough to accept as it is.

### Rejected: publishing to Docker Hub before the scans

Pushing the release image to Docker Hub first and scanning it there leaves a failed scan with the image already public under its version, unannounced but pullable by anyone who pins it.

## Consequences

- A consumer upgrades by changing one version, and Renovate proposes it: the `gitlabci` manager for components, the preset in `default.json` for remote includes (SPEC-003).
- A pinned version can go stale, but it never changes underneath a consumer.
- A release pull request runs `scripts/version.sh set <version>` and adds `release-notes/<version>.md`; the tag pipeline refuses a tag without either.
- For the few minutes between a tag reaching the mirror and its release completing, someone who includes the new version by hand cannot pull its image; a retry after the release succeeds. Renovate does not offer the version until its release exists.
- Docker Hub holds only images that passed their scans. A failed release leaves its tag in place with nothing behind it, never offered by Renovate and never reused.
- Prose names versions as `<version>`, so a release touches only the plugs and its notes.

## Related Artifacts

- [SPEC-003](../specs/SPEC-003-integrations.md) — the components, the preset and the version literals
- `default.json` — the Renovate preset that reads versions from releases
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product delivered through thin plugs
- `.gitlab-ci.yml` — `release:preflight`, `docker:candidate`, the security jobs, `docker:publish` and `release:gitlab`
- `scripts/version.sh` — rewriting and checking the plugs' version
