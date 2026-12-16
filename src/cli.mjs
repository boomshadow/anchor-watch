#!/usr/bin/env node

/**
 * anchor-watch: the command-line entry point of the anchor-watch image.
 *
 * Exit codes are the same for every command: 0 success, 1 the check found a
 * problem it exists to find, 2 the command could not do its job (including
 * bad usage).
 */

import { readFileSync } from "node:fs";
import { GitError } from "./git.mjs";
import { runIndex } from "./index/generate.mjs";
import { prepare } from "./drift/prepare.mjs";
import { DriftError } from "./drift/range.mjs";
import { runDrift } from "./drift/run.mjs";
import { verdict } from "./drift/verdict.mjs";

const USAGE = `Usage: anchor-watch <command> [options]

Commands:
  drift [[--base <rev>] --head <rev>]
                            Check the change for drift: prepare, run claude, judge
  drift prepare [[--base <rev>] --head <rev>] [--run-dir <dir>]
                            Write everything claude needs for a check to a run
                            directory, and print its path
  drift verdict --run-dir <dir>
                            Judge claude's output for a run, then remove the run
  index                     Regenerate docs/specs/INDEX.md and docs/decisions/INDEX.md
                            from spec and ADR frontmatter
  index --check             Exit 1 when either index is stale; write nothing
  index --check --ref <ref> Check the commit <ref> instead of the working tree

Options:
  --version                 Print the version
  --help                    Print this help

Run anchor-watch at the root of the repository.`;

const DRIFT_USAGE = `Usage: anchor-watch drift [[--base <rev>] --head <rev>] [--run-dir <dir>]
       anchor-watch drift prepare [[--base <rev>] --head <rev>] [--run-dir <dir>]
       anchor-watch drift verdict --run-dir <dir>

  drift           Prepare a run, run claude in it, and judge the output (CI)
  drift prepare   Write the prompt, instructions, verdict schema, claude
                  arguments and a checkout of the head commit to a run
                  directory, and print the directory's path
  drift verdict   Judge claude's output (claude-output.json in the run
                  directory), print the findings, and remove the run

  --base, --head  The two commits to compare. Without them, the commits come
                  from the CI environment (a GitLab merge request or branch
                  pipeline, a GitHub pull_request event) or, outside CI, from
                  where HEAD left the remote's default branch. --head alone
                  checks from where <rev> left the remote's default branch
  --run-dir       The run directory, empty or not yet created (prepare), or
                  the run to judge (verdict)

Environment: ANCHOR_WATCH_MODEL selects the model claude uses.

A GitHub pull request from a fork is skipped: drift prints why and exits 0.

Exit codes: 0 no drift (or skipped), 1 drift found, 2 no verdict (the commits cannot be
determined, claude failed or was denied a tool call, or bad usage).`;

const INDEX_USAGE = `Usage: anchor-watch index [--check [--ref <ref>]]

  (no options)          Regenerate both indexes in the working tree
  --check               Exit 1 when either index is stale; write nothing
  --check --ref <ref>   Check the commit <ref>, read from git objects, instead of
                        the working tree

Fields a repository requires beyond the built-in four, and their columns, are
declared in .anchor-watch/index.json, read from the same tree as the documents.

Exit codes: 0 up to date or written, 1 stale or missing (--check),
2 an index cannot be produced (invalid frontmatter or configuration, usage,
git error).`;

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

// Reads --base, --head and --run-dir. Returns the options, or a usage message.
function driftOptions(args, allowed) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const match = /^--(base|head|run-dir)(?:=(.*))?$/.exec(arg);
    if (match === null || !allowed.includes(match[1])) return { problem: `unknown option for drift: ${arg}` };
    const key = match[1] === "run-dir" ? "runDir" : match[1];
    if (options[key] !== undefined) return { problem: `--${match[1]} is given more than once` };
    const value = match[2] ?? args[++i];
    if (value === undefined || value === "" || value.startsWith("-")) {
      return { problem: `--${match[1]} needs a value` };
    }
    options[key] = value;
  }
  return { options };
}

function drift(args) {
  const [sub, ...rest] = args;
  if (sub === "--help" || sub === "-h" || rest.includes("--help") || rest.includes("-h")) {
    console.log(DRIFT_USAGE);
    return 0;
  }
  try {
    if (sub === "verdict") {
      const { options, problem } = driftOptions(rest, ["run-dir"]);
      if (problem) return usageError(problem, DRIFT_USAGE);
      if (options.runDir === undefined) return usageError("drift verdict needs --run-dir", DRIFT_USAGE);
      return verdict({ runDir: options.runDir });
    }
    if (sub === "prepare") {
      const { options, problem } = driftOptions(rest, ["base", "head", "run-dir"]);
      if (problem) return usageError(problem, DRIFT_USAGE);
      const prepared = prepare({ cwd: process.cwd(), env: process.env, ...options });
      console.log(prepared.runDir);
      return 0;
    }
    const { options, problem } = driftOptions(args, ["base", "head", "run-dir"]);
    if (problem) return usageError(problem, DRIFT_USAGE);
    return runDrift({ cwd: process.cwd(), env: process.env, ...options });
  } catch (error) {
    if (error instanceof DriftError || error instanceof GitError) {
      console.error(`anchor-watch drift: ${error.message}`);
      return 2;
    }
    throw error;
  }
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
  if (command === "drift") return drift(rest);
  return usageError(`unknown command: ${command}`, USAGE);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error("anchor-watch: unexpected error");
  console.error(error?.stack ?? error);
  process.exitCode = 2;
}
