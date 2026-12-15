#!/bin/sh
# version.sh: the version every plug pins (ADR-006, SPEC-003).
#
#   scripts/version.sh check               every plug names one and the same version
#   scripts/version.sh check --tag <tag>   ... and that version is <tag>, and
#                                          release-notes/<tag>.md exists and is not empty
#   scripts/version.sh set <version>       rewrite every plug's version, then check
#
# A plug is a file consumers run by reference that names the image by version.
# Each one carries the version as a literal `docker.io/boomshadow/anchor-watch:<version>`,
# because a consumer fetches it by tag and can look nothing else up. PLUGS lists
# them; a new plug is added here and nowhere else.
#
# No other tracked file may carry such a literal: prose uses `<version>`, so a
# release changes only the plugs. Release notes record past versions and test
# fixtures build their own, so release-notes/ and test/ are not scanned.
#
# Run it at the repository root. POSIX sh, so it runs in CI's lint image and on
# a developer's machine alike. Exit codes: 0 consistent (or rewritten), 1
# inconsistent, 2 usage or a missing file.

set -eu

PLUGS="templates/drift-check.yml templates/index-check.yml bin/anchor-watch-local"

IMAGE='docker\.io/boomshadow/anchor-watch'
SEMVER='[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?'
LITERAL="$IMAGE:$SEMVER"

usage() {
    echo "usage: scripts/version.sh check [--tag <tag>] | set <version>" >&2
    exit 2
}

is_semver() {
    printf '%s\n' "$1" | grep -Eqx "$SEMVER"
}

# Prints each literal version in file $1, one per line.
versions_in() {
    grep -Eo "$LITERAL" "$1" | sed -E "s#^$IMAGE:##" || true
}

# Prints each file outside the plugs that carries a literal. find, not git, so
# it runs where git is absent.
stray_literals() {
    find . \( -path ./.git -o -path ./release-notes -o -path ./test -o -path ./node_modules \) -prune -o \
        -type f -print | sed 's#^\./##' | while IFS= read -r file; do
            if is_plug "$file"; then continue; fi
            if grep -Eq "$LITERAL" "$file" 2>/dev/null; then printf '%s\n' "$file"; fi
        done
}

is_plug() {
    for plug in $PLUGS; do
        [ "$plug" = "$1" ] && return 0
    done
    return 1
}

check() {
    tag="${1:-}"
    status=0
    seen=""

    for plug in $PLUGS; do
        if [ ! -f "$plug" ]; then
            echo "version.sh: $plug is listed as a plug but does not exist." >&2
            exit 2
        fi
        found=$(versions_in "$plug")
        if [ -z "$found" ]; then
            echo "version.sh: $plug names no docker.io/boomshadow/anchor-watch:<version>." >&2
            status=1
            continue
        fi
        for v in $found; do
            if [ -z "$seen" ]; then
                seen="$v"
            elif [ "$v" != "$seen" ]; then
                echo "version.sh: $plug names $v, but another plug names $seen." >&2
                status=1
            fi
        done
    done

    strays=$(stray_literals)
    if [ -n "$strays" ]; then
        echo "version.sh: these files name a version of the image; use <version> in prose, or list the file as a plug:" >&2
        printf '  %s\n' $strays >&2
        status=1
    fi

    if [ -n "$tag" ]; then
        if ! is_semver "$tag"; then
            echo "version.sh: tag $tag is not a semantic version." >&2
            status=1
        elif [ -n "$seen" ] && [ "$seen" != "$tag" ]; then
            echo "version.sh: the plugs name $seen, but the tag is $tag. Run scripts/version.sh set $tag in the release pull request." >&2
            status=1
        fi
        if [ ! -s "release-notes/$tag.md" ]; then
            echo "version.sh: release-notes/$tag.md is missing or empty." >&2
            status=1
        fi
    fi

    if [ "$status" -eq 0 ]; then
        if [ -n "$tag" ]; then
            echo "Every plug names $seen, the tag, and its release notes exist."
        else
            echo "Every plug names $seen."
        fi
    fi
    return "$status"
}

set_version() {
    version="$1"
    is_semver "$version" || { echo "version.sh: $version is not a semantic version." >&2; exit 2; }
    for plug in $PLUGS; do
        [ -f "$plug" ] || { echo "version.sh: $plug is listed as a plug but does not exist." >&2; exit 2; }
        tmp="$plug.version-tmp"
        sed -E "s#$LITERAL#docker.io/boomshadow/anchor-watch:$version#g" "$plug" > "$tmp"
        # cat, not mv, so the plug keeps its mode (bin/anchor-watch-local is executable).
        cat "$tmp" > "$plug"
        rm -f "$tmp"
    done
    check
}

[ $# -ge 1 ] || usage
case "$1" in
    check)
        shift
        case $# in
            0) check ;;
            2) [ "$1" = "--tag" ] || usage; check "$2" ;;
            *) usage ;;
        esac
        ;;
    set)
        [ $# -eq 2 ] || usage
        set_version "$2"
        ;;
    *) usage ;;
esac
