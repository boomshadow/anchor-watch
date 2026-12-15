# anchor-watch

Pre-built Docker image for [Anchored Development](https://anchored-dev.org) tooling: drift detection in CI
pipelines, and generating and checking spec and ADR indexes.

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

The image is published to Docker Hub as
[`boomshadow/anchor-watch`](https://hub.docker.com/r/boomshadow/anchor-watch), for `linux/amd64` and
`linux/arm64`. Pin the version tag **and** the digest:

```yaml
anchor-watch:
  image: docker.io/boomshadow/anchor-watch:<version>@sha256:<digest>
  script:
    - anchor-watch drift
```

The current version is whatever the [releases page](https://github.com/boomshadow/anchor-watch/releases)
lists at the top, and each release lists its pinned reference, digest included. The digest is also
visible via:

```sh
docker buildx imagetools inspect docker.io/boomshadow/anchor-watch:<version>
```

**Pin the tag and the digest.** The tag says which version a pin is, so Renovate can propose the next
one and a reader can tell what they are running; the digest is the integrity check. Release tags are
immutable on Docker Hub — once a version is published, its tag cannot be moved or deleted — so neither
half can change underneath a pin.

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
explicitly.

It prepares everything the agent needs, runs the image's own `claude` with a fixed, read-only tool set
and none of the repository's or the user's settings, hooks or MCP servers, and judges its structured
output. The instructions ship in the image. A repository can add to them, never replace them, with
`.anchor-watch/instructions.md`, which is read as it is on the base commit, so a change cannot rewrite
the criteria it is judged by.

On a developer's machine, [`bin/anchor-watch-local`](bin/anchor-watch-local) runs the same check with
the developer's own `claude` and its login: the image prepares and judges, and only the model call runs
on the host.

```sh
bin/anchor-watch-local drift                         # this branch, from where it left origin's default branch
bin/anchor-watch-local drift --base main --head HEAD
```

The commands, how the commits are chosen, the verdict and the isolation are specified in
[SPEC-002](docs/specs/SPEC-002-drift-check.md).

### Indexes

`anchor-watch index` generates `docs/specs/INDEX.md` and `docs/decisions/INDEX.md` from the frontmatter
of each spec and ADR, and `anchor-watch index --check` exits 1 when either is stale. Nothing needs to be
installed in the repository: no Python, no YAML library, no git. In CI:

```yaml
index-check:
  image: docker.io/boomshadow/anchor-watch:<version>@sha256:<digest>
  script:
    - anchor-watch index --check
```

Locally, run it at the root of the repository, as your own user so the indexes it writes belong to you:

```sh
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/repo" -w /repo \
  docker.io/boomshadow/anchor-watch:<version> anchor-watch index
```

`anchor-watch index --check --ref <ref>` checks a commit, read from git objects, instead of the working
tree, so a hook can judge exactly what is pushed. The frontmatter it accepts, the format it writes and its
exit codes are specified in [SPEC-001](docs/specs/SPEC-001-index-generation.md).

### Authentication

The image runs Claude Code, which takes its credentials from the job's environment. Set the
variables for one provider.

#### Claude subscription

Run `claude setup-token` locally
([docs](https://code.claude.com/docs/en/authentication#generate-a-long-lived-token)). It signs in
through the browser and prints a long-lived token tied to your Claude subscription. Store it as a
**masked** CI/CD variable named `CLAUDE_CODE_OAUTH_TOKEN`.

Don't mark it **protected**. GitLab exposes protected variables only to pipelines on protected
branches and tags, and drift detection runs in merge request pipelines from feature branches — a
protected token is missing exactly where it is needed.

#### Amazon Bedrock

| Variable | Value |
|---|---|
| `CLAUDE_CODE_USE_BEDROCK` | `1` |
| `AWS_REGION` | The Bedrock region to call |
| `ANTHROPIC_MODEL` | A Bedrock inference profile ID or ARN for the model you have enabled |

Choose the model deliberately. It decides both the quality of drift detection and what each run
costs.

Claude Code resolves AWS credentials through the standard AWS SDK credential chain, so use whatever
your runners already provide: GitLab OIDC, EKS Pod Identity or IRSA on Kubernetes runners, or static
keys. The IAM permissions it needs are listed in
[Claude Code on Amazon Bedrock](https://code.claude.com/docs/en/amazon-bedrock#iam-configuration).

## Versioning

[Semantic versioning](https://semver.org), without a `v` prefix — the git tag and the image tag are the
same string.

- **MAJOR** — breaking for consumers: a Node major, a removed tool, a changed `PATH`/entrypoint, or a
  breaking change to the `anchor-watch` command, its exit codes, the drift verdict format or the index
  format
- **MINOR** — a tool added, a new `anchor-watch` command or option, or a change to the drift detector's
  default instructions
- **PATCH** — base image digest refresh, a Claude Code bump, an `apk` security refresh

## Releasing

Publishing happens **only from a git tag**, and only once the image has passed its scans. A tag
pushed to this repository on `main` reaches the GitLab mirror where CI runs. Its pipeline builds
`linux/amd64,linux/arm64` once and pushes the result to the mirror project's own registry as a
release candidate, then scans that candidate. Only when every security job passes is the candidate
copied to Docker Hub as `:<tag>` and `:latest` — copied, not rebuilt, so the digest consumers pin is
the digest that was scanned. Docker Hub therefore only ever holds images that passed. Nothing else in
the pipeline pushes to Docker Hub, branches build for validation only, and a tag whose scans fail
publishes nothing: its version is skipped, and the fix ships as the next one.

Once the image is published, the pipeline creates the GitLab release from
`release-notes/<version>.md`, plus the image reference pinned by digest, and a GitHub Actions workflow
copies it as the GitHub release. The two are identical.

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
repository's own spec and ADR indexes. CI builds that stage for both platforms on every branch.

## License

[MPL-2.0](LICENSE)
