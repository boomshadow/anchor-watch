// Tests for the pre-commit plug (SPEC-003, "The pre-commit Hooks"; ADR-011): the
// hook manifest as it ships, hooks/anchor-watch-hook run through the local plug
// with the docker and claude stubs, and hooks/pre-push with a pre-commit stub.
// No model is called and no image is run.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CLI, commit, ENV, fixture, git, run, spec, tempDir, write } from "./helpers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STUBS = join(ROOT, "test", "stubs");
const HOOK = join(ROOT, "hooks", "anchor-watch-hook");
const PRE_PUSH = join(ROOT, "hooks", "pre-push");
const ZERO = "0".repeat(40);
// git runs hooks with /bin/sh; so do these tests, whatever PATH holds.
const SH = "/bin/sh";

const rev = (repo, name) => git(repo, "rev-parse", name).trim();

/**
 * Reads .pre-commit-hooks.yaml: a list of flat mappings whose values are plain
 * or single-quoted scalars, booleans, or inline lists. Anything else fails the
 * test, so the manifest stays in the shape this reader, and pre-commit, agree on.
 */
function manifest() {
  const hooks = [];
  for (const line of readFileSync(join(ROOT, ".pre-commit-hooks.yaml"), "utf-8").split("\n")) {
    if (line.trim() === "" || line.startsWith("#")) continue;
    const match = /^(- |  )([a-z_]+): (.*)$/.exec(line);
    assert.ok(match, `unexpected manifest line: ${line}`);
    const [, lead, key, raw] = match;
    if (lead === "- ") hooks.push({});
    let value = raw;
    if (raw === "true" || raw === "false") value = raw === "true";
    else if (/^\[.*\]$/.test(raw)) value = raw.slice(1, -1).split(",").map((s) => s.trim());
    else if (/^'.*'$/.test(raw)) value = raw.slice(1, -1);
    const hook = hooks.at(-1);
    assert.ok(!(key in hook), `${key} is given twice`);
    hook[key] = value;
  }
  return hooks;
}

describe("the hook manifest", () => {
  const hooks = manifest();

  test("ships index-check and drift-check on pre-push, and index by hand", () => {
    assert.deepEqual(
      hooks.map((h) => [h.id, h.stages]),
      [
        ["index-check", ["pre-push"]],
        ["drift-check", ["pre-push"]],
        ["index", ["manual"]],
      ],
    );
  });

  for (const hook of hooks) {
    test(`${hook.id} runs the release's own hook script, once, with no file names`, () => {
      assert.equal(hook.language, "script");
      assert.equal(hook.entry, `hooks/anchor-watch-hook ${hook.id}`);
      assert.equal(hook.pass_filenames, false);
      assert.equal(hook.always_run, true);
      // pre-push and manual are stage names from pre-commit 3.2 on.
      assert.equal(hook.minimum_pre_commit_version, "3.2.0");
      assert.ok(hook.name && hook.description);
      const script = join(ROOT, hook.entry.split(" ")[0]);
      assert.ok(statSync(script).mode & 0o111, `${hook.entry} is not executable`);
    });
  }

  test("the drift check runs alone and shows its findings even when it passes", () => {
    const drift = hooks.find((h) => h.id === "drift-check");
    assert.equal(drift.require_serial, true);
    assert.equal(drift.verbose, true);
  });
});

