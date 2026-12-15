/**
 * Runs git with an argument array, never through a shell, so no ref, path or
 * file name can be read as shell syntax.
 */

import { spawnSync } from "node:child_process";

export class GitError extends Error {}

/**
 * Runs `git -C <cwd> <args...>` and returns stdout as a Buffer.
 * Throws GitError with git's own message when git exits non-zero, unless
 * `allowFailure` is set, in which case it returns null instead.
 */
export function git(cwd, args, { allowFailure = false } = {}) {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "buffer",
    maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (result.error) {
    throw new GitError(`cannot run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (allowFailure) return null;
    const message = result.stderr.toString("utf-8").trim() || `exit ${result.status}`;
    throw new GitError(`git ${args[0]} failed: ${message}`);
  }
  return result.stdout;
}
