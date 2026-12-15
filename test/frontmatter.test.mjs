// Unit tests for the frontmatter reader (SPEC-001, "Frontmatter").

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FrontmatterError, isNonString, parseFrontmatter, splitFrontmatter } from "../src/index/frontmatter.mjs";

const parse = (text) => parseFrontmatter(text.split("\n"));
const value = (text, key = "k") => parse(text)[key].value;

describe("splitFrontmatter", () => {
  test("opens on a first line of exactly --- and closes at the next one", () => {
    assert.deepEqual(splitFrontmatter("---\na: b\n---\nbody\n"), { lines: ["a: b"], body: "body\n" });
  });
  test("a --- inside a value line does not close it", () => {
    assert.deepEqual(splitFrontmatter('---\na: "x --- y"\n---\n').lines, ['a: "x --- y"']);
  });
  test("no frontmatter, or an unclosed one, is null", () => {
    assert.equal(splitFrontmatter("text\n---\n"), null);
    assert.equal(splitFrontmatter("---\na: b\n"), null);
    assert.equal(splitFrontmatter(" ---\na: b\n---\n"), null);
  });
  test("CRLF line endings", () => {
    assert.deepEqual(splitFrontmatter("---\r\na: b\r\n---\r\nbody\r\n"), { lines: ["a: b"], body: "body\n" });
  });
});

describe("scalars", () => {
  test("plain", () => {
    assert.equal(value("k: accepted"), "accepted");
    assert.equal(value("k: two words  "), "two words");
    assert.equal(value("k: https://example.com/a"), "https://example.com/a");
    assert.equal(value("k: -x"), "-x");
  });
  test("double-quoted with the two escapes it reads", () => {
    assert.equal(value('k: "say \\"hi\\" \\\\ there"'), 'say "hi" \\ there');
    assert.equal(value('k: "a # not a comment"'), "a # not a comment");
    assert.equal(value('k: "x: y"'), "x: y");
  });
  test("single-quoted", () => {
    assert.equal(value("k: 'a \\ b'"), "a \\ b");
    assert.equal(value("k: ''"), "");
  });
  test("a double-quoted value folds across lines the way YAML does", () => {
    assert.equal(value('k: "one   \n   two\n three"'), "one two three");
    assert.equal(value('k: "one\n\n  two"'), "one\ntwo");
    assert.equal(value('k: "one\n\n\n  two"'), "one\n\ntwo");
    assert.equal(value('k: "one\n  "'), "one ");
    assert.equal(value('k: "one\n  # still text\n  two"'), "one # still text two");
  });
  test("the field records its line, counting the opening --- as line 1", () => {
    const fields = parse('# c\n\na: x\nb: "y\n  z"\nc: [d]');
    assert.equal(fields.a.line, 4);
    assert.equal(fields.b.line, 5);
    assert.equal(fields.c.line, 7);
  });
});

describe("flow sequences", () => {
  const items = (text) => parse(text).k.items.map((item) => item.value);
  test("plain and quoted items, with an optional trailing comma", () => {
    assert.deepEqual(items("k: [a, b-c,  d ]"), ["a", "b-c", "d"]);
    assert.deepEqual(items(`k: ["a b", 'c', d,]`), ["a b", "c", "d"]);
    assert.deepEqual(items("k: []"), []);
    assert.deepEqual(items("k: [ ]"), []);
  });
  test("rejects nested collections, empty items and unclosed lists", () => {
    for (const bad of ["k: [a, [b]]", "k: [a, {b: c}]", "k: [a,, b]", "k: [,]", "k: [a, b", "k: [a] x", "k: [a # c]", "k: [a: b]", "k: [?foo]", "k: [:foo]", "k: [a?b]", "k: [a, ? b]"]) {
      assert.throws(() => parse(bad), FrontmatterError, bad);
    }
  });
});

describe("rejections carry the line", () => {
  const cases = [
    ["k: 'it''s'", 2],
    ['k: "a\\tb"', 2],
    ["a: b\nk: 'open", 3],
    ['k: "open\nnext: x', 2],
    ['k: "a"\n  b: c', 3],
    ["k: a\nk: b", 3],
    ["not a key line", 2],
    ["key:value", 2],
    ["k: &anchor x", 2],
    ["k: *alias", 2],
    ["k: !tag x", 2],
    ["k: {a: b}", 2],
    ["k: >", 2],
    ["k: a # comment", 2],
    ['k: "a" # comment', 2],
    ["k: a: b", 2],
    ["k: a\tb", 2],
    ["k:\n  - a", 3],
    ["k: \x07", 2],
  ];
  for (const [text, line] of cases) {
    test(JSON.stringify(text), () => {
      assert.throws(() => parse(text), (error) => error instanceof FrontmatterError && error.line === line);
    });
  }
});

describe("tabs and line breaks", () => {
  const tab = "\t";
  test("a tab inside a quoted string is kept", () => {
    assert.equal(value(`k: "a${tab}b"`), `a${tab}b`);
    assert.equal(value(`k: 'a${tab}b'`), `a${tab}b`);
    assert.deepEqual(parse(`k: ["a${tab}b"]`).k.items.map((item) => item.value), [`a${tab}b`]);
    assert.equal(value(`k: "one\n${tab}two"`), "one two");
  });
  const rejected = [
    `k:${tab}T`,
    `k:${tab}"T"`,
    `k: ${tab}"T"`,
    `k: ${tab}[a]`,
    `k: T${tab}`,
    `k: "T"${tab}`,
    `k: 'T'${tab}`,
    `k: [a]${tab}`,
    `k: [a,${tab}b]`,
    `k: [a${tab}]`,
    `k: ["a"${tab}]`,
    `k: [${tab}a]`,
    `${tab}# comment`,
    `${tab}`,
    `k:${tab}`,
  ];
  for (const text of rejected) {
    test(`rejects ${JSON.stringify(text)} with the tab message`, () => {
      assert.throws(() => parse(text), (error) => error instanceof FrontmatterError && /a tab outside a quoted string/.test(error.message));
    });
  }
  test("a carriage return or a Unicode line separator is named as such", () => {
    for (const text of ["k: a\rb", `k: "a${String.fromCharCode(0x2028)}b"`, `k: a${String.fromCharCode(0x2029)}`, 'k: "a\n b\rc"']) {
      assert.throws(
        () => parse(text),
        (error) => error instanceof FrontmatterError && /carriage return or a Unicode line or paragraph separator/.test(error.message),
        JSON.stringify(text),
      );
    }
  });
});

describe("isNonString", () => {
  const plain = (v) => ({ value: v, plain: true });
  test("values YAML resolves to booleans, nulls, numbers or timestamps", () => {
    for (const v of ["", "~", "null", "yes", "No", "TRUE", "off", "y", "0", "-12", "0x1F", "0o17", "017", "0b101", "1:30", "1.5", ".5", "-.inf", ".NaN", "2026-01-01", "2026-01-01T10:00:00Z", "=", "<<"]) {
      assert.equal(isNonString(plain(v)), true, JSON.stringify(v));
    }
  });
  test("strings, including version numbers and dotted names", () => {
    for (const v of ["accepted", "2.1.0", "yesterday", "v1", "1.2.3-beta", "CC-BY-SA-4.0", "0.x"]) {
      assert.equal(isNonString(plain(v)), false, JSON.stringify(v));
    }
  });
  test("quoted values are always strings", () => {
    assert.equal(isNonString({ value: "yes", plain: false }), false);
  });
});
