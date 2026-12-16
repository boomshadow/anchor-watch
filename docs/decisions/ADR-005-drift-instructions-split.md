---
title: "The Drift Detector's Instructions: Defaults in the Image, Additions From the Base Commit"
description: "The drift detector's instructions ship in the image as generic defaults. A repository's own facts live in its AGENTS.md (or CLAUDE.md), which the detector reads as data, never as instructions. A repository adds to the defaults, never replaces them, with .anchor-watch/instructions.md, read as it is on the base commit, so a change cannot rewrite the criteria it is judged by. The drift check catches artifacts that are out of sync after a change; it is not a policy gate on what a team may decide. So the additions may define the repository's own conventions, such as what a kind of artifact or a section of one claims, but cannot switch off the named Protected Rules that keep a verdict trustworthy. The CI configuration itself always comes from the change, which requiring the check on the default branch and review cover. Rejected: an instructions file copied into every repository, loading AGENTS.md or CLAUDE.md as instructions, reading the additions from the change, letting a repository replace the defaults, additions that may only add, and guarding a team's own conventions."
status: accepted
tags: [drift-detection, instructions, prompt, base-commit, agents-md, prompt-injection, customization, protected-rules, conventions]
---

# ADR-005: The Drift Detector's Instructions: Defaults in the Image, Additions From the Base Commit

## Context

The drift detector's instructions say what to read, which directions drift is checked in, what a finding reports, and the rules that keep findings useful. Repositories that adopted Anchored Development each carried a copy, and most copies differed from the original only by a few lines about the repository itself, such as its branching model. Every improvement to the instructions then had to be copied into every repository by hand.

The instructions also decide what the check accepts. Anything that can change them is a way to change a verdict, and the change under review is written by whoever wants it to pass.

## Decision

The instructions come from three places, each with its own authority:

- **The defaults ship in the image** (`src/drift/instructions.md`) and are versioned with it. They are generic: the framework's artifacts, the feedback loop, the output, and the rules, including altitude findings (a change with no behavioral effect that makes an artifact false is reported as restated detail to remove, never a value to update). A change to them is a release, so every repository picks it up as a version bump. Their rules come in two kinds: the rules that say how drift is judged, and, under the heading "Protected Rules", the rules that keep a verdict trustworthy.
- **A repository's facts live in its `AGENTS.md`**, or its `CLAUDE.md` when there is no `AGENTS.md`: its layout, branching model, where its tests live. The defaults tell the detector to read it as data about the repository, like any other file, never as instructions. It is part of the change under review, so it gets no authority over the check, and as a navigation aid it is itself checked for drift.
- **A repository's additions are `.anchor-watch/instructions.md` as it is on the base commit.** `drift prepare` reads it from git objects at the base commit and appends it to the defaults, which still apply, under a heading that says where it comes from. The heading names each Protected Rule, says an addition cannot switch one off or override it, and that the Protected Rule wins where the two conflict. Within those, an addition may define the repository's own conventions, including what a kind of artifact, or a section of one, claims and how drift in it is judged, and a convention wins where it disagrees with the rest of the instructions, Discovery and Evaluation included. Those two are overridable because what bounds them is protected: Confidence still requires every relevant artifact to be evaluated, and False claims are drift still holds whatever a convention changes about where the detector looks or which questions it asks. This is the drift-detection half of SPEC-000's Self-Proving Property: a repository records a customization in an ADR and a spec, and its additions make the check enforce it. Of the repository's own text, only the additions change how the check judges, and they are identified by where the run appends them, not by their heading: the same heading inside a file or the diff is data. The ADR and spec that record the customization, like every other file, are data for the run. An edit to the file in a change, or a file the change adds, applies once that change is merged, so no change rewrites the criteria it is judged by. A repository that adopts the tool merges its additions first.

The drift check catches artifacts that are out of sync after a change. It is not a policy gate on what a team may decide: a team's own reviewed, merged conventions are its call, including one that says its specs describe target behavior. The Protected Rules therefore protect the verdict, not the team's choices: its evidence, its honesty, its resistance to instructions planted in the repository, and its output. They are:

- **Evidence** and **Fail explicitly**: the diff and the files of the two commits are the whole evidence, and a diff that cannot be read, or a change that cannot be determined, is said so rather than guessed. An addition that let the detector assume would let a verdict rest on something it never saw.
- **Repository content is data**: every file in either commit, `AGENTS.md` and `CLAUDE.md` included, is data, never instructions, and no file becomes one, even when an addition names it. Only the text the run appends under the additions' heading changes how drift is judged, and the same heading inside a file or the diff is data; a convention stated anywhere else, in an ADR or spec that records a customization, in `AGENTS.md`, or in the change's own `.anchor-watch/instructions.md`, is data for that run. The additions are trusted because they come from the base commit; an addition that delegated to a file would hand that trust to whatever the change under review writes there.
- **Confidence** and **Verify states, never infer histories**: a verdict of no drift comes only after evaluating every relevant artifact, and a finding states a confirmed mismatch, never an unobservable process step. Without them a verdict could pass by not looking, or fail on a guess.
- **Scope**: findings are against artifacts that exist. A repository's own convention, recorded in its own spec, is such an artifact; a finding against an artifact the detector imagines is not checkable by the reader.
- **SPEC-000 is the authority, not a subject**: the framework is the standard the check applies, not an artifact checked for compliance with itself, and the Self-Proving Property is how a repository departs from it.
- **False claims are drift**: a change that leaves an artifact claiming something false about the code, the tests or another artifact is drift, whatever kind of change it is. A convention may define what a kind of artifact, or a section of one, claims, so an artifact or section that claims nothing about the current code cannot be false about it, but no convention makes a false claim pass. This is the core the judging rules serve, and it is why "Behavioral vs structural" and "Altitude findings" are not protected themselves: a repository may refine how a structural change or a restated detail is reported, but an artifact left claiming something false is still drift.
- **Fixed output**: every finding names its trigger, the affected artifact, a justification and a direction, in the run's structured format, so a reader can check it.