describe("the hook script", () => {
  // Runs hooks/anchor-watch-hook as pre-commit does, in `cwd`, with the docker and
  // claude stubs and an `anchor-watch` on PATH that runs this checkout's CLI.
  function hook(cwd, extraEnv, ...args) {
    const bin = tempDir();
    writeFileSync(join(bin, "anchor-watch"), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
    chmodSync(join(bin, "anchor-watch"), 0o755);
    const log = join(tempDir(), "docker.log");
    const env = { ...ENV, PATH: `${bin}:${STUBS}:${ENV.PATH}`, TMPDIR: realpathSync(tempDir()), STUB_DOCKER_LOG: log, ...extraEnv };
    for (const key of Object.keys(env)) {
      if (/^(CI|GITLAB_CI|GITHUB_ACTIONS|GITHUB_EVENT_NAME|ANCHOR_WATCH_MODEL)$/.test(key) || key.startsWith("CI_")) delete env[key];
      if (key.startsWith("PRE_COMMIT") && !(key in extraEnv)) delete env[key];
    }
    const result = spawnSync("bash", [HOOK, ...args], { cwd, env, encoding: "utf-8" });
    if (result.error) throw result.error;
    const calls = existsSync(log) ? readFileSync(log, "utf-8").split("\n\n").filter((c) => c.trim() !== "").map((c) => c.split("\n")) : [];
    return { code: result.status, stdout: result.stdout, stderr: result.stderr, calls };
  }

  const command = (call) => call.slice(call.indexOf("anchor-watch"));

  // A repository whose committed indexes are fresh. Returns its path and that commit.
  function indexedRepo() {
    const repo = realpathSync(fixture());
    spec(repo, "SPEC-001-thing.md");
    assert.equal(run(repo, "index").code, 0);
    commit(repo, "fresh indexes");
    return { repo, fresh: rev(repo, "HEAD") };
  }

  test("index-check checks the pushed commit, not the working tree", () => {
    const { repo, fresh } = indexedRepo();
    // The pushed commit adds a spec without its index line; the working tree is then fixed.
    spec(repo, "SPEC-002-other.md");
    commit(repo, "stale");
    const stale = rev(repo, "HEAD");
    assert.equal(run(repo, "index").code, 0);

    const pushedStale = hook(repo, { PRE_COMMIT_TO_REF: stale }, "index-check");
    assert.equal(pushedStale.code, 1, pushedStale.stderr);
    assert.deepEqual(command(pushedStale.calls[0]), ["anchor-watch", "index", "--check", "--ref", stale]);

    const pushedFresh = hook(repo, { PRE_COMMIT_TO_REF: fresh }, "index-check");
    assert.equal(pushedFresh.code, 0, pushedFresh.stderr);
  });

  test("a push that carries a root commit is checked at the pushed branch, which is all pre-commit names", () => {
    const { repo } = indexedRepo();
    git(repo, "checkout", "-q", "-b", "pushed");
    spec(repo, "SPEC-002-other.md");
    commit(repo, "stale");
    git(repo, "checkout", "-q", "main");
    // pre-commit's own pre-push hook runs --all-files here, with no PRE_COMMIT_TO_REF.
    const result = hook(repo, { PRE_COMMIT_LOCAL_BRANCH: "refs/heads/pushed" }, "index-check");
    assert.equal(result.code, 1, result.stderr);
    assert.deepEqual(command(result.calls[0]), ["anchor-watch", "index", "--check", "--ref", "refs/heads/pushed"]);
    const drift = hook(repo, { PRE_COMMIT_LOCAL_BRANCH: "refs/heads/pushed" }, "drift-check");
    assert.ok(drift.calls[0].includes("--head") && drift.calls[0].includes("refs/heads/pushed"));
  });

  test("a pushed tag is not checked", () => {
    const { repo, fresh } = indexedRepo();
    for (const id of ["index-check", "drift-check"]) {
      const result = hook(repo, { PRE_COMMIT_TO_REF: fresh, PRE_COMMIT_REMOTE_BRANCH: "refs/tags/1.0.0" }, id);
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /refs\/tags\/1\.0\.0 is a tag; not checked/);
      assert.equal(result.calls.length, 0);
    }
  });

  test("index-check with no pushed commit checks the working tree", () => {
    const { repo } = indexedRepo();
    const fresh = hook(repo, {}, "index-check");
    assert.equal(fresh.code, 0, fresh.stderr);
    assert.deepEqual(command(fresh.calls[0]), ["anchor-watch", "index", "--check"]);
    spec(repo, "SPEC-002-other.md");
    assert.equal(hook(repo, {}, "index-check").code, 1);
  });

  test("index regenerates the indexes in the working tree", () => {
    const { repo } = indexedRepo();
    spec(repo, "SPEC-002-other.md");
    const result = hook(repo, {}, "index");
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(command(result.calls[0]), ["anchor-watch", "index"]);
    assert.match(readFileSync(join(repo, "docs", "specs", "INDEX.md"), "utf-8"), /SPEC-002/);
  });

  // A clone whose origin has main and a branch `change`, with main checked out.
  function pushRepo() {
    const origin = realpathSync(tempDir());
    git(origin, "init", "-q", "-b", "main");
    write(origin, "docs/specs/SPEC-001-thing.md", "---\ntitle: Thing\n---\nThe thing returns 1.\n");
    write(origin, "src/thing.js", "export const thing = () => 1;\n");
    commit(origin, "base");
    const base = rev(origin, "HEAD");
    git(origin, "checkout", "-q", "-b", "change");
    write(origin, "src/thing.js", "export const thing = () => 2;\n");
    commit(origin, "change");
    git(origin, "checkout", "-q", "main");
    const clone = realpathSync(tempDir());
    git(clone, "clone", "-q", origin, ".");
    git(clone, "branch", "-q", "change", "origin/change");
    return { repo: clone, base, head: rev(clone, "change") };
  }

  test("drift-check checks the pushed commit's branch from where it left the default branch", () => {
    const { repo, head } = pushRepo();
    const log = join(tempDir(), "claude.json");
    const result = hook(repo, { PRE_COMMIT_TO_REF: head, STUB_CLAUDE_LOG: log }, "drift-check");
    assert.equal(result.code, 0, result.stderr);
    const [prep, judge] = result.calls;
    const runDir = prep[prep.indexOf("--run-dir") + 1];
    assert.deepEqual(command(prep), ["anchor-watch", "drift", "prepare", "--run-dir", runDir, "--head", head]);
    assert.deepEqual(command(judge), ["anchor-watch", "drift", "verdict", "--run-dir", runDir]);
    // The branch's change reached claude, though main is checked out.
    assert.match(JSON.parse(readFileSync(log, "utf-8")).stdin, /thing = \(\) => 2/);
  });

  test("drift-check exits 1 when the drift check finds drift", () => {
    const { repo, head } = pushRepo();
    const canned = join(tempDir(), "out.json");
    const finding = {
      file: "src/thing.js",
      lines: "1",
      affected_artifact: "SPEC-001 (Thing)",
      justification: "The code returns 2, but SPEC-001 says the thing returns 1.",
      suggestion: "Update SPEC-001 or revert the change.",
    };
    writeFileSync(
      canned,
      JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: { findings: [finding], summary: "s" }, permission_denials: [] }),
    );
    const result = hook(repo, { PRE_COMMIT_TO_REF: head, STUB_CLAUDE_OUTPUT: canned }, "drift-check");
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stdout, /DRIFT: src\/thing.js:1/);
  });

  test("drift-check with no pushed commit checks HEAD", () => {
    const { repo } = pushRepo();
    git(repo, "checkout", "-q", "change");
    const result = hook(repo, {}, "drift-check");
    assert.equal(result.code, 0, result.stderr);
    const prep = result.calls[0];
    assert.deepEqual(command(prep), ["anchor-watch", "drift", "prepare", "--run-dir", prep[prep.indexOf("--run-dir") + 1]]);
  });

  for (const args of [[], ["drift"], ["index", "--check"], ["drift-check", "--base", "main"]]) {
    test(`refuses ${JSON.stringify(args)} with exit 2 and runs nothing`, () => {
      const { repo } = indexedRepo();
      const result = hook(repo, {}, ...args);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /usage: anchor-watch-hook/);
      assert.equal(result.calls.length, 0);
    });
  }
});

