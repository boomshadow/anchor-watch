---
title: "Index Generation"
description: "Behavioral expectations for `anchor-watch index`, which validates spec and ADR frontmatter and generates docs/specs/INDEX.md and docs/decisions/INDEX.md, and for `anchor-watch index --check`, which verifies the committed indexes against the working tree or against a commit read from git objects (--ref). Covers which documents are read, the frontmatter shape accepted and rejected, validation rules, the fields and columns a repository declares in .anchor-watch/index.json, read from the same tree as the documents, the exact index format, what is written, exit codes, and the command's --help and --version."
status: accepted
tags: [index-generation, frontmatter, validation, cli, check-mode, git-ref, exit-codes, specs, adrs, declared-fields, customization, configuration]
---

# Index Generation

SPEC-000 requires every repository that follows Anchored Development to keep `docs/specs/INDEX.md` and `docs/decisions/INDEX.md`, generated from the frontmatter of each spec and ADR. `anchor-watch index` is that generator, and `anchor-watch index --check` is how a CI job or a hook verifies that the committed indexes are current. Both run from the anchor-watch image, so nothing is installed in the repository that uses them. See ADR-002 for why there is one generator and why it lives in the image.

## The `anchor-watch` Command

The image puts `anchor-watch` on `PATH`. It runs at the root of the repository it works on, which is its working directory.

- `anchor-watch --help` prints the commands and exits 0. `anchor-watch <command> --help` prints that command's usage and exits 0.
- `anchor-watch --version` prints the version the image was built as: the release tag for a published image, and `dev` for any other build.
- Exit codes follow one convention across commands: 0 for success, 1 when a check finds the problem it exists to find, and 2 when the command cannot do its job. No command, an unknown command, an unknown option or a missing option value is a usage error: the usage is printed to standard error and the exit code is 2.

## Modes

| Invocation | Reads | Writes | Exit codes |
|---|---|---|---|
| `anchor-watch index` | The working tree | Each index whose content changes | 0 written or up to date; 2 an index cannot be produced |
| `anchor-watch index --check` | The working tree | Nothing | 0 both indexes up to date; 1 an index is stale or missing; 2 an index cannot be produced |
| `anchor-watch index --check --ref <ref>` | The commit `<ref>` resolves to, from git objects | Nothing | as for `--check` |

`--ref` accepts anything git resolves to a commit: a branch, a tag, a SHA or an expression such as `HEAD~1`. It applies only with `--check`, because indexes are only ever written to the working tree; `--ref` without `--check`, or with no value, is a usage error.

In every mode, the repository's configuration (`.anchor-watch/index.json`, see [Declared Fields](#declared-fields)) is read from the same place as the documents: the working tree, or the commit `<ref>` resolves to.

With `--ref`, the check reads the committed state and nothing else. A fix that is edited or staged but not committed does not count, a dirty working tree does not matter, and a branch other than the checked-out one can be checked. This is what lets a pre-push hook judge exactly the commit being pushed. The command must then run at the top level of the repository's work tree; run anywhere else, it exits 2. A ref that does not resolve to a commit exits 2.

git refuses to read a repository that belongs to another user unless that repository is listed in git's `safe.directory` setting. Listing it is the repository owner's decision, so the command never sets it, with one exception: in a GitHub Actions job (`GITHUB_ACTIONS` is `true`), when the repository is the job's own checkout, the directory `GITHUB_WORKSPACE` names, by real path, every git call the command makes lists that one directory, on git's command line (ADR-008). When git refuses, the command exits 2 and says to run as the repository's owner, which in a container means passing that user, for example `docker run -u "$(id -u):$(id -g)"`; in GitHub Actions, it says instead that only the job's own checkout is trusted, and that a checkout anywhere else, such as a subdirectory, is not supported.

Without `--ref`, the working tree is read as it is on disk, and git is not needed.

`docs/` and `docs/specs/` must exist where the command reads; if either does not, the command exits 2 and says to run it at the root of a repository that follows Anchored Development. `docs/decisions/` may be absent: it then has no ADRs, its index has no rows, and writing the index creates the directory.

Symbolic links are never followed, in either mode. If `docs/`, `docs/specs/` or `docs/decisions/` is a symbolic link, or a file, the command exits 2 and says it must be a real directory; nothing is read or written through it.

## Documents

In each directory, every file whose name starts with `SPEC-` (in `docs/specs/`) or `ADR-` (in `docs/decisions/`) and ends in `.md` is a document. Subdirectories are not read, and other files, including `INDEX.md`, are ignored.

