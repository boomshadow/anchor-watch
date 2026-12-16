---
title: "A Repository Declares Extra Index Fields in .anchor-watch/index.json, Read From the Documents' Own Tree"
description: "A repository that adds a frontmatter field under SPEC-000's Self-Proving Property declares it in .anchor-watch/index.json, a plain JSON file: per document set (specs, decisions), an ordered list of fields, each with a frontmatter name, a column heading and a fixed list of allowed string values. anchor-watch index then requires the field on every document of that set and renders it as a column after Status. The file is read from the same tree as the documents (the working tree, or the commit --check --ref names), not the base commit, and only from a .anchor-watch that is a real directory. Unknown keys, unusable names, columns and values, and an unreadable file exit 2. Declared spec fields do not apply to SPEC-000, a verbatim copy of the framework. No file means output identical to having none. Rejected: rendering every unknown frontmatter field as a column, free-form validation such as regular expressions or scripts, reading the file from the base commit, each repository keeping a copied generator, and declaring the fields as component inputs."
status: accepted
tags: [index-generation, frontmatter, validation, customization, configuration, declared-fields, self-proving]
---

# ADR-010: A Repository Declares Extra Index Fields in .anchor-watch/index.json, Read From the Documents' Own Tree

## Context

SPEC-000 lets a team add frontmatter fields, and its Self-Proving Property says how a team customizes the framework: an ADR for the reason, a spec for the convention, then tests and drift detection that enforce it. Before anchor-watch, a repository that customized its frontmatter enforced the customization in its own copy of the index generator.

