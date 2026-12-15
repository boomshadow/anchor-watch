---
title: "The Image Is a CLI Toolkit, and claude Is Only the Engine"
description: "Everything deterministic about a drift check — choosing the commits, the diff, the exports of the head and base commits, the instructions, the prompt, the exact claude arguments and judging the verdict — is `anchor-watch drift prepare` and `anchor-watch drift verdict` in the image. Between them, `claude -p` runs the model: the image's own in CI (`anchor-watch drift`), the developer's own through bin/anchor-watch-local on a developer's machine, with their existing login. The image ships Claude Code from @anthropic-ai/claude-code rather than through the Agent SDK. Rejected: the Agent SDK's in-process loop, a host-side reimplementation of the check, and running the whole check in a container with a separate token for local use."
status: accepted
tags: [architecture, drift-detection, cli, claude, docker-image, local-plug, plugs, authentication, claude-code]
---

# ADR-004: The Image Is a CLI Toolkit, and `claude` Is Only the Engine

## Context

A drift check runs in CI and, before a push, on a developer's machine. It should reach the same verdict in both, from one implementation (ADR-001).

The CI runner used the Claude Agent SDK's in-process loop: a Node script, inside the image, that called the SDK, which spawned Claude Code. That cannot run on a developer's machine without Node and an SDK install there. Running the whole check in the image locally instead needs a credential inside the container, but a developer's Claude login lives in their operating system's keychain, which a Linux container cannot read; it would need a separate long-lived token made just for this.

Claude Code's print mode (`claude -p`) takes every setting the check needs as arguments: the tool set, the approvals, the permission mode, a system prompt file, a JSON schema for structured output, and the flags that isolate a run from settings, hooks and MCP servers (ADR-003). The only part of a check that needs the developer's login is the model call itself.

## Decision

The anchor-watch image is a CLI toolkit that holds every deterministic part of the check, and `claude -p` is only the engine that runs the model between two of its commands (SPEC-002):

1. **`anchor-watch drift prepare`** (in the image) chooses the two commits, builds the diff, exports the files of the head and base commits, assembles the instructions and the prompt, and writes the verdict schema and the exact `claude` arguments to a run directory.
2. **`claude -p`** runs with those arguments, in the head commit's export, with the prompt on standard input.
3. **`anchor-watch drift verdict`** (in the image) judges the output, prints the findings, sets the exit code, and removes the run.

Where `claude` runs is the only difference between environments:

- **In CI**, `anchor-watch drift` runs all three steps inside the image, with the image's own `claude` and the pipeline's credential.
- **On a developer's machine**, `bin/anchor-watch-local` runs steps 1 and 3 in the image and step 2 with the developer's own `claude` and its existing login. It is glue with no logic of its own: the image decides every argument, so the host script cannot drift from CI. It refuses a host `claude` older than the image's, and mounts the repository and the run directory at their own paths so every path means the same on both sides.

The image ships Claude Code from `@anthropic-ai/claude-code`, whose only dependencies are its platform packages, each carrying the native binary. The Agent SDK, its in-process loop, and the `/node_modules` link that let copied runner scripts import it are gone; `claude` on `PATH` is a link to the platform package's binary, installed from the lockfile with its integrity hash and with no install script run.

### Rejected: the Agent SDK's in-process loop

It ties the check to a Node runtime and an SDK install wherever it runs, so it cannot serve a developer's machine without a second implementation. Every behaviour it provided is available as a `claude` argument, and the SDK brought about a hundred packages into the image for the scanners to track.

### Rejected: a host-side reimplementation of the check

A script on the developer's machine that builds its own diff and prompt, runs `claude`, and parses its answer is a second implementation of everything the CI runner does, and the two diverge: what they refuse, how large a diff they take, how they read a verdict. The same change could then pass locally and fail in CI. The local check contributed by wiwa5607 took this shape, and its design choices — reading instructions from the base commit, reading the committed head, and keeping the repository's settings, hooks and MCP servers out — are kept here, inside the one implementation.

### Rejected: the whole check in a container, with a separate token locally

It keeps one implementation, but every developer would have to create and store a long-lived token for this one use, because their login cannot reach the container. The toolkit split needs nothing beyond the `claude` they already use.

## Consequences

- CI and a developer's machine run the same commands, the same arguments and the same instructions from the same image version; only the `claude` binary and the login differ.
- Running the check locally needs Docker and Claude Code, and nothing else: no Node, no SDK, no token.
- A local check uses the developer's own Claude quota and model default; `ANCHOR_WATCH_MODEL` sets the model in both places.
- A developer's `claude` can be newer than the image's. The local plug accepts any version at least as new as the image's, so a Claude Code release that changes a flag the check relies on surfaces when the image moves to it.
- Every other plug — a CI/CD component, a pre-commit hook, an agent plugin — uses the same split, so none of them carries logic of its own.
- The image no longer serves runner scripts copied into repositories: those import the Agent SDK, which it no longer contains. Repositories that copied the runner stay on an older image until they move to a plug.

## Related Artifacts

- [SPEC-002](../specs/SPEC-002-drift-check.md) — the drift check and the local plug
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product delivered through thin plugs
- [ADR-003](ADR-003-read-only-drift-detector-tools.md) — the arguments that isolate a run
- [ADR-005](ADR-005-drift-instructions-split.md) — where the instructions come from
- `src/drift/` holds prepare, verdict and the one-shot; `bin/anchor-watch-local` is the local plug
