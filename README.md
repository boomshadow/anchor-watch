# anchor-watch

[Anchored Development](https://anchored-dev.org) tooling: drift detection, and generating and checking spec
and ADR indexes, as one versioned Docker image with GitLab CI/CD components, GitHub Actions and a local
plug.

## What's in the image

- Alpine base, digest-pinned, with the `node` binary copied from a digest-pinned
  `node:<version>-alpine<X.Y>` build stage on the same Alpine release — the
  [Dockerfile](Dockerfile) is the line of truth for which versions those are
- [Claude Code](https://claude.ai) CLI on `PATH` as `claude` — a symlink to the official musl
  binary from [`@anthropic-ai/claude-code`](https://www.npmjs.com/package/@anthropic-ai/claude-code)'s
  platform package, installed at `/opt/claude-code`
- `git`, which drift detection uses to read the commits under review, and `bash` as the image's
  shell
- the `anchor-watch` command, which checks a change for drift (see [Drift detection](#drift-detection))
  and generates and checks the spec and ADR indexes (see [Indexes](#indexes)). It uses only Node's
  built-in modules.

Beyond these and Alpine's base `busybox`, nothing is installed for consuming jobs to call. The
[Dockerfile](Dockerfile) is the line of truth for the exact contents.

**No package manager.** `npm`, `npx`, `yarn` and `corepack` exist only in the build stage. They are
never needed at runtime — the `anchor-watch` command uses only Node's built-in modules, and `claude` is
a native binary. npm carries ~144 vendored dependencies of its own that nothing here can
patch — they are not in `package-lock.json` — so keeping it in the build stage is what holds the
runtime image's Critical/High count at zero.

## Usage

anchor-watch is one versioned product. The image does the work, and every integration is a small
plug that runs it at a pinned version, so a repository carries a version number instead of copies of
the tooling ([ADR-001](docs/decisions/ADR-001-one-versioned-product.md)).

| Where | Plug |
|---|---|
| A pipeline on gitlab.com | The `drift-check` and `index-check` [CI/CD components](#gitlab-on-gitlabcom) |
| A pipeline on another GitLab instance | The same components, [by mirror or by URL](#gitlab-on-another-instance) |
| A GitHub Actions workflow | The `drift-check` and `index-check` [actions](#github-actions) |
| A developer's machine | [`bin/anchor-watch-local`](#on-a-developers-machine) |
| A developer's `git push` | The [pre-commit hooks](#with-pre-commit) |
| Claude Code | The [`anchored-development` plugin](#in-claude-code) |
| Anything else that runs containers | [The image itself](#the-image) |

The current version is whatever the [releases page](https://github.com/boomshadow/anchor-watch/releases)
lists at the top. Every plug of a release names that release's image, so pick one version and use it
everywhere.

### GitLab on gitlab.com

The components are in the [CI/CD Catalog](https://gitlab.com/explore/catalog/boomshadow-dev/anchor-watch):

```yaml
include:
  - component: gitlab.com/boomshadow-dev/anchor-watch/drift-check@<version>
  - component: gitlab.com/boomshadow-dev/anchor-watch/index-check@<version>
```

- **`drift-check`** adds the `anchor-watch` job, which runs `anchor-watch drift` in merge request
  pipelines. It needs a [credential](#authentication).
- **`index-check`** adds the `index-check` job, which runs `anchor-watch index --check` the same way, on
  every branch including the default one. It needs no credential.

Both take two inputs: `stage` (default `test`) and `image` (default: the release's image on Docker Hub).
Point `image` at a mirror or a Dependency Proxy of the **same version** to avoid Docker Hub's pull limits,
for example `$CI_DEPENDENCY_PROXY_GROUP_IMAGE_PREFIX/boomshadow/anchor-watch:<version>`.

`drift-check` takes two more, both `false` by default:

- **`branch_pipelines: true`** also runs the drift check in the branch pipeline of every branch other
  than the default, until the branch has an open merge request; from then on its merge request pipelines
  run it, so each change is checked once. **A project with no merge requests must set it**, or it gets no
  drift check at all. That includes a pull mirror of a repository hosted elsewhere, such as a GitHub
  repository whose CI runs on GitLab:

  ```yaml
  include:
    - component: gitlab.com/boomshadow-dev/anchor-watch/drift-check@<version>
      inputs:
        branch_pipelines: true
  ```

- **`skip_renovate: true`** skips Renovate's branches (`renovate/...`), saving a Claude run per Renovate
  update. Checking them is what catches a version bump that leaves a document stating the old value, so
  skip them only if that cost matters more.

Anything else is set GitLab's usual way, with a job of the same name after the include
([docs](https://docs.gitlab.com/ci/yaml/includes/#override-included-configuration-values)):

```yaml
anchor-watch:
  allow_failure: true
```

The components set no `workflow:` rules. If your project's `workflow:` rules create no merge request
pipelines while you have merge requests open, override the jobs' `rules`: a branch with an open merge
request otherwise runs neither job.

Renovate's `gitlabci` manager updates `include: component:` versions, but it reads them from git tags,
and a tag whose release failed stays a tag with no image behind it. Extend this repository's
[Renovate preset](#renovate) so it offers only released versions.

### GitLab on another instance

A component can be included with `include: component:` only on the instance that hosts it. On GitLab
Self-Managed, use one of these.

**Mirror the project**, and include the components from the mirror by release tag with
`include: component:` and your instance's path. A component included by tag, commit or branch needs no
Catalog release ([component versions](https://docs.gitlab.com/ci/components/#component-versions)); only
`~latest` and partial versions do. The mirror cannot publish to its own Catalog anyway, since its tag
pipeline needs this project's build runners and Docker Hub credential, so turn off CI/CD on the mirror
and mirrored tags start no pipelines.

**Include the files by URL**, pinned to a release tag, with
[`include: cache:`](https://docs.gitlab.com/ci/yaml/#includecache) (GitLab 19.0 and later, up to a day) so
a pipeline does not depend on GitHub being reachable:

```yaml
include:
  - remote: https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/drift-check.yml
    cache: 1 day
  - remote: https://raw.githubusercontent.com/boomshadow/anchor-watch/<version>/templates/index-check.yml
    cache: 1 day
```

The same `inputs:` apply ([docs](https://docs.gitlab.com/ci/yaml/#includeinputs)). You can add
[`integrity:`](https://docs.gitlab.com/ci/yaml/#includeintegrity), a hash of the file, to verify it on
every run. Renovate cannot recompute that hash, so every update then needs it changed by hand.

Renovate does not find these URLs on its own; [the preset](#renovate) does.

Pull the image with credentials, or through a Dependency Proxy or registry mirror with the `image` input:
anonymous Docker Hub pulls are [rate-limited](https://docs.docker.com/docker-hub/usage/).

### GitHub Actions

Two Docker actions run the same commands as the components, in the release's image
([SPEC-003](docs/specs/SPEC-003-integrations.md), [ADR-008](docs/decisions/ADR-008-github-actions.md)):

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  anchored-development:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<a version or commit>
        with:
          fetch-depth: 0
      - uses: boomshadow/anchor-watch/actions/index-check@<version>
      - uses: boomshadow/anchor-watch/actions/drift-check@<version>
        env:
          CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

- **`drift-check`** runs `anchor-watch drift` on a `pull_request` event. It needs a
  [credential](#authentication) in the step's `env:`, from a secret; `ANTHROPIC_API_KEY` works too.
- **`fetch-depth: 0` is required.** `drift-check` reads the pull request's base and head commits and
  their history, and fetches nothing itself, so on `actions/checkout`'s one-commit-deep default it exits
  2 and says so.
- **`index-check`** runs `anchor-watch index --check`, needs no credential and runs on any event.
- **Not supported:** a checkout into a subdirectory (`actions/checkout`'s `path:`); the actions work in
  the job's workspace. `drift-check` also exits 2 on any event other than `pull_request`, a merge
  queue's `merge_group` included.
- **Dependabot's pull requests** get Dependabot secrets, not Actions secrets. Store the credential as a
  Dependabot secret too, and they are checked like any other change, which is what catches a version
  bump that leaves a document stating the old value. To skip them instead, give the `drift-check` step
  `if: github.actor != 'dependabot[bot]'`; without either, it exits 2 on them.

Read these before you use them:

- **This project's own CI is not on GitHub Actions.** Its pipelines run on GitLab, and these actions exist
  for repositories that do use GitHub Actions. The image's own tests cover what they run; no workflow in
  this repository runs them.
- **A pull request from a fork is skipped.** `drift-check` prints why, as a notice, and succeeds without
  checking: the check never runs a fork's change with the repository's credential. To check one, push
  the change to a branch in the repository and open the pull request from there. `index-check` runs on
  forks.
- **A required `drift-check` passes on a fork's pull request.** The skip is a success, so branch
  protection that requires the job is satisfied without a check. Bring a fork's change into a branch of
  the repository, where it is checked, before merging it.
- **Never turn on "Send secrets to workflows from fork pull requests".** On a private repository with
  that setting, a fork's pull request runs the fork's own version of the workflow with the repository's
  secrets, and the skip protects nothing. Never use `drift-check` in such a repository.
- **Never use them on `pull_request_target`.** That event runs with the repository's secrets on a fork's
  change; `drift-check` refuses it.
- **Anyone who can change a workflow can read its secrets.** The credential is as safe as the repository's
  write access: a branch can add a step that prints or sends it, which the check cannot prevent. Limit who
  can push, and use a credential for this job alone.
- **The pin is the release tag.** `@<version>` names the action files of that release, and they name the
  image of that release by its tag. Both stay put because this repository's release tags cannot be moved
  or deleted on GitHub (a ruleset) and Docker Hub's release tags are immutable
  ([ADR-006](docs/decisions/ADR-006-release-model.md)). That rests on this project's settings, which you
  cannot check from outside. GitHub's general advice is to pin a third-party action by commit; you can,
  with the commit a release tag points at, never one from `main`, at the cost of updating it yourself,
  since the preset follows release tags. A branch name is never a pin.
- **Give the workflow `contents: read`** and nothing more. Neither action writes to the repository or
  calls GitHub's API.

### Renovate

This repository ships a [Renovate preset](default.json). Extend it, pinned to a release
([presets](https://docs.renovatebot.com/config-presets/)):

```json
{
  "extends": ["github>boomshadow/anchor-watch#<version>"]
}
```

- It offers `include: component:` and GitHub Action versions only once their release exists, never a tag
  whose release failed.
- It updates remote-include URLs, and an `image` input that names `boomshadow/anchor-watch:<version>`
  under a mirror or proxy prefix.
- It updates the `ref` of a plugin marketplace a repository pins in `.claude/settings.json`.
- It offers the [pre-commit hooks](#with-pre-commit)' `rev` only once its release exists. Renovate's `pre-commit`
  manager is off by default; turn it on in your own config with `"pre-commit": { "enabled": true }`.
- It groups those into one update.

Renovate's preset manager proposes newer versions of the `#<version>` reference itself. It looks GitHub
releases and `github>` presets up on github.com wherever it runs, so give a Renovate instance outside
GitHub a github.com token for both, or it will be rate-limited
([docs](https://docs.renovatebot.com/getting-started/private-packages/#looking-up-changelogs)).

### On a developer's machine

[`bin/anchor-watch-local`](bin/anchor-watch-local) runs the same drift check with the developer's own
`claude` and its login: the image prepares the run and judges the result, and only the model call runs on
the host. It needs Docker and Claude Code, and nothing else.

```sh
bin/anchor-watch-local drift                         # this branch, from where it left origin's default branch
bin/anchor-watch-local drift --base main --head HEAD
bin/anchor-watch-local drift --head feature          # another branch, from where it left origin's default branch
bin/anchor-watch-local index                         # regenerate the indexes
```

It names the image of the release it came from, so take it from the same version as your components.
[SPEC-002](docs/specs/SPEC-002-drift-check.md) specifies it. The plug itself is
[`plugin/bin/anchor-watch-local`](plugin/bin/anchor-watch-local), inside the Claude Code plugin, and
`bin/anchor-watch-local` links to it.

### With pre-commit

This repository is a [pre-commit](https://pre-commit.com) hook repository. Its hooks run the local plug of
the release you pin, on the commit being pushed, so they need Docker, and `drift-check` needs Claude Code
too ([ADR-011](docs/decisions/ADR-011-pre-commit-hooks.md)):

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/boomshadow/anchor-watch
    rev: <version>
    hooks:
      - id: index-check
      - id: drift-check   # a Claude run on every push
      - id: index         # pre-commit run --hook-stage manual index
        stages: [manual]
```

```sh
pre-commit install --hook-type pre-push
```

| Hook | Stage | What it does |
|---|---|---|
| `index-check` | pre-push | Fails when either index is stale in the pushed commit |
| `drift-check` | pre-push | Checks the pushed branch for drift, from where it left `origin`'s default branch, as CI does |
| `index` | manual | Regenerates both indexes in the working tree |

- **What is pushed is what is checked.** A fix that is edited or staged but not committed does not pass, and
  pushing a branch other than the checked-out one checks that branch. Tags are not checked.
- **`drift-check` is recommended.** It catches drift before CI does, at the cost of a Claude run of the branch's
  whole change on every push. A change too large to check whole is refused with a request to split it. Skip it
  once with `SKIP=drift-check git push`, or every hook with `git push --no-verify`.
- **In a fork, keep the default branch in step with `upstream`.** The drift check compares with `origin`'s
  default branch; when the fork's has fallen behind, `upstream`'s later commits are judged as part of the change.
- **A failing hook stops the push:** drift or a stale index, and also no verdict, such as Docker not running,
  no `origin` remote for `drift-check` to compare with, or a branch with no `docs/specs` (push one such as
  `gh-pages` with `SKIP=index-check,drift-check`).
- **Don't edit while a push runs.** pre-commit sets unstaged changes aside until its hooks finish, minutes
  with `drift-check`, and an edit made meanwhile can be lost when it restores them. Commit or stash first.

pre-commit's own pre-push hook checks only the first ref a push updates, and `pre-commit install` refuses to
run in a repository that sets `core.hooksPath`. For either, install [`hooks/pre-push`](hooks/pre-push) as the
repository's pre-push hook instead, in `.git/hooks/` or the `core.hooksPath` directory: it runs the hooks once
for every pushed ref. It names no version, so a copy of it does not go stale.

[SPEC-003](docs/specs/SPEC-003-integrations.md) specifies the hooks.

### In Claude Code

This repository is a Claude Code plugin marketplace, `anchor-watch`, with one plugin,
`anchored-development`. Its skills replace the `spec` and `adr` skills a repository would otherwise copy
into `.claude/skills/`, and add one for the drift check:

| Skill | Use it to |
|---|---|
| `spec` | create, update or delete a spec, and regenerate or check the indexes |
| `adr` | create, update or delete an ADR, and regenerate or check the indexes |
| `drift-check` | run the drift check exactly as CI does, and reconcile the safe findings when asked |

The skills run the plugin's own copy of the local plug, so it needs Docker and Claude Code and nothing
installed by hand. Install it for yourself, pinned to a release:

```sh
claude plugin marketplace add boomshadow/anchor-watch#<version>
claude plugin install anchored-development@anchor-watch
```

Or enable it for everyone who works in a repository, in its committed `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "anchor-watch": {
      "source": { "source": "github", "repo": "boomshadow/anchor-watch", "ref": "<version>" }
    }
  },
  "enabledPlugins": { "anchored-development@anchor-watch": true }
}
```

The marketplace installs the plugin from the release it names, so it serves only released plugin
content whichever ref it was added at; the pin chooses which release. Claude Code applies those settings
once a developer trusts the folder, and each developer installs the plugin once with
`claude plugin install anchored-development@anchor-watch --scope project`. The
[Renovate preset](#renovate) moves the `ref` to each new release. Keep a repository's own writing
conventions in its `AGENTS.md`, which the skills read.
[SPEC-003](docs/specs/SPEC-003-integrations.md) specifies the plugin and
[ADR-009](docs/decisions/ADR-009-claude-code-plugin.md) records its design.

### The image

The image is published to Docker Hub as
[`boomshadow/anchor-watch`](https://hub.docker.com/r/boomshadow/anchor-watch), for `linux/amd64` and
`linux/arm64`. Pin the version tag. Release tags are immutable on Docker Hub, so once a version is
published its tag cannot be moved or deleted, and the tag always names the image that was released.
Each release lists its digest, for verifying a pull.

```yaml
anchor-watch:
  image: docker.io/boomshadow/anchor-watch:<version>
  script:
    - anchor-watch drift
```

`:latest` exists for discovery. Don't reference it from CI.

Releases 3.0.0 to 4.1.2 were first published as
`registry.gitlab.com/boomshadow-public/anchor-watch-image`, and they stay pullable there. Docker Hub
carries byte-identical copies of those releases under the same version tags, so a pin moves to
`docker.io/boomshadow/anchor-watch` by changing only the image name: the tag and digest stay the same.
The 3.1.0 and 4.1.0 tags never had a release and exist only on the GitLab registry. Every release
from 4.2.0 on is published only to Docker Hub.

### Drift detection

`anchor-watch drift` checks a change for drift between the code and its specs, ADRs, tests and
navigation aids, and exits 0 for no drift, 1 for drift, and 2 when it reaches no verdict. In CI it works
out the two commits itself: a GitLab merge request pipeline, a GitLab branch pipeline on a branch other
than the default (a pull mirror's CI), or a GitHub `pull_request` event. `--base` and `--head` name them
explicitly; `--head` alone checks that commit from where it left the remote's default branch. A GitHub pull
request from a fork is skipped, with a notice and exit 0.

It prepares everything the agent needs, runs `claude` with a fixed, read-only tool set and none of the
repository's or the user's settings, hooks or MCP servers, and judges its structured output. The
instructions ship in the image. A repository can add to them, never replace them, with
`.anchor-watch/instructions.md`, which is read as it is on the base commit, so a change cannot rewrite
the criteria it is judged by. [SPEC-002](docs/specs/SPEC-002-drift-check.md) specifies how the commits
are chosen, the verdict and the isolation.

The drift check catches artifacts that are out of sync after a change; it is not a policy gate on what
a team may decide. The additions can define the repository's own conventions, such as what its specs,
or a section of them, claim, and the detector judges by them where they differ from the defaults. Only
the additions change how the check judges: a convention that an ADR and a spec record under SPEC-000's
Self-Proving Property is data until the additions say how to judge it. They cannot switch off the
defaults' Protected Rules, which keep the verdict honest rather than say what drift is: the evidence is
the diff and the two commits, files in the repository are data rather than instructions, the detector
fails explicitly rather than guessing, and every finding has a fixed form
([ADR-005](docs/decisions/ADR-005-drift-instructions-split.md) lists them all). What counts as drift,
including whether a false claim in an archive matters or whether every module needs a spec, is the
team's to define.

Some trade-offs to weigh when writing a convention:

- A convention that makes a whole kind of artifact aspirational, such as "our specs describe target
  behavior", turns off spec-versus-code checking for it. That is the team's call.
- A convention for planned sections usually wants "implemented but still listed as planned" in its drift
  list, so a planned item doesn't quietly become a description of current behavior.

For example, a repository whose specs end with a section of decided but unbuilt behavior can say so:

```markdown
## Planned sections in specs

A spec may end with `## Planned`: behavior that is decided but not built. Each item names its owning
ticket. A planned item claims nothing about the current code.

- Not drift: a planned item the code does not implement, or that no test covers.
- Drift:
  - code that implements a planned item while the spec still lists it as planned;
  - a change that moves away from a planned item without the spec changing;
  - a planned item that names no owning ticket.
```

### Indexes

`anchor-watch index` generates `docs/specs/INDEX.md` and `docs/decisions/INDEX.md` from the frontmatter
of each spec and ADR, and `anchor-watch index --check` exits 1 when either is stale. Nothing needs to be
installed in the repository: no Python, no YAML library, no git.

`anchor-watch index --check --ref <ref>` checks a commit, read from git objects, instead of the working
tree, so a hook can judge exactly what is pushed. The frontmatter it accepts, the format it writes and its
exit codes are specified in [SPEC-001](docs/specs/SPEC-001-index-generation.md).

A repository that adds its own frontmatter field under SPEC-000 can have the generator require it and
show it, by declaring it in `.anchor-watch/index.json`. Each field has a fixed list of allowed values,
and gets a column after Status:

```json
{
  "decisions": {
    "fields": [
      { "name": "signoff", "column": "Signoff", "values": ["pending", "approved"] }
    ]
  }
}
```

Every ADR must then carry `signoff: pending` or `signoff: approved`, and `docs/decisions/INDEX.md` is
headed `| Number | Title | Description | Status | Signoff | Tags |`. `specs` declares fields for specs the
same way; they do not apply to SPEC-000, which stays a verbatim copy of the framework, and its cells are
empty. The file is read from the same tree as the documents, the working tree or the commit `--ref`
names, so every plug sees it. An unknown key, an unusable name, column or value, or an unreadable file
exits 2. Without it, the indexes are exactly as described above. [SPEC-001](docs/specs/SPEC-001-index-generation.md) specifies the file,
and [ADR-010](docs/decisions/ADR-010-declared-index-fields.md) says why it works this way.

### Moving from a copied runner

A repository that copied the drift detector's runner script, its instructions and the index generators
moves to the plugs once:

1. Delete the copied runner (`.claude/agents/scripts/ci-drift-detector.mjs`), its gitignore entry for the
   large-diff directory, and the `anchor-watch` job that ran it. Note that job's runner `tags:` and
   provider `variables:` first: step 4 needs them.
2. Keep what your copy of `drift-detector.md` says about this repository: put facts about the repository
   (its branching model, where its tests live) in `AGENTS.md`, and its own detector rules, including how
   the check judges the conventions its ADRs and specs record, in `.anchor-watch/instructions.md`
   ([example](#drift-detection)). Merge that first: it applies from the base commit. Then delete the copy.
3. Replace the index validation jobs with the `index-check` component, and regenerate both indexes once
   with `anchor-watch index`: its first line names the new generator. If your copied generator required
   extra frontmatter fields, such as an ADR sign-off state, declare them in
   [`.anchor-watch/index.json`](#indexes) first, so the generator enforces them and keeps their columns.
4. Include `drift-check`, with `branch_pipelines: true` if the project has no merge requests, and give
   its job what the old job gave Claude. Set a stored [credential](#authentication) as a masked,
   unprotected variable. Put the old job's runner `tags:` and provider `variables:` in a job named
   `anchor-watch` after the include, which GitLab merges into the component's job
   ([Amazon Bedrock](#amazon-bedrock) shows one). Dropped with the old job, they leave the check with
   no credentials, and it exits 2 on the next merge request.

### Authentication

The image runs Claude Code, which takes its credentials from the job's environment. Set the
variables for one provider.

#### Claude subscription

Run `claude setup-token` locally
([docs](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)). It signs in
through the browser and prints a long-lived token tied to your Claude subscription. Store it as a
**masked** CI/CD variable named `CLAUDE_CODE_OAUTH_TOKEN`, or on GitHub as a repository secret of that
name, passed to the `drift-check` step's `env:` ([GitHub Actions](#github-actions)).

Don't mark it **protected**. GitLab exposes protected variables only to pipelines on protected
branches and tags, and drift detection runs in merge request pipelines from feature branches — a
protected token is missing exactly where it is needed. An unprotected token is readable by anyone who
can push a branch whose CI configuration prints or sends it. Mark it masked and hidden, and limit who
can push branches ([CI/CD variable security](https://docs.gitlab.com/ci/variables/#cicd-variable-security)).

#### Amazon Bedrock

| Variable | Value |
|---|---|
| `CLAUDE_CODE_USE_BEDROCK` | `1` |
| `AWS_REGION` | The Bedrock region to call |
| `ANTHROPIC_MODEL` | A Bedrock inference profile ID or ARN for the model you have enabled |

Choose the model deliberately. It decides both the quality of drift detection and what each run
costs.

None of the three is a secret, so on GitLab they can be plain job `variables:`. Set them in a job named
`anchor-watch` after the include, which GitLab merges into the component's job, together with the
runner `tags:`:

```yaml
include:
  - component: gitlab.com/boomshadow-dev/anchor-watch/drift-check@<version>

anchor-watch:
  tags: [<a tag of the runners with AWS credentials>]
  variables:
    CLAUDE_CODE_USE_BEDROCK: "1"
    AWS_REGION: <region>
    ANTHROPIC_MODEL: <inference profile ID or ARN>
```

Project CI/CD variables work too, and need no masking for these three.

Claude Code resolves AWS credentials through the standard AWS SDK credential chain, so use whatever
your runners already provide: GitLab OIDC, EKS Pod Identity or IRSA on Kubernetes runners, or static
keys. When the runner supplies them, as Pod Identity and IRSA do, choosing the runner is choosing the
credentials: the job must run on the pool that has them, and its `tags:` are what put it there. On any
other runner the job has no credentials and exits 2. Static keys are secrets: store them as masked,
unprotected variables, as for a [subscription token](#claude-subscription). The IAM permissions Claude
Code needs are listed in [Claude Code on Amazon Bedrock](https://code.claude.com/docs/en/amazon-bedrock#iam-configuration).

## Versioning

[Semantic versioning](https://semver.org), without a `v` prefix. The git tag, the image tag, the
components' Catalog version and the version every plug names are the same string
([ADR-006](docs/decisions/ADR-006-release-model.md)).

- **MAJOR**: anything a consumer must change by hand — a component's inputs or job names, the
  `anchor-watch` command's options or exit codes, the drift verdict format, the path of
  `.anchor-watch/instructions.md`, the path or shape of `.anchor-watch/index.json`, the index format, a Node major, or a tool removed from the image
- **MINOR**: a new capability, or a change to the drift detector's default instructions
- **PATCH**: fixes, and base image, Claude Code, dependency and `apk` refreshes

## Releasing

Between releases every plug names the last release. A release pull request runs
`scripts/version.sh set <version>`, which rewrites the version every plug names, and adds
`release-notes/<version>.md`; its pipeline fails until both are there. Tagging its merge commit releases
it.

Publishing happens **only from a git tag**, and only once the image has passed its scans. A tag
pushed to this repository on `main` reaches the GitLab mirror where CI runs. The pipeline's first job
checks that every plug names the tag and that the release has notes; otherwise nothing is built. The
pipeline then builds `linux/amd64,linux/arm64` once and pushes the result to the mirror project's own
registry as a release candidate, and scans that candidate. Only when every security job passes is the
candidate copied to Docker Hub as `:<tag>` and `:latest` — copied, not rebuilt, so the image consumers
pull is the image that was scanned. Docker Hub therefore only ever holds images that passed. Nothing else
in the pipeline pushes to Docker Hub, and a tag whose scans fail publishes nothing: its version is
skipped, and the fix ships as the next one.

Once the image is published, the pipeline creates the GitLab release from
`release-notes/<version>.md`, which also publishes the components to the CI/CD Catalog under that
version, and a GitHub Actions workflow copies it as the GitHub release. The two are identical.

There is no `CHANGELOG.md`. The [releases page](https://github.com/boomshadow/anchor-watch/releases)
is the changelog, and a tag message carries a one-line summary and a link to its release rather than
the change list itself.

## Contributing

Pull requests and issues are welcome here, on GitHub. This repository is the source of truth; CI runs
on its GitLab pull mirror, [`boomshadow-dev/anchor-watch`](https://gitlab.com/boomshadow-dev/anchor-watch),
which reports back to each commit as the `ci/gitlab/gitlab.com` status. Pipelines run for branches in
this repository, not for forks.

## How this image stays current

Dependencies are pinned and [Renovate](https://docs.renovatebot.com) proposes the updates — the image is
never rebuilt on a timer. A timed rebuild of a fully-pinned image just replays cached layers: it changes
nothing except the manifest digest, which is precisely what breaks downstream pins.

| Component | Pin | Updated by |
|---|---|---|
| Base images (runtime `alpine`, build `node`) | digest | Renovate |
| npm dependencies | exact version + lockfile integrity hashes | Renovate |
| Claude Code CLI | `@anthropic-ai/claude-code` and its platform package — exact version + lockfile integrity hash | Renovate |
| Build toolchain (docker CLI image; BuildKit is pinned on the CI runners) | digest | Renovate |
| Scanner images (Syft, Grype) | digest | Renovate |
| `apk` packages | **unpinned, deliberately** | `apk upgrade` on every build, uncached |

Alpine drops old package versions from its repository as it moves, so pinning them breaks builds on a
schedule nobody controls. Instead, the build runs `apk upgrade`, patching packages the base image
already shipped, and the runtime stage is built with `--no-cache-filter runtime` so that layer is never
replayed from the registry cache — every release resolves `apk` against the repository as it stands
that day.

The base-image digest alone does not carry this. Alpine fixes packages in its repository without
rebuilding the base image, so the digest — and with it the layer's cache key — can sit still while a
CVE is fixed upstream. The weekly Grype scan against the published image is what reports that gap, and
cutting a release is what closes it.

The two base images are coupled: the runtime `alpine` must stay on the same major.minor as the build
stage's `node:…-alpineX.Y`, because the `node` binary is copied out of that stage and links against its
musl and `libstdc++`. A mismatch still builds and pushes — the failure surfaces later, when `node` starts
inside a consumer's pipeline.

Renovate does not see the coupling on its own. Docker versioning reads everything after the first hyphen
in `node:<version>-alpine<X.Y>` as a compatibility tag, so node is only ever offered another build on the
*same* Alpine release and cannot follow a minor bump, while the runtime `alpine` has no such constraint
and moves freely. Renovate's config compensates by teaching node a versioning that sorts the Alpine minor
and grouping the two into one merge request — and the `lint:base-lockstep` CI job fails the pipeline
whenever the two `FROM` lines disagree, which is what makes the coupling enforced rather than remembered.

## Security scanning

Every pipeline runs Grype against the lockfile. Release pipelines additionally build a Syft SBOM of the
release candidate and scan it before it is published; the weekly schedule does the same for the
published `:latest`. High and Critical findings fail the job, and on a release they stop the image
from reaching Docker Hub.

Accepted exceptions live in [`.grype.yaml`](.grype.yaml), one entry per CVE with a reachability
rationale, so a *new* finding in an already-excepted package still fails rather than hiding behind a
blanket rule. Every entry carries an `[expires:YYYY-MM-DD]` tag, and the `security:exception-audit` job
fails the build once one lapses — forcing the exception back into review instead of letting it rot.

## Building locally

```sh
docker build --target runtime -t anchor-watch .
```

A plain `docker build .` builds the `test` stage instead: the same image, then a check that node,
Claude Code and `anchor-watch` all start inside it, the test suite, and a check of this
repository's own spec and ADR indexes. CI builds that stage for both platforms on every branch, then
pushes the branch's image to the mirror project's own registry as `dev:<short sha>` and runs this
repository's `index-check` component in it.

## License

[MPL-2.0](LICENSE)
