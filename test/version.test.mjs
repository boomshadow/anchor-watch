// Tests for scripts/version.sh, the version every plug pins (ADR-006,
// SPEC-003), and for the plugs as they ship: the components in templates/ and
// the local plug.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "version.sh");
const PLUGS = ["templates/drift-check.yml", "templates/index-check.yml", "bin/anchor-watch-local"];

// Built, not written out, so this file carries no literal of its own.
const IMAGE = ["docker.io", "boomshadow", "anchor-watch"].join("/");
const ref = (version) => `${IMAGE}:${version}`;

/** Runs version.sh with `args` at `root` under POSIX sh. */
function version(root, ...args) {
  const result = spawnSync("sh", [SCRIPT, ...args], { cwd: root, encoding: "utf-8" });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A tree holding the three plugs, each naming `versions[i]` (or the first). */
function plugs(...versions) {
  const root = tempDir();
  PLUGS.forEach((path, i) => {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), `image: ${ref(versions[i] ?? versions[0])}\n`);
  });
  chmodSync(join(root, "bin/anchor-watch-local"), 0o755);
  return root;
}

test("check passes when every plug names the same version", () => {
  const result = version(plugs("5.0.0"), "check");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Every plug names 5\.0\.0\./);
});

test("check fails when one plug names another version", () => {
  const result = version(plugs("5.0.0", "5.0.0", "4.3.0"), "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /bin\/anchor-watch-local names 4\.3\.0, but another plug names 5\.0\.0/);
});

test("check fails when a plug names no version", () => {
  const root = plugs("5.0.0");
  writeFileSync(join(root, "templates/index-check.yml"), `image: ${IMAGE}:<version>\n`);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /templates\/index-check\.yml names no/);
});

test("check exits 2 when a listed plug is missing", () => {
  const root = tempDir();
  const result = version(root, "check");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /is listed as a plug but does not exist/);
});

test("check fails on a literal outside the plugs, and ignores release notes and tests", () => {
  const root = plugs("5.0.0");
  writeFileSync(join(root, "README.md"), `Use ${ref("5.0.0")}.\n`);
  mkdirSync(join(root, "release-notes"));
  writeFileSync(join(root, "release-notes", "4.3.0.md"), `${ref("4.3.0")}\n`);
  mkdirSync(join(root, "test"));
  writeFileSync(join(root, "test", "fixture.txt"), `${ref("1.2.3")}\n`);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /use <version> in prose/);
  assert.match(result.stderr, /README\.md/);
  assert.doesNotMatch(result.stderr, /release-notes|fixture/);
});

test("a placeholder in prose is not a literal", () => {
  const root = plugs("5.0.0");
  writeFileSync(join(root, "README.md"), `Use ${IMAGE}:<version>, or :latest for discovery.\n`);
  assert.equal(version(root, "check").code, 0);
});

test("check --tag passes for the version the plugs name, with release notes", () => {
  const root = plugs("5.0.0");
  mkdirSync(join(root, "release-notes"));
  writeFileSync(join(root, "release-notes", "5.0.0.md"), "Notes.\n");
  const result = version(root, "check", "--tag", "5.0.0");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /the tag, and its release notes exist/);
});

test("check --tag fails for a tag the plugs do not name", () => {
  const root = plugs("5.0.0");
  mkdirSync(join(root, "release-notes"));
  writeFileSync(join(root, "release-notes", "5.0.1.md"), "Notes.\n");
  const result = version(root, "check", "--tag", "5.0.1");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /the plugs name 5\.0\.0, but the tag is 5\.0\.1/);
});

test("check --tag fails without release notes, or with empty ones", () => {
  const root = plugs("5.0.0");
  assert.match(version(root, "check", "--tag", "5.0.0").stderr, /release-notes\/5\.0\.0\.md is missing or empty/);
  mkdirSync(join(root, "release-notes"));
  writeFileSync(join(root, "release-notes", "5.0.0.md"), "");
  const result = version(root, "check", "--tag", "5.0.0");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing or empty/);
});

