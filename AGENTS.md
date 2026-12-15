# AI Tooling instructions

This repo builds and publishes the Docker image used by Anchored Development drift
detection CI jobs. The image pre-installs the Claude Agent SDK so consuming pipelines
don't install it on every run. Claude Code itself is the official musl binary the SDK
vendors as a platform-specific optional dependency — it is what the SDK spawns, and it
is symlinked onto `PATH` as `claude`.

The build is two-stage: `npm ci` runs in a `node:<version>-alpine<X.Y>` stage, and the
runtime is a bare `alpine` of the same release with the `node` binary copied in. npm is
build-time only, so the runtime image ships no package manager. The Dockerfile is the
line of truth for those versions — don't restate them here, or in the README.

Those two bases MUST stay on the same Alpine release: the copied `node` binary links
against the build stage's musl and `libstdc++`, and a mismatch fails inside a consumer's
pipeline rather than in this build. `lint:base-lockstep` enforces it.

This is a **public** repo and the image is pulled by projects outside this namespace.
Treat it as a reference implementation.

## Where things live

- **Source of truth:** github.com/boomshadow/anchor-watch. Branches, pull requests,
  issues and releases all live there. Work on a branch and open a pull request with
  `gh`; never push to the GitLab project.
- **CI:** gitlab.com/boomshadow-dev/anchor-watch, a pull mirror of the GitHub repo,
  runs `.gitlab-ci.yml` on the self-hosted runners. It has no merge requests, so a
  branch's pipeline is its validation, and the result is posted back to the GitHub
  commit as the `ci/gitlab/gitlab.com` status. The mirror overwrites anything that
  diverges from GitHub.
- **Mirror trigger:** `.github/workflows/gitlab-mirror.yml` runs on every push and
  waits until the mirror's copy of the pushed branch or tag points at the pushed
  commit. It requests a pull once, and again only after a pull has run without the
  commit. A request only moves the project up GitLab.com's shared mirror queue, so
  the pull can take tens of minutes when GitLab.com is busy; GitLab otherwise pulls
  every 30 minutes, and never more than once every five minutes. A newer push to the
  same ref cancels the run, and a deletion has nothing to wait for. It fails if the
  token is rejected or a pull that began while it waited fails; after 40 minutes
  without the commit it ends with a warning, since the requested pull stays queued.
- **Image:** Docker Hub, `docker.io/boomshadow/anchor-watch`. The repository, its
  immutable release tags and the CI credentials are managed in the opentofu repo.

## Files

- `Dockerfile` — the image definition
- `.gitlab-ci.yml` — lint, build, release-on-tag, security scanning, and the GitLab release
- `.github/workflows/` — the mirror trigger, and the GitHub release copied from the GitLab one
- `release-notes/<version>.md` — each release's notes, written before the version is tagged
- `.grype.yaml` — accepted, dated vulnerability exceptions
- `package.json` / `package-lock.json` — the Agent SDK baked into the image, and with
  it the Claude Code binary (an SDK platform package, integrity-hashed in the lockfile)

## Release model

Publishing happens **only from a git tag**. Branch pushes build for validation and
never push. Semver without a `v` prefix; the git tag and the image
tag are the same string.

A tag pipeline builds the image once and pushes it to the mirror project's own GitLab
registry as a release candidate (`docker:candidate`). The security stage scans that
candidate by digest, and only when every security job passes does `docker:publish`
copy it to Docker Hub — registry to registry, never rebuilt, and checked to carry the
scanned digest. Docker Hub only ever holds images that passed their scans. A tag whose
scans fail publishes nothing; its version is skipped and the fix ships as the next one.

Consumers pin `image:<version>@sha256:<digest>` — tag *and* digest. The tag says which
version a pin is, which is what lets Renovate propose the next one; the digest is the
integrity check. Release tags are immutable on Docker Hub, so a published tag can never
point at a different manifest.

The **GitHub release page is the changelog**, and the tag is a pointer to it. A tag
message is read one line at a time through `git tag -n`, by someone deciding what to
pin — a poor home for a change list, and one that cannot be corrected afterwards where
a release page can. So the tag carries a summary line and a link, and nothing else:

```
4.2.0 — published to Docker Hub as boomshadow/anchor-watch

Release notes: https://github.com/boomshadow/anchor-watch/releases/tag/4.2.0
```

The release URL is `/releases/tag/<tag>`, so it is known before the release exists. That
is what lets the tag point at one not yet created.

