#!/usr/bin/env node

/**
 * anchor-watch: the command-line entry point of the anchor-watch image.
 *
 * Exit codes are the same for every command: 0 success, 1 the check found a
 * problem it exists to find, 2 the command could not do its job (including
 * bad usage).
 */

import { readFileSync } from "node:fs";
import { runIndex } from "./index/generate.mjs";

const USAGE = `Usage: anchor-watch <command> [options]

Commands:
  index                     Regenerate docs/specs/INDEX.md and docs/decisions/INDEX.md
                            from spec and ADR frontmatter
  index --check             Exit 1 when either index is stale; write nothing
  index --check --ref <ref> Check the commit <ref> instead of the working tree

Options:
  --version                 Print the version
  --help                    Print this help

Run anchor-watch at the root of the repository.`;

const INDEX_USAGE = `Usage: anchor-watch index [--check [--ref <ref>]]

  (no options)          Regenerate both indexes in the working tree
  --check               Exit 1 when either index is stale; write nothing
  --check --ref <ref>   Check the commit <ref>, read from git objects, instead of
                        the working tree

Exit codes: 0 up to date or written, 1 stale or missing (--check),
2 an index cannot be produced (invalid frontmatter, usage, git error).`;

function version() {
  try {
    return readFileSync(new URL("../VERSION", import.meta.url), "utf-8").trim() || "dev";
  } catch {
    return "dev";
  }
}

function usageError(message, usage) {
  console.error(`anchor-watch: ${message}`);
  console.error("");
  console.error(usage);
  return 2;
}

function index(args) {
  let check = false;
  let ref;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      console.log(INDEX_USAGE);
      return 0;
    } else if (arg === "--check") {
      check = true;
    } else if (arg === "--ref" || arg.startsWith("--ref=")) {
      if (ref !== undefined) return usageError("--ref is given more than once", INDEX_USAGE);
      ref = arg === "--ref" ? args[++i] : arg.slice("--ref=".length);
      if (ref === undefined || ref === "" || ref.startsWith("-")) {
        return usageError("--ref needs a commit, branch or tag", INDEX_USAGE);
      }
    } else {
      return usageError(`unknown option for index: ${arg}`, INDEX_USAGE);
    }
  }
  if (ref !== undefined && !check) {
    return usageError("--ref only applies with --check: indexes are written to the working tree", INDEX_USAGE);
  }
  return runIndex({ root: process.cwd(), check, ref });
}

function main(args) {
  const [command, ...rest] = args;
  if (command === undefined) return usageError("no command given", USAGE);
  if (command === "--help" || command === "-h" || command === "help") {
    console.log(USAGE);
    return 0;
  }
  if (command === "--version") {
    if (rest.length > 0) return usageError("--version takes no arguments", USAGE);
    console.log(version());
    return 0;
  }
  if (command === "index") return index(rest);
  return usageError(`unknown command: ${command}`, USAGE);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error("anchor-watch: unexpected error");
  console.error(error?.stack ?? error);
  process.exitCode = 2;
}