test("check --tag fails for a tag that is not a semantic version", () => {
  const root = plugs("5.0.0");
  const result = version(root, "check", "--tag", "v5.0.0");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /not a semantic version/);
});

test("set rewrites every plug, keeps the local plug executable, and checks", () => {
  const root = plugs("5.0.0", "4.3.0", "5.0.0");
  const result = version(root, "set", "5.1.0-rc.1");
  assert.equal(result.code, 0, result.stderr);
  for (const path of PLUGS) {
    assert.equal(readFileSync(join(root, path), "utf-8"), `image: ${ref("5.1.0-rc.1")}\n`);
  }
  assert.ok(statSync(join(root, "bin/anchor-watch-local")).mode & 0o100);
  assert.match(result.stdout, /Every plug names 5\.1\.0-rc\.1\./);
});

test("set refuses a version that is not semantic, and changes nothing", () => {
  const root = plugs("5.0.0");
  const result = version(root, "set", "latest");
  assert.equal(result.code, 2);
  assert.equal(readFileSync(join(root, PLUGS[0]), "utf-8"), `image: ${ref("5.0.0")}\n`);
});

test("usage errors exit 2", () => {
  const root = plugs("5.0.0");
  for (const args of [[], ["bump"], ["check", "--tag"], ["check", "5.0.0"], ["set"]]) {
    assert.equal(version(root, ...args).code, 2, args.join(" "));
  }
});

// The plugs as they ship.

test("the shipped plugs name one version", () => {
  const root = tempDir();
  for (const path of PLUGS) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    cpSync(join(ROOT, path), join(root, path));
  }
  const result = version(root, "check");
  assert.equal(result.code, 0, result.stderr);
});

for (const [name, job, script] of [
  ["drift-check", "anchor-watch", "anchor-watch drift"],
  ["index-check", "index-check", "anchor-watch index --check"],
]) {
  test(`templates/${name}.yml is a component that also works as a remote include`, () => {
    const text = readFileSync(join(ROOT, "templates", `${name}.yml`), "utf-8");
    const [spec, body] = text.split(/^---$/m);
    assert.ok(body !== undefined, "a spec header, then ---, then the job");
    assert.match(spec, /^spec:\n {2}inputs:\n/m);
    assert.match(spec, /^ {4}stage:\n {6}default: test\n/m);
    assert.match(spec, new RegExp(`^ {4}image:\\n {6}default: ${IMAGE.replaceAll(".", "\\.")}:\\d+\\.\\d+\\.\\d+\\n`, "m"));
    // Interpolation a remote include on GitLab 19.0 cannot do.
    assert.doesNotMatch(text, /\$\[\[\s*component\./);
    assert.doesNotMatch(text, /\|\s*default\(/);
    // Exactly one top-level key after the header: the job. No workflow, no
    // global keywords.
    const topLevel = body.split("\n").filter((line) => /^[^\s#]/.test(line));
    assert.deepEqual(topLevel, [`${job}:`]);
    assert.match(body, /^ {2}stage: \$\[\[ inputs\.stage \]\]$/m);
    assert.match(body, /^ {2}image: \$\[\[ inputs\.image \]\]$/m);
    assert.match(body, new RegExp(`^ {4}- ${script}$`, "m"));
    // Never in a scheduled pipeline; a credential is never an input.
    assert.match(body, /- if: \$CI_PIPELINE_SOURCE == "schedule"\n\s+when: never/);
    const inputs = spec.replace(/^\s*#.*$/gm, "");
    assert.doesNotMatch(inputs, /TOKEN|KEY|SECRET|PASSWORD/i);
  });
}

test("drift-check skips the default branch, index-check runs on it", () => {
  const drift = readFileSync(join(ROOT, "templates", "drift-check.yml"), "utf-8");
  const index = readFileSync(join(ROOT, "templates", "index-check.yml"), "utf-8");
  assert.match(drift, /- if: \$CI_COMMIT_BRANCH && \$CI_COMMIT_BRANCH != \$CI_DEFAULT_BRANCH$/m);
  assert.match(index, /- if: \$CI_COMMIT_BRANCH$/m);
});
