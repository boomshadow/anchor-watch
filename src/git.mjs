/**
 * Runs git with an argument array, never through a shell, so no ref, path or
 * file name can be read as shell syntax.
 *
 * Every call turns off core.fsmonitor: a repository's local configuration can
 * name an fsmonitor program, which git runs whenever it reads the index, and
 * nothing anchor-watch does may run a program the repository names.
 */

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

export class GitError extends Error {}

// The real path of `path`, or null when it does not resolve.
function realPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * True in a GitHub Actions job whose working repository is the job's own
 * checkout: `cwd` and `$GITHUB_WORKSPACE` resolve to the same directory.
 * GitHub runs a Docker action as root over that workspace, which the runner's
 * own user owns, so git refuses it as another user's repository. It is the
 * checkout this job made, so that one directory is trusted for git (ADR-008);
 * a checkout anywhere else, a subdirectory included, is not.
 */
export function inGithubWorkspace(cwd, env = process.env) {
  if (env.GITHUB_ACTIONS !== "true" || !env.GITHUB_WORKSPACE) return false;
  const here = realPath(cwd);
  return here !== null && here === realPath(env.GITHUB_WORKSPACE);
}

/**
 * Runs `git -C <cwd> <args...>` and returns stdout as a Buffer. `env` adds to
 * the environment.
 * Throws GitError with git's own message when git exits non-zero, unless
 * `allowFailure` is set, in which case it returns null instead.
 */
export function git(cwd, args, { allowFailure = false, env = {} } = {}) {
  // A command-line -c is protected configuration, which git honours for
  // safe.directory; a repository's own configuration never is.
  const trust = inGithubWorkspace(cwd) ? ["-c", `safe.directory=${realPath(cwd)}`] : [];
  const result = spawnSync("git", ["-C", cwd, ...trust, "-c", "core.fsmonitor=false", ...args], {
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
 * tool's, so the refusal is explained instead of bypassed; the one exception
 * is a GitHub Actions job's own workspace (inGithubWorkspace). Returns the
 * explanation for git's message, or null for any other failure.
 */
export function explainOwnership(stderr, env = process.env) {
  if (!stderr.includes("detected dubious ownership")) return null;
  if (env.GITHUB_ACTIONS === "true") {
    return (
      "git refuses to read this repository because it belongs to another user. In GitHub Actions, " +
      "anchor-watch trusts only the job's own checkout at $GITHUB_WORKSPACE; a repository checked out " +
      "anywhere else, such as into a subdirectory with actions/checkout's path:, is not supported."
    );
  }
  return (
    "git refuses to read this repository because it belongs to another user. " +
    "Run anchor-watch as the repository's owner; in a container, pass that user, " +
    'for example: docker run -u "$(id -u):$(id -g)" ...'
  );
}
