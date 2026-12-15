// Tests for scripts/version.sh, the version every plug pins (ADR-006,
// SPEC-003), and for the plugs as they ship: the components in templates/, the
// GitHub Actions in actions/, the local plug and the Claude Code plugin's
// manifest and marketplace.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ENV, git, tempDir } from "./helpers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "version.sh");
const TEMPLATES = ["templates/drift-check.yml", "templates/index-check.yml"];
const ACTIONS = ["actions/drift-check/action.yml", "actions/index-check/action.yml"];
const LOCAL = "plugin/bin/anchor-watch-local";
const MANIFEST = "plugin/.claude-plugin/plugin.json";
const MARKET = ".claude-plugin/marketplace.json";
const PLUGS = [...TEMPLATES, ...ACTIONS, LOCAL, MANIFEST, MARKET];

// Built, not written out, so this file carries no literal of its own.
const IMAGE = ["docker.io", "boomshadow", "anchor-watch"].join("/");
const ref = (version) => `${IMAGE}:${version}`;
const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;

// Each plug's line in use, as the shipped plugs write it.
const inUse = {
  "templates/drift-check.yml": (v) => `spec:\n  inputs:\n    image:\n      default: ${ref(v)}\n`,
  "templates/index-check.yml": (v) => `spec:\n  inputs:\n    image:\n      default: ${ref(v)}\n`,
  "actions/drift-check/action.yml": (v) => `runs:\n  using: docker\n  image: docker://${ref(v)}\n`,
  "actions/index-check/action.yml": (v) => `runs:\n  using: docker\n  image: docker://${ref(v)}\n`,
  [LOCAL]: (v) => `#!/usr/bin/env bash\nIMAGE="\${ANCHOR_WATCH_IMAGE:-${ref(v)}}"\n`,
  [MANIFEST]: (v) => `{\n  "name": "anchored-development",\n  "version": "${v}",\n  "description": "Skills."\n}\n`,
  [MARKET]: (v) =>
    `{\n  "name": "anchor-watch",\n  "plugins": [\n    {\n      "name": "anchored-development",\n      "source": {\n` +
    `        "source": "git-subdir",\n        "path": "plugin",\n        "ref": "${v}"\n      }\n    }\n  ]\n}\n`,
};