Every version has a GitLab release and a GitHub release with the same title and notes.
The tag pipeline creates the GitLab one (`release:gitlab`) from
`release-notes/<version>.md` plus the image reference pinned by digest, and only after
its scans pass and the image is published. `.github/workflows/github-release.yml` waits
for it and copies it to GitHub. Neither is ever created by hand.

### Cutting a release

1. In the pull request that prepares the release, add `release-notes/<version>.md`. The
   tag pipeline fails without it.
2. Once it is merged, tag `main` and push the tag to GitHub:

   ```bash
   git tag -a <version> -m "<summary line>

   Release notes: https://github.com/boomshadow/anchor-watch/releases/tag/<version>"
   git push origin <version>
   ```

3. The mirror picks the tag up, and its pipeline builds, scans, publishes and creates
   the GitLab release; the GitHub release follows. Watch the tag pipeline on the mirror,
   not the GitHub Actions run.

The tag must be annotated, and it must exist before any release does: a release tool
that is asked for a missing tag invents a lightweight one, with no message.

Write the notes as a short paragraph saying what the release is *about*, then the
changes themselves. Take the list from `git log --oneline <previous-tag>..<version>`
and keep all of it — completeness is the point, and a note that drops the dull commits
is worse at the one job it has months later, which is telling someone where a change
landed and why. Group by what a reader came for rather than by commit type, and where
a release has no theme, say so instead of inventing one.

A published tag is never moved or deleted: consumers pin to it. A GitHub ruleset blocks
moving or deleting release tags, and Docker Hub's immutable tags do the same for the
image, so removing a release means switching those guards off on purpose. The repair
for a bad release is the next version.

## Conventions

- Keep the image minimal. Only add packages required at runtime. Anything needed just
  to build belongs in the build stage, where it never reaches a published layer or an
  SBOM.
- **Pin everything that comes from outside the project**, by digest where the
  ecosystem has one: both base images, the build toolchain (the docker CLI image; the
  remote BuildKit is pinned on the runners), scanner images, and npm deps (exact
  versions, lockfile integrity hashes — this covers Claude Code itself, which ships as
  the Agent SDK's platform package).
- **Never `--omit=optional` on `npm ci`.** Claude Code is a platform-specific
  optionalDependency of the Agent SDK; omitting it builds an image that fails at spawn
  time rather than at build time.
- **The one deliberate exception is `apk`.** Alpine removes old package versions from
  its repository as it moves, so version-pinning them breaks builds unpredictably.
  What refreshes them instead is `apk upgrade` at build time plus
  `--no-cache-filter runtime` on the build and candidate jobs, which stops the layer
  being replayed from the registry cache. The base-image digest is not enough on its own:
  Alpine fixes packages in the repository without rebuilding the base image, so a
  digest bump may never come. The weekly Grype scan against the published image is
  the signal that a release is overdue. `hadolint` DL3018 is ignored for this reason
  — don't "fix" it, and don't drop the `--no-cache-filter` to speed a build up.
- **Alpine, not Debian, and this was measured.** On identical contents Debian slim
  carried 135 High/Critical findings against Alpine's 38. Don't switch back without
  re-measuring. `yq` was removed for the same reason: nothing consuming this image
  used it, and Alpine's Go-built `yq` alone accounted for 10 of the remaining fixable
  findings. Note that Alpine's `yq` is mikefarah/yq v4 while Debian's was the Python
  kislyuk/yq 3.x — different tools, incompatible syntax — so re-adding it is a
  behavioural change, not just a package add.
- **Never add a timed rebuild.** A fully-pinned image rebuilt on a timer replays
  cached layers and produces an identical image under a *new manifest digest*, which
  is what breaks downstream pins. Freshness comes from Renovate.
- Renovate maintains the pins. When adding a new external dependency, make sure it is
  in a form Renovate can see — a digest, a lockfile entry, or a
  `# renovate: datasource=… depName=…` annotation above a `RUN <NAME>_VERSION=` line.
- Vulnerability exceptions go in `.grype.yaml`, **one entry per CVE** with a concrete
  reachability rationale and an `[expires:YYYY-MM-DD]` tag. Never use a blanket
  `package: type:` rule here — per-CVE entries mean a new finding in an
  already-excepted package still fails the build. The `security:exception-audit` job
  enforces the expiry tags.
- Security jobs are **inlined**, not included from the private `ci-templates` project.
  `include: project:` resolves with the permissions of whoever runs the pipeline, so a
  private include would break CI for outside contributors and leak a private path into
  a public file. Keep them inline.
- Bumping the Agent SDK is not routine: it is a `0.x` package, so a minor bump can
  break the drift-detector scripts that consumers run inside this image. Smoke-test
  before releasing, and consider whether it warrants a MAJOR.