`anchor-watch index` is the one generator (ADR-002), shipped in the image and run by every plug (ADR-001). It validates a fixed set of required fields and renders fixed columns, and it reads, but ignores, every other field. A self-managed GitLab adopter moving from copied tooling (issue #34) has ADRs that each carry `signoff: pending` or `signoff: approved`, independent of `status`: a decision can be validated direction and still await its stakeholders' approval. Its copied generator failed an ADR whose `signoff` was missing or had another value, and gave its ADR index a Signoff column after Status. With the shared generator the field is no longer enforced, and the committed index no longer matches the generated one, so the repository has to choose between staying on copied tooling and dropping its convention.

## Decision

A repository declares the extra fields it requires in `.anchor-watch/index.json` (SPEC-001, "Declared Fields"):

```json
{
  "decisions": {
    "fields": [
      { "name": "signoff", "column": "Signoff", "values": ["pending", "approved"] }
    ]
  }
}
```

- **Declarative, and limited to fixed lists of values.** Each field names its frontmatter key, its column heading and the strings it may hold. A declared field is required on every document of its set and must be a plain string, read by the same rules as the built-in fields, that is one of its values. A fixed list covers the customizations seen so far, such as a sign-off state, an owner or a tier, and keeps the generator deterministic and its output a pure function of the documents and this file.
- **One key per document set, each holding `fields`.** `specs` and `decisions` name the two sets the generator reads, and the `fields` level leaves room for another per-set setting to be added without changing the shape of an existing file.
- **Plain JSON.** Node reads it with a built-in module, so the image gains no dependency (ADR-002), and its grammar leaves nothing to guess at, unlike a second YAML subset.
- **Columns after Status, in declared order.** The built-in columns keep their place, and a declared column sits next to the status it qualifies. Cells go through the same whitespace and `|` handling as every other cell.
- **Read from the same tree as the documents.** The working tree for `anchor-watch index` and `--check`, and the commit for `--check --ref`. An index describes the commit it lives in, so the commit's own configuration is the one that describes it; generation stays deterministic, and every plug, whether a component, a GitHub Action, the local plug or a hook, sees the same file and gets the same result. A change to the file is reviewed like any other file in the change. This is the same trust the copied generators had: they too came from the change.
- **Validated before any document.** Unknown keys, missing keys and values of the wrong type; a name that is not a lowercase frontmatter key or that reuses a built-in field; duplicate names, values, or columns ignoring case; empty values; a column heading or value that would break the table or that no document could hold; invalid JSON, a byte order mark, a file over 64 KiB, and an `index.json` that is a symbolic link or not a regular file all exit 2 with a message naming the setting. A misspelt key or name is reported rather than quietly declaring nothing. A key repeated in one JSON object is not: JSON keeps its last value, and detecting it would mean a JSON reader of the generator's own.
- **Only from a real `.anchor-watch` directory.** A `.anchor-watch` that is a symbolic link, a file or a submodule holds no configuration, in the working tree and under `--ref` alike, and nothing is read through it. The drift check likewise finds no instructions through a symbolic link, and the rule keeps the two modes in agreement.
- **SPEC-000 is exempt from declared spec fields.** A repository keeps SPEC-000 as a verbatim copy of the framework's spec, so requiring a repository's own field of it would force an edit to the copy. Its cells in declared columns are empty. ADRs have no such document, so declared ADR fields apply to every ADR.
- **No file, no change.** A repository without the file, or without a real `.anchor-watch` directory, or with no fields declared, gets indexes byte-identical to those it had before the file existed, so adopting a release that reads it changes nothing for a repository that does not use it.

### Rejected: rendering every unknown frontmatter field as a column

It needs no configuration, but it is implicit: a field added for some other purpose, or a misspelt one, becomes a column in every index, and nothing can say a field is required or which values it may take. The adopter's need is enforcement first and a column second.

### Rejected: free-form validation, such as regular expressions or scripts

A pattern or a script per field covers more conventions, but it is scope creep: it turns a generator into a policy engine with its own language to specify, test and keep compatible. A script also means executing repository code inside the generator, which every plug runs, some of them with access to a pipeline's environment. Fixed lists of values cover the known need; a wider one can be argued for when it appears.

### Rejected: reading the configuration from the base commit

The drift detector reads `.anchor-watch/instructions.md` from the base commit so a change cannot rewrite the criteria it is judged by (ADR-005). An index is different: it is a generated description of the commit it lives in, not a judgment of a change. Reading the configuration from the base commit would make the same commit's index depend on which commit it is compared with, break `anchor-watch index` in a working tree and `--check --ref` in a hook, which have no base commit, and leave a change that declares a field unable to carry the index that field produces: its own check would expect the index without the column. The file is still reviewed, as part of the change that edits it.

### Rejected: each repository keeping a copied generator

It is the copying ADR-001 and ADR-002 exist to end: every fix to frontmatter reading or the index format has to reach every copy by hand, and copies drift from the format the rest of the tooling expects.

### Rejected: declaring the fields as inputs on the components

An input exists only in CI. The local plug, the skills and pre-commit hooks run `anchor-watch index` without one, so they would write an index that CI then calls stale, and the same commit would get a different result depending on the path. A file in the repository is seen by every path.

## Consequences

- A repository that customized its frontmatter under SPEC-000 can move to the shared generator without dropping the customization: it declares the field, and the generator enforces it and shows it.
- The repository's own ADR and spec for the customization remain its record of why; `.anchor-watch/index.json` is the enforcement, and drift detection treats it like any other file in the change.
- SPEC-000 never carries a repository's declared spec fields, so its copy stays verbatim.
- Customizations that need more than a fixed list of values, such as a free-text field with a format, are not enforced by the generator.
- The file's path and shape are part of what a consumer depends on: changing either is a major release (ADR-006).
- A repository that does not use the file sees no change in its indexes.

## Related Artifacts

- [SPEC-001](../specs/SPEC-001-index-generation.md) — "Declared Fields" specifies the file, its validation and the columns
- [ADR-002](ADR-002-one-index-generator-in-the-image.md) — one generator in the image, using only Node's built-in modules
- [ADR-001](ADR-001-one-versioned-product.md) — one versioned product instead of copies
- [ADR-005](ADR-005-drift-instructions-split.md) — why the drift detector's additions, unlike this file, come from the base commit
- `src/index/config.mjs` checks the file; `src/index/generate.mjs` reads it and applies it; tests live in `test/index-fields.test.mjs`