/** Runs version.sh with `args` at `root` under POSIX sh. */
function version(root, ...args) {
  const result = spawnSync("sh", [SCRIPT, ...args], { cwd: root, env: ENV, encoding: "utf-8" });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function write(root, path, text) {
  mkdirSync(join(root, dirname(path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** Tracks every file under `root`. */
function track(root) {
  git(root, "add", "-A");
}

/**
 * A git work tree holding every plug, plug i naming `versions[i]` (or the
 * first), with release notes for the first version unless `notes` is false.
 * Everything is tracked.
 */
function plugs(versions, { notes = true } = {}) {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  PLUGS.forEach((path, i) => write(root, path, inUse[path](versions[i] ?? versions[0])));
  chmodSync(join(root, LOCAL), 0o755);
  if (notes) write(root, `release-notes/${versions[0]}.md`, "Notes.\n");
  track(root);
  return root;
}

test("check passes when every plug names the same version and its notes exist", () => {
  const result = version(plugs(["5.0.0"]), "check");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Every plug names 5\.0\.0, and its release notes exist\./);
});

test("check fails when one plug names another version", () => {
  const result = version(plugs(PLUGS.map((path) => (path === LOCAL ? "4.3.0" : "5.0.0"))), "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /plugin\/bin\/anchor-watch-local names 4\.3\.0, but another plug names 5\.0\.0/);
});

test("check reads the literal on the line in use, not one in a comment", () => {
  const root = plugs(["5.0.0"]);
  write(root, TEMPLATES[1], `# Example: ${ref("5.0.0")}\nspec:\n  inputs:\n    image:\n      default: ${IMAGE}:<version>\n`);
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /templates\/index-check\.yml must name the image exactly once on the line that uses it; found 0/);
});

test("check fails when a plug's other literal disagrees with the one in use", () => {
  const root = plugs(["5.0.0"]);
  write(root, LOCAL, `# Older: ${ref("4.3.0")}\n${inUse[LOCAL]("5.0.0")}`);
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /plugin\/bin\/anchor-watch-local uses 5\.0\.0 but also names 4\.3\.0/);
});

test("check fails when the plugin manifest names another version", () => {
  const result = version(plugs(PLUGS.map((path) => (path === MANIFEST ? "4.3.0" : "5.0.0"))), "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /plugin\/\.claude-plugin\/plugin\.json names 4\.3\.0, but another plug names 5\.0\.0/);
});

test("check fails when the marketplace pins the plugin to another release", () => {
  const result = version(plugs(PLUGS.map((path) => (path === MARKET ? "4.3.0" : "5.0.0"))), "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /\.claude-plugin\/marketplace\.json names 4\.3\.0, but another plug names 5\.0\.0/);
});

test("check fails when the plugin manifest states no version", () => {
  const root = plugs(["5.0.0"]);
  write(root, MANIFEST, `{\n  "name": "anchored-development"\n}\n`);
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /plugin\/\.claude-plugin\/plugin\.json must state its version exactly once; found 0/);
});

test("a tracked link to a plug is not a stray literal", () => {
  const root = plugs(["5.0.0"]);
  mkdirSync(join(root, "bin"), { recursive: true });
  symlinkSync("../plugin/bin/anchor-watch-local", join(root, "bin", "anchor-watch-local"));
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 0, result.stderr);
});

test("check exits 2 when a listed plug is missing", () => {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  const result = version(root, "check");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /is listed as a plug but does not exist/);
});

test("check exits 2 outside a git work tree", () => {
  const root = tempDir();
  PLUGS.forEach((path) => write(root, path, inUse[path]("5.0.0")));
  const result = version(root, "check");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not inside a git work tree/);
});

test("check fails on a tracked literal outside the plugs, and names the file intact", () => {
  const root = plugs(["5.0.0"]);
  write(root, "docs/a guide.md", `Use ${ref("5.0.0")}.\n`);
  write(root, "release-notes/4.3.0.md", `${ref("4.3.0")}\n`);
  write(root, "test/fixture.txt", `${ref("1.2.3")}\n`);
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /use <version> in prose/);
  assert.match(result.stderr, /^ {2}docs\/a guide\.md$/m);
  assert.doesNotMatch(result.stderr, /release-notes\/4|fixture/);
});

test("check ignores untracked files", () => {
  const root = plugs(["5.0.0"]);
  write(root, "scratch.md", `Use ${ref("5.0.0")}.\n`);
  assert.equal(version(root, "check").code, 0);
});

test("a placeholder in prose is not a literal", () => {
  const root = plugs(["5.0.0"]);
  write(root, "README.md", `Use ${IMAGE}:<version>, or :latest for discovery.\n`);
  track(root);
  assert.equal(version(root, "check").code, 0);
});

test("check fails when the plugs' release notes are missing, empty or only whitespace", () => {
  const root = plugs(["5.0.0"], { notes: false });
  assert.match(version(root, "check").stderr, /the plugs name 5\.0\.0, but release-notes\/5\.0\.0\.md is missing or empty/);
  for (const text of ["", " \n\t\n"]) {
    write(root, "release-notes/5.0.0.md", text);
    const result = version(root, "check");
    assert.equal(result.code, 1, JSON.stringify(text));
    assert.match(result.stderr, /missing or empty/);
  }
});

test("check --tag passes for the version the plugs name", () => {
  const result = version(plugs(["5.0.0"]), "check", "--tag", "5.0.0");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /the tag, and its release notes exist/);
});

test("check --tag fails for a tag the plugs do not name", () => {
  const result = version(plugs(["5.0.0"]), "check", "--tag", "5.0.1");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /the plugs name 5\.0\.0, but the tag is 5\.0\.1/);
});

test("check --tag fails for a tag that cannot be a release version", () => {
  for (const tag of ["v5.0.0", "5.0", "5.0.0+build.1"]) {
    const result = version(plugs(["5.0.0"]), "check", "--tag", tag);
    assert.equal(result.code, 1, tag);
    assert.match(result.stderr, /not a semantic version that can be a Docker tag/, tag);
  }
});

