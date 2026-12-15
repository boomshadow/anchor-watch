#!/bin/sh
# version.sh: the version every plug pins (ADR-006, SPEC-003).
#
#   scripts/version.sh check               every plug names one and the same version,
#                                          and release-notes/<that version>.md exists
#   scripts/version.sh check --tag <tag>   ... and that version is <tag>
#   scripts/version.sh set <version>       rewrite every plug's version, then check
#
# A plug is a file consumers run by reference that carries the release version.
# Most carry it as a literal `docker.io/boomshadow/anchor-watch:<version>` on the
# line that uses it, because a consumer fetches a plug by tag and can look nothing
# else up. PLUGS lists those, one per line: the path, then the text that
# comes before and after the literal on the line in use, as extended regular
# expressions. A new plug is added here and nowhere else.
#
# A plug whose version stands alone, with no image reference around it, is
# listed in VERSIONS the same way. The Claude Code plugin's manifest is one: its
# `version` is the version Claude Code installs and caches. The marketplace's
# entry for the plugin is another: its `ref` pins the plugin to the release tag,
# so the tag names itself. Their before and after patterns must not contain
# groups.
#
# No other tracked file may carry a literal: prose uses `<version>`, so a
# release changes only the plugs. Release notes record past versions and test
# fixtures build their own, so release-notes/ and test/ are not scanned.
#
# Between releases the plugs name the last release, whose notes exist; a
# release pull request sets the new version and so has to add its notes.
#
# Run it at the root of the repository's git work tree. POSIX sh. Exit codes: 0
# consistent (or rewritten), 1 inconsistent, 2 usage, a missing plug, or no git
# work tree.

set -eu

PLUGS='templates/drift-check.yml|^      default: |$
templates/index-check.yml|^      default: |$
actions/drift-check/action.yml|^  image: docker://|$
actions/index-check/action.yml|^  image: docker://|$
plugin/bin/anchor-watch-local|^IMAGE="\$\{ANCHOR_WATCH_IMAGE:-|\}"$'

VERSIONS='plugin/.claude-plugin/plugin.json|^  "version": "|",?$
.claude-plugin/marketplace.json|^        "ref": "|",?$'

IMAGE='docker\.io/boomshadow/anchor-watch'
# Semantic versions as Docker tags allow them: no `+build` metadata, since a
# Docker tag cannot contain `+`.
SEMVER='[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?'
LITERAL="$IMAGE:$SEMVER"

usage() {
    echo "usage: scripts/version.sh check [--tag <tag>] | set <version>" >&2
    exit 2
}

fail_usage() {
    echo "version.sh: $*" >&2
    exit 2
}

is_semver() {
    printf '%s\n' "$1" | grep -Eqx "$SEMVER"
}

# True when file $1 holds more than whitespace.
has_content() {
    [ -f "$1" ] && grep -q '[^[:space:]]' "$1"
}

is_plug() {
    printf '%s\n%s\n' "$PLUGS" "$VERSIONS" | cut -d'|' -f1 | grep -Fxq -- "$1"
}

# Prints each tracked file outside the plugs, release-notes/ and test/ that
# carries a literal, one per line.
stray_literals() {
    git ls-files -z -- . ':!release-notes/' ':!test/' | tr '\0' '\n' | while IFS= read -r file; do
        if is_plug "$file"; then continue; fi
        # A link is checked through the plug it points at, not again here.
        if [ -f "$file" ] && [ ! -L "$file" ] && grep -Eq "$LITERAL" "$file" 2>/dev/null; then printf '%s\n' "$file"; fi
    done
}

