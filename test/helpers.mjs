// Shared helpers for the CLI tests: throwaway git repositories and a runner
// that invokes the CLI the way a user does, in a given working directory.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.mjs");

// Isolates git from the machine's own configuration (signing, hooks paths,
// default branch names), so the tests behave the same everywhere.
export const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

/** Runs the CLI with `args` in `cwd`. Returns { code, stdout, stderr }. */
export function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, env: ENV, encoding: "utf-8" });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Runs git in `cwd` and returns stdout; throws when git fails. */
export function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env: ENV, encoding: "utf-8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

const roots = [];

/** A temporary directory, removed when the process exits. */
export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "anchor-watch-test-"));
  roots.push(dir);
  return dir;
}
process.on("exit", () => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

export const ADR_BODY = "## Context\n\n## Decision\n\n## Consequences\n";

/**
 * A git repository with docs/specs and docs/decisions, holding one valid ADR.
 * Nothing is committed.
 */
export function fixture() {
  const repo = tempDir();
  git(repo, "init", "-q", "-b", "main");
  mkdirSync(join(repo, "docs", "specs"), { recursive: true });
  mkdirSync(join(repo, "docs", "decisions"), { recursive: true });
  adr(repo, "ADR-001-choice.md", ADR_BODY);
  return repo;
}

/** Writes an ADR with valid frontmatter and the given body. */
export function adr(repo, name, body) {
  write(repo, `docs/decisions/${name}`, `---\ntitle: "Choice"\ndescription: "d"\nstatus: accepted\ntags: [x]\n---\n${body}`);
}

/** Writes a spec whose title and description exercise quoting and escaping. */
export function spec(repo, name, status = "accepted", tags = "[a, 'b']") {
  write(
    repo,
    `docs/specs/${name}`,
    `---\ntitle: "A \\"quoted\\" title"\ndescription: "Does | something"\nstatus: ${status}\ntags: ${tags}\n---\nbody\n`,
  );
}

/** Writes `content` to `path` relative to the repository, creating directories. */
export function write(repo, path, content) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

/** Stages everything and commits it. */
export function commit(repo, message) {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
}