Each document must:

- be a regular file, not a symbolic link;
- be named `SPEC-NNN-slug.md` or `ADR-NNN-slug.md`, where `NNN` is three digits and the slug is letters, digits, underscores and hyphens;
- use a number no other document in its directory uses;
- be valid UTF-8, with no byte order mark;
- open with frontmatter: a first line that is exactly `---`, closed by the next line that is exactly `---`. Lines may end in LF or CRLF.

An ADR's body must also contain a Markdown heading (any level) for each of **Context**, **Decision** and **Consequences**. The heading's word must be whole: a heading such as `## Contexts`, where a letter, digit or underscore in any script follows, does not count.

## Frontmatter

The frontmatter is read as the flat subset of YAML that SPEC-000's frontmatter uses, and anything outside that subset is rejected rather than guessed at. Accepted:

- One `key: value` per line, at the top level, with spaces after the colon. A key is an ASCII letter or underscore followed by any number of ASCII letters, digits, underscores and hyphens.
- Double-quoted strings. They may continue onto following lines; line breaks fold the way YAML folds them, so a single break becomes a space. `\"` and `\\` are the only escapes read.
- Single-quoted strings on one line, with no escapes.
- Plain (unquoted) strings.
- Flow sequences on one line, such as `tags: [a, "b c", 'd']`, whose items are plain or quoted strings. A trailing comma is allowed.
- Tabs inside a quoted string.
- Blank lines, and lines that are entirely a comment.

Rejected, with the file and line:

- indented lines, including block sequences (`- item`) and plain strings continued onto the next line;
- any other escape (such as `\t`), an escaped single quote (`''`), and a single-quoted string that continues onto the next line;
- text after a closing quote or bracket, including a trailing comment;
- block scalars (`|`, `>`), anchors, aliases, tags, flow mappings and nested sequences;
- a plain string YAML would not read as one plain string: one that starts with an indicator character, contains `: ` or ` #`, or ends with `:`. In a flow sequence, a plain item also may not start with `:` or contain `?`, `,`, brackets or braces;
- a tab anywhere outside a quoted string: as indentation, after a colon, before or after a value, inside a flow sequence or in a plain string. YAML does not accept tabs as indentation or separators, so spaces are required;
- a carriage return that does not end a line, or a Unicode line or paragraph separator, since YAML reads each as a line break;
- a key that appears twice;
- a character YAML does not allow in a document.

