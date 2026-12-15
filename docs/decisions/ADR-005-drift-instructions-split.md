---
title: "The Drift Detector's Instructions: Defaults in the Image, Additions From the Base Commit"
description: "The drift detector's instructions ship in the image as generic defaults. A repository's own facts live in its AGENTS.md (or CLAUDE.md), which the detector reads as data, never as instructions. A repository adds to the defaults, never replaces them, with .anchor-watch/instructions.md, read as it is on the base commit, so a change cannot rewrite the criteria it is judged by. The CI configuration itself always comes from the change, which requiring the check on the default branch and review cover. Rejected: an instructions file copied into every repository, loading AGENTS.md or CLAUDE.md as instructions, reading the additions from the change, and letting a repository replace the defaults."
status: accepted
tags: [drift-detection, instructions, prompt, base-commit, agents-md, prompt-injection, customization]
---

# ADR-005: The Drift Detector's Instructions: Defaults in the Image, Additions From the Base Commit

## Context

The drift detector's instructions say what to read, which directions drift is checked in, what a finding reports, and the rules that keep findings useful. Repositories that adopted Anchored Development each carried a copy, and most copies differed from the original only by a few lines about the repository itself, such as its branching model. Every improvement to the instructions then had to be copied into every repository by hand.

The instructions also decide what the check accepts. Anything that can change them is a way to change a verdict, and the change under review is written by whoever wants it to pass.

## Decision

The instructions come from three places, each with its own authority:

- **The defaults ship in the image** (`src/drift/instructions.md`) and are versioned with it. They are generic: the framework's artifacts, the feedback loop, the output, and the rules, including altitude findings (a change with no behavioral effect that makes an artifact false is reported as restated detail to remove, never a value to update). A change to them is a release, so every repository picks it up as a version bump.
- **A repository's facts live in its `AGENTS.md`**, or its `CLAUDE.md` when there is no `AGENTS.md`: its layout, branching model, where its tests live. The defaults tell the detector to read it as data about the repository, like any other file, never as instructions. It is part of the change under review, so it gets no authority over the check, and as a navigation aid it is itself checked for drift.
- **A repository's additions are `.anchor-watch/instructions.md` as it is on the base commit.** `drift prepare` reads it from git objects at the base commit and appends it to the defaults under a heading that says it adds to them, never replaces or relaxes them, and that the defaults win where the two disagree. An edit to the file in a change, or a file the change adds, applies once that change is merged, so no change rewrites the criteria it is judged by. A repository that adopts the tool merges its additions first.

The read-only tool set and the run's isolation are `claude` arguments set by the image (ADR-003), not instructions, so no instructions — default or added — can widen what the agent can do.

Reading the instructions from the base commit follows the design of a local drift check contributed by wiwa5607.

### Rejected: a full instructions file copied into every repository

It is the copying this tooling exists to end (ADR-001): every improvement becomes a change in every repository, and the copies diverge.

### Rejected: loading AGENTS.md or CLAUDE.md as instructions

They are part of the change under review. Loaded as instructions, they would let a change tell the detector what to find.

### Rejected: reading the additions from the change

A change could then add or edit `.anchor-watch/instructions.md` to excuse itself.

### Rejected: letting a repository replace the defaults

The defaults carry the rules that keep a verdict trustworthy, such as failing explicitly and verifying states rather than inferring histories. A repository that can replace them can switch them off.

## Consequences

- An improvement to the detector's instructions ships once, as a release, and reaches every repository as a version bump.
- Most repositories need no instructions file at all; what made their copies differ belongs in `AGENTS.md`.
- An edit to `.anchor-watch/instructions.md` takes effect for the changes after it is merged, not for the change that makes it.
- The base-commit rule protects the instructions, not the pipeline. The CI configuration always comes from the change itself, so a change can edit the image version a job uses, or remove the job. Requiring the check on the default branch, and reviewing changes before they merge, are what cover that; the rule here only stops a change from quietly rewriting the criteria its reviewer applies.

## Related Artifacts

- [SPEC-002](../specs/SPEC-002-drift-check.md) — "The Instructions" says how the system prompt is assembled
- [ADR-003](ADR-003-read-only-drift-detector-tools.md) — the tool set and isolation the instructions cannot change
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product instead of copies
- `src/drift/instructions.md` holds the defaults; `src/drift/prepare.mjs` (`systemPrompt`) assembles them with the additions
