// Tests for the Claude Code plugin and its marketplace as they ship (SPEC-003,
// ADR-009): the manifests, each skill's frontmatter, the skills' use of the
// plugin's own local plug, and the Renovate preset's rule for a repository's
// pinned marketplace.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = join(ROOT, "plugin");
const SKILLS = join(PLUGIN, "skills");
const PLUG_REF = '"${CLAUDE_PLUGIN_ROOT}/bin/anchor-watch-local"';
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

// The frontmatter fields the Agent Skills specification allows, so the skills
// load outside Claude Code too.
const SPEC_FIELDS = new Set(["name", "description", "license", "compatibility", "metadata", "allowed-tools"]);

const json = (path) => JSON.parse(readFileSync(path, "utf-8"));
const skillNames = () => readdirSync(SKILLS).filter((name) => statSync(join(SKILLS, name)).isDirectory()).sort();

/** The frontmatter of a SKILL.md as a map of key to its unquoted value. */
function frontmatter(path) {
  const lines = readFileSync(path, "utf-8").split("\n");
  assert.equal(lines[0], "---", `${path} must open with frontmatter`);
  const end = lines.indexOf("---", 1);
  assert.ok(end > 0, `${path} frontmatter is not closed`);
  const fields = new Map();
  for (const line of lines.slice(1, end)) {
    const match = line.match(/^([a-z-]+): (.*)$/);
    assert.ok(match, `${path}: unreadable frontmatter line: ${line}`);
    let value = match[2];
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replaceAll("''", "'");
    fields.set(match[1], value);
  }
  return { fields, body: lines.slice(end + 1).join("\n") };
}

test("the marketplace lists the plugin from its own directory", () => {
  const market = json(join(ROOT, ".claude-plugin", "marketplace.json"));
  assert.equal(market.name, "anchor-watch");
  assert.ok(market.owner?.name);
  assert.equal(market.plugins.length, 1);
  const [entry] = market.plugins;
  assert.equal(entry.name, "anchored-development");
  assert.equal(entry.source, "./plugin");
  // plugin.json is the one place the version lives.
  assert.equal(entry.version, undefined);
});

test("the plugin manifest names the plugin and a release version", () => {
  const manifest = json(join(PLUGIN, ".claude-plugin", "plugin.json"));
  assert.equal(manifest.name, "anchored-development");
  assert.match(manifest.version, SEMVER);
});

test("the plugin carries no package manifest, so installing it runs no dependency install", () => {
  for (const file of ["package.json", "package-lock.json", "npm-shrinkwrap.json", "bun.lock"]) {
    assert.ok(!existsSync(join(PLUGIN, file)), file);
  }
});

test("the plugin's local plug is executable", () => {
  assert.ok(statSync(join(PLUGIN, "bin", "anchor-watch-local")).mode & 0o100);
});

test("the plugin ships the spec, adr and drift-check skills", () => {
  assert.deepEqual(skillNames(), ["adr", "drift-check", "spec"]);
});

for (const name of ["adr", "drift-check", "spec"]) {
  test(`skill ${name}: frontmatter uses only Agent Skills fields, with a matching name`, () => {
    const { fields } = frontmatter(join(SKILLS, name, "SKILL.md"));
    for (const key of fields.keys()) assert.ok(SPEC_FIELDS.has(key), `${name}: ${key} is not an Agent Skills field`);
    assert.equal(fields.get("name"), name);
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    const description = fields.get("description");
    assert.ok(description && description.length <= 1024, `${name}: description must be 1 to 1024 characters`);
  });

  test(`skill ${name}: every command it runs through the plug is pre-approved`, () => {
    const { fields, body } = frontmatter(join(SKILLS, name, "SKILL.md"));
    const allowed = fields.get("allowed-tools").split(/,\s*/);
    for (const rule of allowed) assert.ok(rule.startsWith(`Bash(${PLUG_REF} `), `${name}: ${rule}`);
    const commands = [...body.matchAll(new RegExp(`${PLUG_REF.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ([a-z]+)`, "g"))].map((m) => m[1]);
    assert.ok(commands.length > 0, `${name} runs nothing through the plug`);
    for (const sub of new Set(commands)) {
      assert.ok(allowed.some((rule) => rule.startsWith(`Bash(${PLUG_REF} ${sub}`)), `${name}: ${sub} is not pre-approved`);
    }
  });
}

test("the Renovate preset updates the marketplace ref a repository pins, in either key order", () => {
  const preset = json(join(ROOT, "default.json"));
  const manager = preset.customManagers.find((m) => m.managerFilePatterns.some((p) => p.includes("claude")));
  assert.ok(manager, "no manager for .claude/settings.json");
  assert.equal(manager.datasourceTemplate, "github-releases");
  assert.equal(manager.depNameTemplate, "boomshadow/anchor-watch");
  const filePattern = new RegExp(manager.managerFilePatterns[0].slice(1, -1));
  assert.ok(filePattern.test(".claude/settings.json"));
  assert.ok(!filePattern.test(".claude/settings.local.json"));

  const settings = (source) =>
    JSON.stringify({ extraKnownMarketplaces: { "anchor-watch": { source } }, enabledPlugins: { "anchored-development@anchor-watch": true } }, null, 2);
  const versionIn = (text) => {
    for (const s of manager.matchStrings) {
      const match = text.match(new RegExp(s));
      if (match) return match.groups.currentValue;
    }
    return null;
  };
  assert.equal(versionIn(settings({ source: "github", repo: "boomshadow/anchor-watch", ref: "5.1.0" })), "5.1.0");
  assert.equal(versionIn(settings({ source: "github", ref: "5.2.0-rc.1", repo: "boomshadow/anchor-watch" })), "5.2.0-rc.1");
  assert.equal(versionIn(settings({ source: "github", repo: "someone/else", ref: "5.1.0" })), null);
  assert.equal(versionIn(settings({ source: "github", repo: "boomshadow/anchor-watch", ref: "main" })), null);
});