test("check --tag with an empty tag is a usage error", () => {
  const result = version(plugs(["5.0.0"]), "check", "--tag", "");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--tag needs a tag/);
});

test("set rewrites every plug, keeps the local plug executable, and checks", () => {
  const root = plugs(["5.0.0", "4.3.0", "5.0.0"]);
  write(root, "release-notes/5.1.0-rc.1.md", "Notes.\n");
  const result = version(root, "set", "5.1.0-rc.1");
  assert.equal(result.code, 0, result.stderr);
  for (const path of PLUGS) {
    assert.equal(readFileSync(join(root, path), "utf-8"), inUse[path]("5.1.0-rc.1"));
  }
  assert.ok(statSync(join(root, LOCAL)).mode & 0o100);
  assert.match(result.stdout, /Every plug names 5\.1\.0-rc\.1/);
});

test("set rewrites, then reports the release notes the new version still needs", () => {
  const root = plugs(["5.0.0"]);
  const result = version(root, "set", "5.0.1");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /release-notes\/5\.0\.1\.md is missing or empty/);
  assert.equal(readFileSync(join(root, LOCAL), "utf-8"), inUse[LOCAL]("5.0.1"));
});

test("set refuses a version that cannot be a release version, and changes nothing", () => {
  const root = plugs(["5.0.0"]);
  for (const bad of ["latest", "5.0.0+build.1"]) {
    const result = version(root, "set", bad);
    assert.equal(result.code, 2, bad);
    assert.equal(readFileSync(join(root, TEMPLATES[0]), "utf-8"), inUse[TEMPLATES[0]]("5.0.0"));
  }
});

test("usage errors exit 2", () => {
  const root = plugs(["5.0.0"]);
  for (const args of [[], ["bump"], ["check", "--tag"], ["check", "5.0.0"], ["set"]]) {
    assert.equal(version(root, ...args).code, 2, args.join(" "));
  }
});

// The plugs as they ship.

test("bin/anchor-watch-local is a link to the plugin's local plug", () => {
  const link = join(ROOT, "bin", "anchor-watch-local");
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(realpathSync(link), realpathSync(join(ROOT, LOCAL)));
});

test("the shipped plugs name one version", () => {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  for (const path of PLUGS) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    cpSync(join(ROOT, path), join(root, path));
  }
  const shipped = readFileSync(join(ROOT, TEMPLATES[0]), "utf-8").match(new RegExp(`default: ${IMAGE}:(${SEMVER})$`, "m"))[1];
  write(root, `release-notes/${shipped}.md`, "Notes.\n");
  track(root);
  const result = version(root, "check");
  assert.equal(result.code, 0, result.stderr);
});

// The drift check's rules, in order (SPEC-003). The order is the behaviour:
// schedules never; Renovate's branches never when skip_renovate is on, in both
// pipeline kinds; every merge request pipeline; then branch pipelines only when
// branch_pipelines is on, and not for a branch whose merge request is open.
const EXPECTED_RULES = {
  "drift-check": [
    '- if: $CI_PIPELINE_SOURCE == "schedule"',
    "when: never",
    `- if: '"$[[ inputs.skip_renovate ]]" == "true" && ($CI_MERGE_REQUEST_SOURCE_BRANCH_NAME =~ /^renovate\\// || $CI_COMMIT_BRANCH =~ /^renovate\\//)'`,
    "when: never",
    '- if: $CI_PIPELINE_SOURCE == "merge_request_event"',
    `- if: '"$[[ inputs.branch_pipelines ]]" == "false"'`,
    "when: never",
    "- if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS",
    "when: never",
    "- if: $CI_COMMIT_BRANCH && $CI_COMMIT_BRANCH != $CI_DEFAULT_BRANCH",
  ],
  "index-check": [
    '- if: $CI_PIPELINE_SOURCE == "schedule"',
    "when: never",
    '- if: $CI_PIPELINE_SOURCE == "merge_request_event"',
    "- if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS",
    "when: never",
    "- if: $CI_COMMIT_BRANCH",
  ],
};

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
    assert.match(spec, new RegExp(`^ {4}image:\\n {6}default: ${IMAGE.replaceAll(".", "\\.")}:${SEMVER}\\n`, "m"));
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
    // A credential is never an input.
    const inputs = spec.replace(/^\s*#.*$/gm, "");
    assert.doesNotMatch(inputs, /TOKEN|KEY|SECRET|PASSWORD/i);
  });

  test(`templates/${name}.yml runs once per change: never on a schedule, and not in a branch pipeline with an open merge request`, () => {
    const body = readFileSync(join(ROOT, "templates", `${name}.yml`), "utf-8").split(/^---$/m)[1];
    const rules = body
      .slice(body.indexOf("  rules:\n"))
      .split("\n")
      .filter((line) => /^ {4}- if: |^ {6}when: /.test(line))
      .map((line) => line.trim());
    assert.deepEqual(rules, EXPECTED_RULES[name]);
  });
}

