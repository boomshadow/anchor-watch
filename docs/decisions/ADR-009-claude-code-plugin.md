---
title: "The Spec, ADR and Drift-Check Skills Ship as a Claude Code Plugin From This Repository"
description: "The skills a repository following Anchored Development uses in Claude Code (spec, adr and drift-check) ship as one Claude Code plugin, anchored-development, in plugin/, listed by a marketplace, anchor-watch, at this repository's root that fetches it at the release tag, and released under anchor-watch's version. The local plug lives inside the plugin, because Claude Code copies only a plugin's directory into its cache; bin/anchor-watch-local is a link to it. Skills run the plugin's own plug by its installed path and pre-approve exactly those commands. A repository enables the plugin pinned to a release in .claude/settings.json, and the Renovate preset moves the pin. Rejected: skills copied into each repository, the repository root as the plugin, the relative source ./plugin, a second copy of the plug, the plug only on PATH, and an MCP server."
status: accepted
tags: [claude-code, plugin, marketplace, skills, agent-skills, local-plug, distribution, versioning, renovate]
---

# ADR-009: The Spec, ADR and Drift-Check Skills Ship as a Claude Code Plugin From This Repository

## Context

Repositories that follow Anchored Development use two Claude Code skills, `spec` and `adr`, to write specs and ADRs and to regenerate the indexes. Each repository carries its own copy of both under `.claude/skills/`, and every improvement to them has to be copied into every repository by hand, which is the problem ADR-001 moves the rest of the tooling away from. Running the drift check locally is a third piece of guidance that lives in each user's own instructions rather than with the tool.

Claude Code installs plugins from marketplaces: a repository holding `.claude-plugin/marketplace.json` lists plugins by name and source, a user or a repository's settings add the marketplace at a git ref, and Claude Code copies each installed plugin into its plugin cache, keyed by the plugin's `version` ([plugin loading](https://code.claude.com/docs/en/plugins/loading)). Three properties of that model decide the layout:

- **Only the plugin's directory is copied.** Files outside it are not in the cache, and a component path or link that leaves the plugin is rejected.
- **A plugin with a `package.json` and a lockfile at its root gets a dependency install** into the cache, which cannot be turned off. This repository's root carries the image's `package.json`, which installs Claude Code itself.
- **Skill content can name the plugin's installed path**, `${CLAUDE_PLUGIN_ROOT}`, in its body and in its `allowed-tools`, so a skill can run a file the plugin ships without a permission prompt ([skills](https://code.claude.com/docs/en/skills)). A plugin's `bin/` is also put on the `PATH` of Claude Code's shell, after the user's own entries ([plugin components](https://code.claude.com/docs/en/plugins/components)).

## Decision

The skills ship as one Claude Code plugin, `anchored-development`, released with anchor-watch under its version (ADR-001, ADR-006).

- **The repository is the marketplace; the plugin is a subdirectory, fetched at the release tag.** `.claude-plugin/marketplace.json` at the root names the marketplace `anchor-watch` and lists the plugin with a `git-subdir` source: this repository's `plugin/` directory at `ref: <version>`. The plugin's manifest, `plugin/.claude-plugin/plugin.json`, carries the same version. Both move with every other plug (`scripts/version.sh`), so a release's marketplace names its own tag, and a marketplace added at any ref installs only released plugin content.
- **Three skills**, in the Agent Skills format so they also load outside Claude Code: `spec` and `adr` (the framework's lifecycle and writing conventions, deferring to the repository's own SPEC-000 and `AGENTS.md`), and `drift-check` (runs the drift check exactly as CI does and reconciles safe findings when asked).
- **The local plug lives in the plugin.** `plugin/bin/anchor-watch-local` is the plug itself, and `bin/anchor-watch-local` at the root is a relative link to it, so every path that names it keeps working. The plugin is copied whole into the cache with its plug, and the plug carries the release's image version like every other plug.
- **Skills run the plugin's own plug by its installed path**, `"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" <command>`, and each skill's `allowed-tools` pre-approves exactly those commands. The plug that runs is the one released with the plugin, even when an older or newer plug is first on the user's `PATH`.
- **A repository enables the plugin pinned to a release**, in its committed `.claude/settings.json` (SPEC-003), and the Renovate preset moves the pin to each new release, grouped with the components.

### Rejected: skills copied into each repository

It keeps the copying this tooling exists to end (ADR-001): every improvement to the skills is a change in every repository, and the copies drift apart.

### Rejected: the repository root as the plugin

With the plugin at the root, the root's `bin/` would be its `bin/` without any link. But the root's `package.json` and lockfile would then trigger Claude Code's dependency install, downloading the Claude Code CLI into every user's plugin cache, and every directory a plugin scans (`agents/`, `commands/`, `hooks/`) would be reserved at the repository's top level. A subdirectory holds only what the plugin is.

### Rejected: the relative source `./plugin`

A relative source installs the plugin from whatever ref the marketplace was added at. A user who adds the marketplace without a ref gets the default branch's unreleased plugin, cached under the last release's version, and that cached copy can then stand in for the released plugin a pinned repository expects. A source pinned to the release tag can only serve released content.

### Rejected: a second copy of the plug inside the plugin

The plug would then exist twice, and the two copies would have to stay identical by care alone.

### Rejected: relying on the plug being on PATH

The skills could run `anchor-watch-local` by name. A user who also has a plug from a checkout on their `PATH` would then run that one, since a plugin's `bin/` comes after the user's own entries, and its version need not match the plugin's. Naming the installed path runs the plugin's own plug and lets `allowed-tools` approve exactly that command.

### Rejected: an MCP server

The skills need to run one command and read files. An MCP server would add a long-running process and a protocol for what a skill already does.

## Consequences

- A repository enables one pinned plugin instead of copying skills, and a release reaches it as a Renovate update of the marketplace `ref`.
- Repository-specific writing conventions move out of the copied skills into the repository's `AGENTS.md`, which the skills read.
- Using the plugin needs Docker, and Claude Code at least as new as the image's for the drift check, the same as the local plug alone.
- Each developer accepts the repository's workspace trust dialog and installs the plugin once; Claude Code ignores a repository's marketplace and plugin settings until the folder is trusted.
- Claude Code keeps one `anchor-watch` marketplace per user, so repositories pinned to different releases share it; keeping them on one release, which the Renovate preset does, keeps a session's plugin predictable.
- Between releases the marketplace names the last release, so the plugin is first installable from the release that ships it.
- `bin/anchor-watch-local` is a link, so anything that reads the plug by that path follows the link to `plugin/bin/anchor-watch-local`.
- Claude.ai's organization plugin sync refuses a plugin with a top-level `bin/` directory, so this plugin is installed from the marketplace in Claude Code, not synced through claude.ai.

## Related Artifacts

- [SPEC-003](../specs/SPEC-003-integrations.md) — "The Claude Code Plugin": the skills and how to enable the plugin
- [SPEC-002](../specs/SPEC-002-drift-check.md) — the local plug the skills run
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product, delivered through thin plugs
- [ADR-006](ADR-006-release-model.md) — one version across every plug
- `.claude-plugin/marketplace.json`, `plugin/` and `test/plugin.test.mjs`
