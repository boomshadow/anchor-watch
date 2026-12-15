// Runs the image's real `claude` with the exact arguments `drift prepare`
// writes, with no credential, so no model is called. A run that gets as far as
// authentication has parsed every argument; a Claude Code release that renames
// or removes a flag the drift check passes fails here, in this image's build,
// instead of in every drift check.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLI, commit, ENV, git, tempDir, write } from "./helpers.mjs";

// The real claude, never the stub: no stub directory on PATH, no credential
// or provider setting of any kind, and the API pointed at a closed local port,
// so no model can be called even where a login exists.
function realClaudeEnv() {
  const env = { ...ENV, HOME: tempDir() };
  for (const key of Object.keys(env)) {
    if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$|AWS_|GOOGLE_|CLOUD_ML_|VERTEX_)/.test(key)) delete env[key];
    if (/^(CI|GITLAB_CI|GITHUB_ACTIONS)$/.test(key) || key.startsWith("CI_") || key.startsWith("GITHUB_")) delete env[key];
  }
  const nowhere = "http://127.0.0.1:9";
  return { ...env, ANTHROPIC_BASE_URL: nowhere, ANTHROPIC_BEDROCK_BASE_URL: nowhere, ANTHROPIC_VERTEX_BASE_URL: nowhere };
}

const hasClaude = spawnSync("claude", ["--version"], { env: realClaudeEnv(), encoding: "utf-8" }).status === 0;

function runClaude(args, input, cwd) {
  return spawnSync("claude", args, { cwd, env: realClaudeEnv(), input, encoding: "utf-8", timeout: 120_000 });
}

test("the image's claude accepts every argument drift prepare writes", { skip: !hasClaude && "no claude on PATH" }, () => {
  const repo = realpathSync(tempDir());
  git(repo, "init", "-q", "-b", "main");
  write(repo, "a.txt", "one\n");
  commit(repo, "base");
  write(repo, "a.txt", "two\n");
  commit(repo, "change");
  const env = realClaudeEnv();
  const prepared = spawnSync(process.execPath, [CLI, "drift", "prepare", "--base", "HEAD~1", "--head", "HEAD"], { cwd: repo, env, encoding: "utf-8" });
  assert.equal(prepared.status, 0, prepared.stderr);
  const runDir = prepared.stdout.trim();
  const args = readFileSync(join(runDir, "claude-args"), "utf-8").split("\0").slice(0, -1);
  const result = runClaude(args, readFileSync(join(runDir, "prompt.md")), join(runDir, "head"));
  spawnSync(process.execPath, [CLI, "drift", "verdict", "--run-dir", runDir], { cwd: repo, env });

  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /unknown option|error: option|invalid (value|choice)|unexpected argument/i);
  // Past argument parsing, a run with no credential ends in a JSON result.
  const output = JSON.parse(result.stdout);
  assert.equal(output.type, "result", result.stdout);
});

test("the smoke check tells an argument claude rejects apart", { skip: !hasClaude && "no claude on PATH" }, () => {
  const result = runClaude(["-p", "--no-such-option"], "", tempDir());
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /unknown option/);
});
