---
name: spec
description: 'Executable tooling for Anchored Development specifications: validate frontmatter, regenerate docs/specs/INDEX.md and docs/decisions/INDEX.md, and guide the spec lifecycle (create, update, delete). Use after any spec creation, edit, rename, or deletion. Writing rules and philosophy live in the repository''s docs/specs/SPEC-000-anchored-development.md ("Writing Specs" section).'
compatibility: Needs Docker. Regenerates indexes with the anchor-watch image through the plugin's anchor-watch-local.
allowed-tools: Bash("${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index *)
---

# Spec Skill

## Writing Rules

Read the **Writing Specs** section of `docs/specs/SPEC-000-anchored-development.md` in this repository for all spec formatting, frontmatter, granularity, and lifecycle rules. Do not duplicate them here.

### Writing Conventions

Specs describe **observable behavior**, not implementation details. Write what a consumer, user, or operator would perceive — not how the code achieves it.

**The test:** if a developer could reasonably change this detail during normal development without needing a spec amendment, it's too specific for the spec. Specs should be stable across routine implementation adjustments.

A repository's own writing conventions live in its `AGENTS.md` (or `CLAUDE.md`). Read them before writing; where they differ from the conventions above, the repository's win.

## Lifecycle Operations

### Create

1. Scan `docs/specs/` for existing `SPEC-*.md` files.
2. Find the highest `NNN` number. Use `NNN + 1` for the new spec, zero-padded to three digits. SPEC-000 is reserved for the framework specification.
3. Name the file `SPEC-NNN-short-descriptive-slug.md` (lowercase, hyphens).
4. Include required frontmatter: `title`, `description`, `status`, `tags`, and every field the repository declares for specs. Read `.anchor-watch/index.json` if it exists: each field under `specs.fields` is required, with the one of its listed `values` that is true of the document; ask when that is not clear. SPEC-000 is exempt: never add a declared field to it.
5. No required body sections. Structure the body to serve the domain — lifecycle phases, scenarios, subsystems, or whatever makes the behavior clearest. Include a Related Artifacts section when relevant cross-references exist.
6. Set `status: accepted` unless the spec is a handoff for a future session (use `draft`). Draft is a local/branch-only state — the validator and CI block merging until every draft is resolved to `accepted`.
7. Run the validator.

### Update

Edit the spec in place. Never create a "superseded" replacement — Anchored Development keeps living documents, and git preserves history.

After editing, run the validator.

### Delete

Delete the file. Do not archive or mark superseded. Gaps in numbering are intentional — numbers are never reused.

After deleting, run the validator.

## Validator

### When to Run

After any spec creation, edit, rename, or deletion.

### How to Run

Regenerate both indexes with the plugin's `anchor-watch-local`, which runs `anchor-watch index` in the anchor-watch image with Docker:

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index
```

To check without writing, as CI's `index-check` job does:

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local" index --check
```

Run it from inside the repository, exactly as written and on its own: only that command is pre-approved, so don't chain `;`, `&&` or a pipe onto it. The exit code shows in the command's result.

### What It Does

1. **Validates** every spec in `docs/specs/` and every ADR in `docs/decisions/`: filename format, unique numbers, frontmatter presence and shape, required fields (`title`, `description`, `status`, `tags`, and any the repository declares in `.anchor-watch/index.json`, each with one of its allowed values), status values, and tags as a list of lowercase strings. ADRs must also have the required body sections (`Context`, `Decision`, `Consequences`). Every problem is reported against its file and line.
2. **Generates** `docs/specs/INDEX.md` and `docs/decisions/INDEX.md`, but only when validation passes with zero errors. Each declared field adds a column after Status.

The frontmatter is read strictly: one `key: value` per line, double- or single-quoted strings (a double-quoted string may continue onto following lines), and tags as a flow sequence such as `[api, auth]`. Tabs outside quoted strings, trailing comments, and an unquoted value YAML would read as a boolean, number or date are rejected; quote the value instead.

### On Failure

If the command exits non-zero, fix the reported errors before proceeding. Exit 1 from `--check` means an index is stale: run `index` and commit the result. Exit 2 means a document can't be read or validated: fix the document, never work around the validator.

**Draft status errors are never pre-existing conditions to ignore.** If the validator reports that a status is draft, which signals incomplete work, the current session must resolve it. Verify the spec reflects the codebase as it is, set `status: accepted`, and re-run the validator.