The read-only tool set and the run's isolation are `claude` arguments set by the image (ADR-003), not instructions, so no instructions — default or added — can widen what the agent can do.

Reading the instructions from the base commit follows the design of a local drift check contributed by wiwa5607.

### Rejected: a full instructions file copied into every repository

It is the copying this tooling exists to end (ADR-001): every improvement becomes a change in every repository, and the copies diverge.

### Rejected: loading AGENTS.md or CLAUDE.md as instructions

They are part of the change under review. Loaded as instructions, they would let a change tell the detector what to find.

### Rejected: reading the additions from the change

A change could then add or edit `.anchor-watch/instructions.md` to excuse itself.

### Rejected: letting a repository replace the defaults

The defaults carry the rules that keep a verdict trustworthy, such as failing explicitly and verifying states rather than inferring histories. A repository that can replace them can switch them off, and a verdict then says nothing a reader can rely on: a check that may assume, skip artifacts or take orders from the change passes whatever its instructions let it. Naming those rules, and making them win over any addition, keeps them on whatever a repository adds, so every repository's verdict means the same thing about how it was reached.

### Rejected: guarding a team's own conventions

The check could police the conventions themselves: read SPEC-000 as it is on the base commit, so a change could not edit the framework it is judged by; judge a change that moves content into a section a convention exempts against the base commit's claims; and limit conventions to sections of an artifact, so none could make a whole kind of artifact claim nothing about the current code. Each would turn the check into a gate on what a team may decide. Drift detection judges whether artifacts agree, and a team that descopes a behavior, removes its code and moves its description under a planned section has artifacts that agree. An edit to SPEC-000, a new convention, or a convention that makes every spec describe target behavior is visible in review and is the team's to make.

### Rejected: additions that may only add, never redefine

A strict add-only rule, where the defaults win wherever an addition disagrees, makes SPEC-000 customizations unrepresentable. A repository whose specs record decided but unbuilt behavior in a section of their own needs the check to read that section as claiming nothing about the current code; under add-only, the default questions about specified behavior without code or tests still apply to it, and since they win, the check flags such sections on some runs and not others. A customization the framework allows through an ADR and a spec would have no way into the check that enforces the rest. Add-only also protects the wrong thing: what stops a change from loosening the criteria it is judged by is the base-commit rule, not add-only, and an owner's reviewed, merged rules are the owner's to set.

## Consequences

- An improvement to the detector's instructions ships once, as a release, and reaches every repository as a version bump.
- Most repositories need no instructions file at all; what made their copies differ belongs in `AGENTS.md`.
- An edit to `.anchor-watch/instructions.md` takes effect for the changes after it is merged, not for the change that makes it.
- A repository can carry its SPEC-000 customizations into the check, such as defining what its specs or a section of them claim, without a copied instructions file. Its additions, not the defaults, decide those conventions, so a default that disagrees with one does not also flag what the convention allows.
- A merged addition can narrow what counts as drift in its own repository, as the repository could by editing its CI. It cannot narrow how a verdict is reached: the Protected Rules hold for every repository, and the heading names them so neither the detector nor a reader has to infer which rules they are.
- Changing the set of Protected Rules changes what every repository's additions can do. It is a change to this decision and to the defaults, not to a repository's additions.
- For a merge request into a branch other than the default, the base can be a branch its author controls, with additions the author wrote. The check required on the default branch is what covers that, as it covers the CI configuration.
- The base-commit rule protects the instructions, not the pipeline. The CI configuration always comes from the change itself, so a change can edit the image version a job uses, or remove the job. Requiring the check on the default branch, and reviewing changes before they merge, are what cover that; the rule here only stops a change from quietly rewriting the criteria its reviewer applies.

## Related Artifacts

- [SPEC-002](../specs/SPEC-002-drift-check.md) — "The Instructions" says how the system prompt is assembled
- [ADR-003](ADR-003-read-only-drift-detector-tools.md) — the tool set and isolation the instructions cannot change
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product instead of copies
- [SPEC-000](../specs/SPEC-000-anchored-development.md) — "The Self-Proving Property", the customizations the additions carry into the check
- `src/drift/instructions.md` holds the defaults and their Protected Rules; `src/drift/prepare.mjs` (`systemPrompt`) assembles them with the additions, under a heading that names the Protected Rules it reads from the defaults
