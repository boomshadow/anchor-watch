# Two stages, and the split is the security control rather than a size trick.
#
# npm exists only to run `npm ci`, which installs Claude Code's native binary from
# the lockfile. It is never invoked at runtime -- the `anchor-watch` command uses
# only Node's built-in modules, and `claude` is a native binary. But npm ships ~144
# vendored dependencies of its own inside the node image -- half the SBOM, and the
# source of most of its Critical/High findings (node-tar, brace-expansion, undici,
# ip-address). None of them are fixable here: they are not in package-lock.json,
# and for several no published node base carries the patched version at all.
# Leaving the builder behind deletes that entire class of finding instead of
# suppressing it one advisory at a time.
#
# Alpine, not Debian. On identical contents Debian slim was measured at 135
# High/Critical findings against a far smaller count on Alpine, mostly because
# Alpine simply ships fewer packages.

# ─────────────────────────────────────────────────────────────────────────────
# Stage 1: build. Exists to run `npm ci` and nothing else, so it installs no
# packages -- everything the runtime needs is installed in stage 2.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f AS build

WORKDIR /opt/claude-code
COPY package.json package-lock.json ./

# NEVER add --omit=optional. The Claude Code binary ships as a platform-specific
# optionalDependency of @anthropic-ai/claude-code
# (@anthropic-ai/claude-code-linux-<arch>-musl); omitting optional dependencies
# produces an image with no `claude` at all.
#
# --ignore-scripts: the main package's postinstall only copies that same binary
# into place, and the image links it directly instead (below). No install script
# from the registry runs at build time.
RUN npm ci --ignore-scripts

# ─────────────────────────────────────────────────────────────────────────────
# Stage 2: runtime. Bare Alpine plus the node binary, which is the pattern the
# official nodejs/docker-node BestPractices guide recommends for exactly this.
#
# This base MUST stay on the same Alpine major.minor as the node image above --
# the node binary is copied out of that image and links against its musl and
# libstdc++. A mismatch is not caught by the build: the binary loads against
# whichever libraries stage 2 happens to ship, so the failure surfaces in a
# consumer's pipeline rather than here.
#
# Two mechanisms hold the pair together, because a comment cannot:
#   * `lint:base-lockstep` in .gitlab-ci.yml compares the Alpine version in both
#     FROM lines and fails the pipeline when they disagree. This is the backstop
#     and it is not optional -- if the FROM lines are ever reshaped, update the
#     check rather than deleting it.
#   * Renovate proposes the two together. Docker versioning reads everything
#     after the first hyphen in `node:<ver>-alpine<X.Y>` as a compatibility tag
#     and will only ever offer another `-alpine<X.Y>` build, so node cannot
#     follow an Alpine minor on its own. The Renovate config teaches node a
#     regex versioning that sorts the Alpine minor, and groups it with this
#     image -- see packageRules in boomshadow-dev/personal/renovate.
# ─────────────────────────────────────────────────────────────────────────────
FROM alpine:3.24@sha256:be2656061b536c1883c4034790e21d0a09c5aaaf51968b89368a3c0371ea2c9a AS runtime

# `apk upgrade` first: the base image is a point-in-time snapshot, so packages it
# already contains can carry fixed CVEs that `apk add` alone would never touch.
# Upgrading at build time clears those.
#
# Deliberately NOT version-pinned. Alpine drops old package versions from the
# repository as it moves, so pinning here breaks the build on a schedule nobody
# controls. hadolint DL3018 is ignored in CI for this reason.
#
# What keeps the layer honest is that a release never reuses it. `docker:candidate`
# passes `--no-cache-filter runtime`, so this stage rebuilds against the current
# Alpine repository on every tag -- which is also why the stage carries a name.
# The digest-pinned base above is not enough on its own: Alpine fixes packages in
# the repository without rebuilding the base image, so a CVE can be fixed upstream
# while the base digest -- and with it this layer's cache key -- never moves. The
# weekly Grype scan against the published image is what reports that state.
#
# bash is required by the SHELL directive below. libstdc++ and libatomic are what
# the copied node binary links against beyond musl (`ldd node` also resolves
# libgcc_s, which comes in as a libstdc++ dependency). libatomic is needed on
# x86_64 only -- the aarch64 binary does not link it -- but it is installed on both
# so the two platforms stay one package list. Nothing fails at build time when a
# library is missing: node exits on start in the consumer's job, which is why the
# smoke stage below runs it on both platforms.
#
# The `node` user is created for parity with the official node image, which also
# creates it and also does not switch to it. Jobs still run as root: GitLab's helper
# container clones the repository as root, and a non-root job user then trips git's
# dubious-ownership guard, which would break the drift detector's git calls. Running
# non-root additionally requires FF_DISABLE_UMASK_FOR_DOCKER_EXECUTOR in every
# consuming pipeline.
RUN apk upgrade --no-cache \
    && apk add --no-cache bash git libatomic libstdc++ \
    && addgroup -g 1000 node \
    && adduser -u 1000 -G node -s /bin/sh -D node

COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /opt/claude-code/node_modules /opt/claude-code/node_modules

# `claude` on PATH is a link to the platform package's binary, not a copy: the
# packages stay in place so the SBOM records Claude Code's version, and the
# lockfile's integrity hash is the supply-chain control in place of a
# `curl | bash` installer. Exactly one musl platform package is installed per
# image platform, so the glob names one file.
RUN ln -s /opt/claude-code/node_modules/@anthropic-ai/claude-code-linux-*-musl/claude /usr/local/bin/claude

SHELL ["/bin/bash", "-eo", "pipefail", "-c"]

# The anchor-watch command. It uses only Node's built-in modules, so it runs from
# any working directory with nothing installed.
COPY src/ /opt/anchor-watch/src/

# The version `anchor-watch --version` prints. A release build passes its tag
# (`--build-arg ANCHOR_WATCH_VERSION=<tag>`); any other build prints `dev`. It is
# declared after every dependency layer, so a new version rebuilds only the
# small layer below.
ARG ANCHOR_WATCH_VERSION=dev
RUN printf '%s\n' "$ANCHOR_WATCH_VERSION" > /opt/anchor-watch/VERSION \
    && ln -s /opt/anchor-watch/src/cli.mjs /usr/local/bin/anchor-watch

# ─────────────────────────────────────────────────────────────────────────────
# Stage 3: smoke test. Never published -- releases build `--target runtime`.
#
# A missing shared library never fails a build: the copied node binary resolves
# its libraries only when it starts, so the failure surfaces in a consumer's job
# instead (4.1.0 shipped without libatomic this way). This stage starts everything
# a drift-detection job relies on -- node, the Claude Code binary and the
# anchor-watch command -- and the build fails if any of it does. CI builds it
# (through the test stage below) for every published platform, which on the remote
# BuildKit runs arm64 under emulation, so both architectures are exercised without
# a Docker daemon.
# ─────────────────────────────────────────────────────────────────────────────
FROM runtime AS smoke

WORKDIR /tmp
RUN node --version \
    && claude --version \
    && anchor-watch --version \
    && anchor-watch --help > /dev/null

# ─────────────────────────────────────────────────────────────────────────────
# Stage 4: tests. Never published.
#
# Runs the test suite against the anchor-watch command exactly as it ships --
# the same node, git and source tree, on every published platform -- and then
# checks this repository's own spec and ADR indexes with it. The tests, the
# plugs they check (templates/, actions/, the Claude Code plugin with its local
# plug, the bin/ link to it, and the pre-commit hooks in hooks/ with their
# manifest), the marketplace, scripts/, the Renovate preset and the docs are
# copied into this stage only, so none of them reaches the runtime image.
#
# It is the last stage, so a plain `docker build .` builds it too; build
# `--target runtime` for the image itself.
# ─────────────────────────────────────────────────────────────────────────────
FROM smoke AS test

COPY test/ /opt/anchor-watch/test/
COPY bin/ /opt/anchor-watch/bin/
COPY plugin/ /opt/anchor-watch/plugin/
COPY hooks/ /opt/anchor-watch/hooks/
COPY .pre-commit-hooks.yaml /opt/anchor-watch/.pre-commit-hooks.yaml
COPY .claude-plugin/ /opt/anchor-watch/.claude-plugin/
COPY default.json /opt/anchor-watch/default.json
COPY templates/ /opt/anchor-watch/templates/
COPY actions/ /opt/anchor-watch/actions/
COPY scripts/ /opt/anchor-watch/scripts/
COPY docs/ /tmp/repository/docs/
WORKDIR /tmp/repository
RUN node --test --test-reporter=spec '/opt/anchor-watch/test/**/*.test.mjs' \
    && anchor-watch index --check
