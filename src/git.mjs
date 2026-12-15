/**
 * Runs git with an argument array, never through a shell, so no ref, path or
 * file name can be read as shell syntax.
 *
 * Every call turns off core.fsmonitor: a repository's local configuration can
 * name an fsmonitor program, which git runs whenever it reads the index, and
 * nothing anchor-watch does may run a program the repository names.
 */

import { spawnSync } from "node:child_process";

export class GitError extends Error {}

/**
 * Runs `git -C <cwd> <args...>` and returns stdout as a Buffer. `env` adds to
 * the environment.
 * Throws GitError with git's own message when git exits non-zero, unless
 * `allowFailure` is set, in which case it returns null instead.
 */
export function git(cwd, args, { allowFailure = false, env = {} } = {}) {
  const result = spawnSync("git", ["-C", cwd, "-c", "core.fsmonitor=false", ...args], {
    encoding: "buffer",
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
  });
  if (result.error) {
    throw new GitError(`cannot run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = result.stderr.toString("utf-8");
    const ownership = explainOwnership(stderr);
    if (ownership !== null) throw new GitError(ownership);
    if (allowFailure) return null;
    throw new GitError(`git ${args[0]} failed: ${stderr.trim() || `exit ${result.status}`}`);
  }
  return result.stdout;
}

/**
 * git refuses to read a repository owned by another user unless it is listed
 * in safe.directory. Listing it is the repository owner's call, never this
 * tool's, so the refusal is explained instead of bypassed. Returns the
 * explanation for git's message, or null for any other failure.
 */
export function explainOwnership(stderr) {
  if (!stderr.includes("detected dubious ownership")) return null;
  return (
    "git refuses to read this repository because it belongs to another user. " +
    "Run anchor-watch as the repository's owner; in a container, pass that user, " +
    'for example: docker run -u "$(id -u):$(id -g)" ...'
  );
}