describe("the pre-push script", () => {
  // Runs hooks/pre-push as git does, in `cwd`, with `lines` on standard input
  // and the pre-commit stub on PATH. Returns the exit code, stderr and each
  // pre-commit run as { args, toRef }.
  function prePush(cwd, lines, extraEnv = {}, path = `${STUBS}:${ENV.PATH}`) {
    const log = join(tempDir(), "pre-commit.log");
    const env = { ...ENV, PATH: path, STUB_PRE_COMMIT_LOG: log, ...extraEnv };
    delete env.PRE_COMMIT_TO_REF;
    const input = lines.map((l) => `${l}\n`).join("");
    const result = spawnSync(SH, [PRE_PUSH, "origin", "https://example.invalid/repo.git"], { cwd, env, input, encoding: "utf-8" });
    if (result.error) throw result.error;
    const runs = existsSync(log)
      ? readFileSync(log, "utf-8")
          .split("\n\n")
          .filter((c) => c.trim() !== "")
          .map((c) => {
            const parts = c.split("\n");
            return { args: parts.slice(0, -1), toRef: parts.at(-1).replace(/^PRE_COMMIT_TO_REF=/, "") };
          })
      : [];
    return { code: result.status, stderr: result.stderr, runs };
  }

  const remoteArgs = (local, remote) => [
    "--remote-name",
    "origin",
    "--remote-url",
    "https://example.invalid/repo.git",
    "--local-branch",
    local,
    "--remote-branch",
    remote,
  ];

  // A clone of a repository with one commit on main, and a local branch
  // `feature` two commits ahead of it that origin does not have.
  function cloneWithFeature() {
    const origin = realpathSync(tempDir());
    git(origin, "init", "-q", "-b", "main");
    write(origin, "a.txt", "a\n");
    commit(origin, "base");
    const repo = realpathSync(tempDir());
    git(repo, "clone", "-q", origin, ".");
    git(repo, "checkout", "-q", "-b", "feature");
    write(repo, "b.txt", "b\n");
    commit(repo, "first");
    write(repo, "c.txt", "c\n");
    commit(repo, "second");
    return { origin, repo, main: rev(repo, "main"), feature: rev(repo, "feature") };
  }

  test("an update to a branch the remote has runs from the remote's commit to the pushed one", () => {
    const { repo, main, feature } = cloneWithFeature();
    const result = prePush(repo, [`refs/heads/feature ${feature} refs/heads/main ${main}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.runs, [
      {
        args: ["run", "--hook-stage", "pre-push", "--from-ref", main, "--to-ref", feature, ...remoteArgs("refs/heads/feature", "refs/heads/main")],
        toRef: feature,
      },
    ]);
  });

  test("a new branch runs from the parent of its first commit the remote lacks", () => {
    const { repo, main, feature } = cloneWithFeature();
    const result = prePush(repo, [`refs/heads/feature ${feature} refs/heads/feature ${ZERO}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.runs[0].args.slice(0, 7), ["run", "--hook-stage", "pre-push", "--from-ref", main, "--to-ref", feature]);
  });

  test("a remote commit this repository lacks, as in a force push, is treated like a new branch", () => {
    const { repo, main, feature } = cloneWithFeature();
    const unknown = "1234567890123456789012345678901234567890";
    const result = prePush(repo, [`refs/heads/feature ${feature} refs/heads/feature ${unknown}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.runs[0].args.slice(3, 7), ["--from-ref", main, "--to-ref", feature]);
  });

  test("every pushed ref is checked, and one failure fails the push after all have run", () => {
    const { repo, main, feature } = cloneWithFeature();
    git(repo, "checkout", "-q", "-b", "other", "main");
    write(repo, "d.txt", "d\n");
    commit(repo, "other");
    const other = rev(repo, "other");
    const lines = [`refs/heads/feature ${feature} refs/heads/feature ${ZERO}`, `refs/heads/other ${other} refs/heads/other ${ZERO}`];
    const result = prePush(repo, lines, { STUB_PRE_COMMIT_FAIL_BRANCH: "refs/heads/feature" });
    assert.equal(result.code, 1);
    assert.deepEqual(
      result.runs.map((r) => r.toRef),
      [feature, other],
    );
    assert.deepEqual(result.runs[1].args.slice(3, 7), ["--from-ref", main, "--to-ref", other]);
  });

  test("a deletion, and a ref that adds no commit, are skipped", () => {
    const { repo, main } = cloneWithFeature();
    const lines = [`(delete) ${ZERO} refs/heads/gone ${main}`, `refs/heads/main ${main} refs/heads/copy ${ZERO}`];
    const result = prePush(repo, lines);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.runs, []);
  });

  test("a push that carries a root commit runs on all files, with the pushed commit named", () => {
    const repo = realpathSync(tempDir());
    git(repo, "init", "-q", "-b", "main");
    write(repo, "a.txt", "a\n");
    commit(repo, "root");
    const head = rev(repo, "HEAD");
    const result = prePush(repo, [`refs/heads/main ${head} refs/heads/main ${ZERO}`]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.runs, [
      { args: ["run", "--hook-stage", "pre-push", "--all-files", ...remoteArgs("refs/heads/main", "refs/heads/main")], toRef: head },
    ]);
  });

  test("a ref whose commits cannot be listed fails the push rather than being skipped", () => {
    const { repo } = cloneWithFeature();
    const missing = "1234567890123456789012345678901234567890";
    const result = prePush(repo, [`refs/heads/feature ${missing} refs/heads/feature ${ZERO}`]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /cannot list the commits/);
    assert.deepEqual(result.runs, []);
  });

  test("without pre-commit it fails the push and says how to skip once", () => {
    const { repo, main, feature } = cloneWithFeature();
    // A PATH with git and sed and nothing else, so no pre-commit can be found.
    const bin = tempDir();
    for (const tool of ["git", "sed"]) {
      const found = spawnSync(SH, ["-c", `command -v ${tool}`], { encoding: "utf-8" }).stdout.trim();
      symlinkSync(found, join(bin, tool));
    }
    const result = prePush(repo, [`refs/heads/feature ${feature} refs/heads/main ${main}`], {}, bin);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /pre-commit is not installed.*--no-verify/);
  });
});

describe("the Renovate preset", () => {
  const preset = JSON.parse(readFileSync(join(ROOT, "default.json"), "utf-8"));

  test("offers Renovate's pre-commit manager only released versions of the hooks, grouped with the rest", () => {
    const rule = preset.packageRules.find((r) => r.matchManagers?.includes("pre-commit"));
    assert.ok(rule, "no rule for the pre-commit manager");
    assert.deepEqual(rule.matchDatasources, ["github-tags"]);
    assert.deepEqual(rule.matchPackageNames, ["boomshadow/anchor-watch"]);
    assert.equal(rule.overrideDatasource, "github-releases");
    assert.equal(rule.enabled, undefined, "the preset never turns a manager on or off");
    assert.ok(!preset.customManagers.some((m) => m.managerFilePatterns.some((p) => p.includes("pre-commit"))));
    assert.equal(preset["pre-commit"], undefined, "the preset leaves enabling the pre-commit manager to the repository");
    const group = preset.packageRules.find((r) => r.groupName === "anchor-watch");
    assert.ok(group.matchPackageNames.includes("boomshadow/anchor-watch"));
  });
});