Keys beyond the four required ones are allowed, since SPEC-000 lets teams add fields, and are read by the same rules. Their values are not used unless the repository declares them (see [Declared Fields](#declared-fields)).

## Validation

Every document must have the four required fields, each with a value:

- **`title`** and **`description`**: strings.
- **`status`**: `accepted`. `draft` is rejected, because a draft signals incomplete work that must reach `accepted` before it merges; any other value is rejected too.
- **`tags`**: a non-empty flow sequence of lowercase strings.

A plain value that YAML would read as something other than a string — a boolean such as `yes`, a number, a time such as `1:30`, or a date — is rejected in a required field and in a tag, with a message to quote it. A plain null, such as `~` or an empty value, counts as a missing field.

Every document is validated in one run, and every problem found is reported, naming its file and, where it has one, its line. Frontmatter that cannot be read reports its first unreadable line. When there is any problem, no index is written and the command exits 2.

## Declared Fields

A repository that adds a frontmatter field under SPEC-000 can have the generator require it and show it, by declaring it in `.anchor-watch/index.json`. See ADR-010 for why the declaration is a file, read from the documents' own tree, and limited to fixed lists of values.

```json
{
  "decisions": {
    "fields": [
      { "name": "signoff", "column": "Signoff", "values": ["pending", "approved"] }
    ]
  }
}
```

- The file is plain JSON. Its top level has at most two keys, `specs` and `decisions`, one for each set of documents. Each holds `fields`, an ordered list of the fields that set requires.
- Each field has exactly three keys: `name`, the frontmatter key; `column`, the heading of its column in that set's index; and `values`, the strings it may hold.
- Every document in the set must have each declared field, as a string that is one of its values, compared exactly. A field that is missing or a plain null, a list, a plain value YAML would read as something other than a string (`signoff: yes`; `signoff: "yes"` is the string), or a value not in the list is reported with the file and, where the field is present, its line, like a problem with a built-in field.
- A field declared for one set is not required of the other.
- Fields declared for specs do not apply to SPEC-000, the framework's own spec, which a repository keeps as a verbatim copy. It is not checked for them, and its cells in their columns are empty. Every other spec, and every ADR, is checked.

The file is read only from a `.anchor-watch` that is a real directory of the repository. A `.anchor-watch` that is a symbolic link, a file, or a submodule (under `--ref`, a submodule entry in the commit; in the working tree, a directory with its own `.git`) holds no configuration, and nothing is read through it.

Without the file, or with no fields declared, every document is validated and every index is written exactly as if the file did not exist. Undeclared extra fields stay unchecked.

The file is checked before any document is read, and every problem it finds is reported in one run, naming the setting it is about. Any problem exits 2 and writes nothing. Rejected:

- a file that is not valid JSON, is not valid UTF-8, starts with a byte order mark, or is over 64 KiB;
- an `index.json` that is a symbolic link or not a regular file; nothing is read through a link;
- a top level that is not an object, and any key not listed above, at any level;
- a set without `fields`, or `fields` that is not a list;
- a field without all three keys;
- a `name` that is not a lowercase frontmatter key (a lowercase letter or underscore, then lowercase letters, digits, underscores or hyphens), that is `title`, `description`, `status` or `tags`, or that the set declares twice;
- a `column` that is empty or not a string; that contains `|`, a control character, a character the frontmatter reader rejects (such as a lone surrogate or U+FFFE), or whitespace other than single spaces between words; or that repeats, ignoring case, a built-in heading (`Number`, `Title`, `Description`, `Status`, `Tags`) or another declared column of the set;
- `values` that is not a non-empty list of non-empty strings, a value listed twice, or a value with a control character, a character the frontmatter reader rejects, or whitespace other than single spaces between words. Every value accepted can be written in a document as a double-quoted string.

A key that appears twice in one JSON object keeps its last value, as JSON reads it, and is not reported.

## Index Format

Each index is exactly:

```markdown
<!-- AUTO-GENERATED by anchor-watch index — do not edit manually -->

# Specifications

| Number | Title | Description | Status | Tags |
|--------|-------|-------------|--------|------|
| [SPEC-000](SPEC-000-anchored-development.md) | … | … | accepted | … |
```

- The first line is that comment, word for word, for both indexes. It carries no version, so upgrading anchor-watch does not change any index.
- The heading is `# Specifications` for specs and `# Architecture Decision Records` for ADRs.
- The columns are Number, Title, Description, Status and Tags. A set's declared fields add one column each, between Status and Tags, in the order the file declares them, so the ADR index of the example above is headed `| Number | Title | Description | Status | Signoff | Tags |`. Each separator cell is a run of hyphens two longer than its heading, counted in characters (Unicode code points).
- There is one row per document, in ascending number order. The number links to the document's file name.
- In the title, description, tag and declared cells, every run of whitespace, line breaks included, becomes a single space, leading and trailing whitespace is dropped, and `|` is escaped as `\|`. Tags are joined with `, `.
- The file ends with a single newline after the last line of the table.

A directory with no documents gets an index with the header, heading and table header, and no rows.

## Checking and Writing

`--check` compares each index with the content the documents produce, byte for byte, as whole files: any difference, the first line included, makes the index stale, and a missing index is stale. An index is never decoded, so one that starts with a byte order mark, or is not valid UTF-8, is stale, and writing replaces it. It reports each index as up to date, stale or missing, and says to run `anchor-watch index` and commit the result.

`anchor-watch index` writes an index only when its content changes, and reports each index as written or up to date, with its number of entries. An `INDEX.md` that is a symbolic link or a directory is neither read nor written through; the command exits 2.

## Related Artifacts

- ADR-002 — one generator, in the image, using only the language runtime's built-in modules
- ADR-010 — declared fields: a file of fixed value lists, read from the documents' own tree
- ADR-001 — anchor-watch as one versioned product
- ADR-008 — the GitHub Actions, and why a GitHub Actions job's own checkout is trusted for git
- Tests live in `test/` and follow the naming pattern `*.test.mjs`. They run the command in throwaway repositories: `index.test.mjs` covers the modes, validation, the index format, `--ref`, the refusal of a repository owned by another user, and trusting only a GitHub Actions job's own workspace; `index-fields.test.mjs` covers declared fields: their validation, columns and order, SPEC-000's exemption, `--check` and `--ref` with a configuration, a `.anchor-watch` that is not a real directory, every rejected configuration, and output identical to having none; `frontmatter.test.mjs` covers the frontmatter subset. The Dockerfile's test stage runs them in the built image and checks this repository's own indexes.