check() {
    tag="${1-}"
    status=0
    seen=""

    git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail_usage "not inside a git work tree."

    while IFS='|' read -r plug before after; do
        [ -f "$plug" ] || fail_usage "$plug is listed as a plug but does not exist."
        in_use=$(sed -nE "s#$before($LITERAL)$after#\\1#p" "$plug" | sed -E "s#^$IMAGE:##")
        count=$(printf '%s' "$in_use" | grep -c . || true)
        if [ "$count" -ne 1 ]; then
            echo "version.sh: $plug must name the image exactly once on the line that uses it; found $count." >&2
            status=1
            continue
        fi
        # Any other literal in the plug, such as one in a comment, must agree.
        for v in $(grep -Eo "$LITERAL" "$plug" | sed -E "s#^$IMAGE:##"); do
            if [ "$v" != "$in_use" ]; then
                echo "version.sh: $plug uses $in_use but also names $v." >&2
                status=1
            fi
        done
        if [ -z "$seen" ]; then
            seen="$in_use"
        elif [ "$in_use" != "$seen" ]; then
            echo "version.sh: $plug names $in_use, but another plug names $seen." >&2
            status=1
        fi
    done <<EOF
$PLUGS
EOF

    while IFS='|' read -r plug before after; do
        [ -f "$plug" ] || fail_usage "$plug is listed as a plug but does not exist."
        in_use=$(sed -nE "s#$before($SEMVER)$after#\\1#p" "$plug")
        count=$(printf '%s' "$in_use" | grep -c . || true)
        if [ "$count" -ne 1 ]; then
            echo "version.sh: $plug must state its version exactly once; found $count." >&2
            status=1
            continue
        fi
        if [ -z "$seen" ]; then
            seen="$in_use"
        elif [ "$in_use" != "$seen" ]; then
            echo "version.sh: $plug names $in_use, but another plug names $seen." >&2
            status=1
        fi
    done <<EOF
$VERSIONS
EOF

    strays=$(stray_literals)
    if [ -n "$strays" ]; then
        echo "version.sh: these files name a version of the image; use <version> in prose, or list the file as a plug:" >&2
        printf '%s\n' "$strays" | while IFS= read -r file; do printf '  %s\n' "$file" >&2; done
        status=1
    fi

    if [ -n "$seen" ] && ! has_content "release-notes/$seen.md"; then
        echo "version.sh: the plugs name $seen, but release-notes/$seen.md is missing or empty." >&2
        status=1
    fi

    if [ -n "$tag" ]; then
        if ! is_semver "$tag"; then
            echo "version.sh: tag $tag is not a semantic version that can be a Docker tag." >&2
            status=1
        elif [ -n "$seen" ] && [ "$seen" != "$tag" ]; then
            echo "version.sh: the plugs name $seen, but the tag is $tag. Run scripts/version.sh set $tag in the release pull request." >&2
            status=1
        fi
    fi

    if [ "$status" -eq 0 ]; then
        if [ -n "$tag" ]; then
            echo "Every plug names $seen, the tag, and its release notes exist."
        else
            echo "Every plug names $seen, and its release notes exist."
        fi
    fi
    return "$status"
}

set_version() {
    version="$1"
    is_semver "$version" || fail_usage "$version is not a semantic version that can be a Docker tag."
    while IFS='|' read -r plug before after; do
        [ -f "$plug" ] || fail_usage "$plug is listed as a plug but does not exist."
    done <<EOF
$PLUGS
$VERSIONS
EOF
    while IFS='|' read -r plug before after; do
        tmp="$plug.version-tmp"
        sed -E "s#$LITERAL#docker.io/boomshadow/anchor-watch:$version#g" "$plug" > "$tmp"
        # cat, not mv, so the plug keeps its mode (the local plug is executable).
        cat "$tmp" > "$plug"
        rm -f "$tmp"
    done <<EOF
$PLUGS
EOF
    while IFS='|' read -r plug before after; do
        tmp="$plug.version-tmp"
        # Group 1 is the text before the version, 2 the version's own optional
        # pre-release part, 3 the text after.
        sed -E "s#($before)$SEMVER($after)#\\1$version\\3#" "$plug" > "$tmp"
        cat "$tmp" > "$plug"
        rm -f "$tmp"
    done <<EOF
$VERSIONS
EOF
    check
}

[ $# -ge 1 ] || usage
case "$1" in
    check)
        shift
        case $# in
            0) check ;;
            2)
                [ "$1" = "--tag" ] || usage
                [ -n "$2" ] || fail_usage "--tag needs a tag."
                check "$2"
                ;;
            *) usage ;;
        esac
        ;;
    set)
        [ $# -eq 2 ] || usage
        set_version "$2"
        ;;
    *) usage ;;
esac