// The drift check's two boolean inputs (SPEC-003): both default to false, so a
// project that sets nothing gets merge request pipelines only, Renovate's
// included. index-check takes neither: it needs no credential and runs
// everywhere a change can land.
test("templates/drift-check.yml takes branch_pipelines and skip_renovate as booleans defaulting to false", () => {
  const spec = readFileSync(join(ROOT, "templates", "drift-check.yml"), "utf-8").split(/^---$/m)[0];
  for (const input of ["branch_pipelines", "skip_renovate"]) {
    assert.match(spec, new RegExp(`^ {4}${input}:\\n {6}type: boolean\\n {6}default: false\\n {6}description: "[^"]+"$`, "m"));
  }
  const index = readFileSync(join(ROOT, "templates", "index-check.yml"), "utf-8").split(/^---$/m)[0];
  assert.doesNotMatch(index, /branch_pipelines|skip_renovate/);
});

// Each boolean input is compared as a quoted string inside a quoted expression:
// interpolated into a larger string it becomes the text true or false, and a
// bare `true == "true"` is not a valid rules expression.
test("templates/drift-check.yml compares its boolean inputs as quoted strings", () => {
  const body = readFileSync(join(ROOT, "templates", "drift-check.yml"), "utf-8").split(/^---$/m)[1];
  const uses = body.match(/\$\[\[ inputs\.(branch_pipelines|skip_renovate) \]\]/g) ?? [];
  assert.deepEqual(uses.sort(), ["$[[ inputs.branch_pipelines ]]", "$[[ inputs.skip_renovate ]]"]);
  assert.match(body, /'"\$\[\[ inputs\.skip_renovate \]\]" == "true" && /);
  assert.match(body, /'"\$\[\[ inputs\.branch_pipelines \]\]" == "false"'/);
});

// The GitHub Actions as they ship (SPEC-003, ADR-008): Docker actions that run
// the release's image with the same command as the matching component.
for (const [name, args] of [
  ["drift-check", ["anchor-watch", "drift"]],
  ["index-check", ["anchor-watch", "index", "--check"]],
]) {
  test(`actions/${name}/action.yml is a Docker action running ${args.join(" ")} in the release's image`, () => {
    const text = readFileSync(join(ROOT, "actions", name, "action.yml"), "utf-8");
    const runs = text.slice(text.indexOf("\nruns:\n"));
    assert.match(runs, /^ {2}using: docker$/m);
    assert.match(runs, new RegExp(`^ {2}image: docker://${IMAGE.replaceAll(".", "\\.")}:${SEMVER}$`, "m"));
    assert.match(runs, new RegExp(`^ {2}args: \\[${args.join(", ")}\\]$`, "m"));
    // No inputs: the credential comes from the step's environment, never an input.
    assert.doesNotMatch(text, /^inputs:/m);
  });
}

for (const name of ["drift-check", "index-check"]) {
  test(`actions/${name}/action.yml sets no environment: what the image does is the image's`, () => {
    const text = readFileSync(join(ROOT, "actions", name, "action.yml"), "utf-8");
    assert.doesNotMatch(text, /^ {2}env:/m);
  });
}
