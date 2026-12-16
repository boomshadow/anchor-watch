/**
 * Reads the frontmatter of a spec or ADR without a YAML library.
 *
 * SPEC-000 frontmatter is a fixed, flat shape, so this reads exactly that
 * shape and rejects everything else with the file and line, rather than
 * guessing at what a full YAML parser would have produced:
 *
 *   - `key: value` pairs at the top level, one per line
 *   - double-quoted strings, which may continue onto following lines, with
 *     `\"` and `\\` as the only escapes
 *   - single-quoted strings on one line, with no escapes
 *   - plain scalars, as long as YAML would read them as strings
 *   - flow sequences on one line (`tags: [a, b, "c d"]`)
 *   - whole-line comments and blank lines, which are skipped
 *
 * Extra keys are allowed (SPEC-000 lets teams add fields) and are read with the
 * same rules. A plain scalar that YAML would read as a boolean, number, null or
 * timestamp is rejected only where the value is used as a string: in a required
 * field or in a tag.
 */

export class FrontmatterError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
  }
}

// Characters PyYAML refuses to read anywhere in a document.
const NON_PRINTABLE = /[^\t\n\r\x20-\x7E\x85\xA0-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

// A plain scalar that YAML (1.1, or 1.2 for octal) resolves to something other than a string.
const NON_STRING = new RegExp(
  "^(?:" +
    [
      "", // null
      "~|null|Null|NULL",
      "y|Y|yes|Yes|YES|n|N|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF",
      "[-+]?(?:0|[1-9][0-9_]*)", // decimal int
      "[-+]?0b[0-1_]+|[-+]?0o?[0-7_]+|[-+]?0x[0-9a-fA-F_]+", // binary, octal (1.1 and 1.2 forms), hex int
      "[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+", // sexagesimal int
      "[-+]?[0-9][0-9_]*\\.[0-9_]*(?:[eE][-+][0-9]+)?|[-+]?\\.[0-9_]+(?:[eE][-+][0-9]+)?", // float
      "[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*", // sexagesimal float
      "[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN)",
      "[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:(?:[Tt]|[ \\t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\\.[0-9]*)?(?:[ \\t]*Z|[ \\t]*[-+][0-9]{1,2}(?::[0-9]{2})?)?)?", // timestamp
      "=|<<", // value and merge keys
    ].join("|") +
    ")$",
);

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*):(?: +(.*)| *)$/;

// Characters YAML reads as a line break, other than the newline that already
// separates lines here. Inside a line they would end it early.
const LINE_BREAK = /[\r\u2028\u2029]/;

const TAB_MESSAGE = "a tab outside a quoted string: YAML does not accept tabs as indentation or separators; use spaces";

// Rejects characters this reader does not accept anywhere in a line.
function checkCharacters(line, lineNo) {
  if (LINE_BREAK.test(line)) {
    throw new FrontmatterError(lineNo, "contains a carriage return or a Unicode line or paragraph separator, which YAML reads as a line break");
  }
  if (NON_PRINTABLE.test(line)) {
    throw new FrontmatterError(lineNo, "contains a control character YAML does not allow");
  }
}

/**
 * Splits a document into its frontmatter lines and its body. The frontmatter
 * opens with a first line that is exactly `---` and closes at the next such
 * line, so a `---` inside a value does not end it. Returns null when the
 * document has no frontmatter.
 */
export function splitFrontmatter(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return null;
  const end = lines.indexOf("---", 1);
  if (end === -1) return null;
  return { lines: lines.slice(1, end), body: lines.slice(end + 1).join("\n") };
}

/**
 * Parses frontmatter lines into fields keyed by name. Each field is either
 * `{ kind: "scalar", value, plain, line }` or `{ kind: "sequence", items, line }`,
 * where each item is `{ value, plain }`. `line` is the field's line in the file,
 * counting the opening `---` as line 1.
 */
export function parseFrontmatter(lines) {
  const fields = Object.create(null);
  let i = 0;
  while (i < lines.length) {
    const lineNo = i + 2;
    const line = lines[i];
    checkCharacters(line, lineNo);
    if (/^ *(?:#|$)/.test(line)) {
      i++;
      continue;
    }
    if (/^ *\t/.test(line)) {
      throw new FrontmatterError(lineNo, TAB_MESSAGE);
    }
    if (/^ +-(?: |$)/.test(line)) {
      throw new FrontmatterError(lineNo, "indented line: a block sequence is not read; write the list inline, e.g. tags: [a, b]");
    }
    if (/^ /.test(line)) {
      throw new FrontmatterError(
        lineNo,
        "indented line: only top-level `key: value` lines are supported (a value that continues onto the next line must be double-quoted)",
      );
    }
    const match = line.match(KEY_LINE);
    if (!match) {
      const beforeValue = line.split(/["'[]/)[0];
      throw new FrontmatterError(lineNo, beforeValue.includes("\t") ? TAB_MESSAGE : "not a `key: value` line");
    }
    const key = match[1];
    if (key in fields) {
      throw new FrontmatterError(lineNo, `duplicate key: ${key}`);
    }
    const raw = match[2] ?? "";
    if (raw.startsWith("\t")) {
      throw new FrontmatterError(lineNo, TAB_MESSAGE);
    }
    if (raw.startsWith('"')) {
      const { value, consumed } = readDoubleQuoted(lines, i, line.indexOf('"', key.length + 1));
      fields[key] = { kind: "scalar", value, plain: false, line: lineNo };
      i += consumed;
      continue;
    }
    if (raw.startsWith("'")) {
      fields[key] = { kind: "scalar", value: readSingleQuoted(raw, lineNo), plain: false, line: lineNo };
    } else if (raw.startsWith("[")) {
      fields[key] = { kind: "sequence", items: readFlowSequence(raw, lineNo), line: lineNo };
    } else {
      fields[key] = { kind: "scalar", value: readPlain(raw, lineNo), plain: true, line: lineNo };
    }
    i++;
  }
  return fields;
}

/**
 * True when `text` holds a character this reader rejects anywhere in a
 * document, such as a control character, a lone surrogate or U+FFFE, so no
 * document could hold it.
 */
export function hasUnreadableCharacter(text) {
  return NON_PRINTABLE.test(text);
}

/** True when a scalar or sequence item is plain text YAML would read as a non-string. */
export function isNonString(scalar) {
  return scalar.plain === true && NON_STRING.test(scalar.value);
}

// Reads a double-quoted scalar that opens at column `start` of lines[index]
// and may continue onto later lines, folding line breaks the way YAML does.
function readDoubleQuoted(lines, index, start) {
  const startNo = index + 2;
  const pieces = [];
  let current = "";
  let lineIndex = index;
  let col = start + 1;
  for (;;) {
    const line = lines[lineIndex];
    while (col < line.length) {
      const c = line[col];
      if (c === "\\") {
        const next = line[col + 1];
        if (next !== '"' && next !== "\\") {
          throw new FrontmatterError(lineIndex + 2, 'unsupported escape: only \\" and \\\\ are read');
        }
        current += next;
        col += 2;
        continue;
      }
      if (c === '"') {
        pieces.push(current);
        const rest = line.slice(col + 1);
        if (lineIndex > index && rest.trim() !== "") {
          throw new FrontmatterError(
            lineIndex + 2,
            `unexpected text after a double-quoted string that opened on line ${startNo}: ${JSON.stringify(rest.trim())}`,
          );
        }
        assertNothingAfter(rest, lineIndex + 2);
        return { value: fold(pieces), consumed: lineIndex - index + 1 };
      }
      current += c;
      col++;
    }
    pieces.push(current);
    current = "";
    lineIndex++;
    if (lineIndex >= lines.length) {
      throw new FrontmatterError(startNo, "unterminated double-quoted string");
    }
    checkCharacters(lines[lineIndex], lineIndex + 2);
    col = 0;
  }
}

// YAML line folding for a quoted scalar split across lines: whitespace around
// each break is dropped, a single break becomes a space, and each blank line
// becomes a newline.
function fold(pieces) {
  if (pieces.length === 1) return pieces[0];
  let out = pieces[0].replace(/[ \t]+$/, "");
  let blanks = 0;
  for (let k = 1; k < pieces.length; k++) {
    const last = k === pieces.length - 1;
    let piece = pieces[k].replace(/^[ \t]+/, "");
    if (!last) piece = piece.replace(/[ \t]+$/, "");
    if (!last && piece === "") {
      blanks++;
      continue;
    }
    out += blanks > 0 ? "\n".repeat(blanks) : " ";
    blanks = 0;
    out += piece;
  }
  return out;
}

function readSingleQuoted(raw, lineNo) {
  const close = raw.indexOf("'", 1);
  if (close === -1) {
    throw new FrontmatterError(
      lineNo,
      "unterminated single-quoted string (a value that continues onto the next line must be double-quoted)",
    );
  }
  if (raw[close + 1] === "'") {
    throw new FrontmatterError(lineNo, "escaped single quote ('') is not read; use double quotes");
  }
  assertNothingAfter(raw.slice(close + 1), lineNo);
  return raw.slice(1, close);
}

function readPlain(raw, lineNo) {
  const value = raw.replace(/ +$/, "");
  checkPlain(value, lineNo, "block");
  return value;
}

// Rejects plain text that YAML would not read as one plain string.
function checkPlain(value, lineNo, context) {
  if (value === "") return;
  if (value.includes("\t")) {
    throw new FrontmatterError(lineNo, TAB_MESSAGE);
  }
  if (
    /^[,[\]{}#&*!|>'"%@`]/.test(value) ||
    /^[-?:](?: |$)/.test(value) ||
    /:(?: |$)/.test(value) ||
    / #/.test(value) ||
    // In a flow sequence, `?` and `:` start a mapping entry, and `?` anywhere
    // makes PyYAML fail, so neither is read as part of a plain item.
    (context === "flow" && (/[,[\]{}?]/.test(value) || value.startsWith(":")))
  ) {
    throw new FrontmatterError(
      lineNo,
      `YAML would not read ${JSON.stringify(value)} as a plain string (a comment, an indicator character or ": "); quote it`,
    );
  }
}

// A flow sequence on one line: `[a, "b c", 'd']`, with an optional trailing
// comma. Items are plain or quoted scalars; nested collections are rejected.
function readFlowSequence(raw, lineNo) {
  const items = [];
  let pos = 1;
  const skipSpace = () => {
    while (raw[pos] === " ") pos++;
    if (raw[pos] === "\t") throw new FrontmatterError(lineNo, TAB_MESSAGE);
  };
  skipSpace();
  if (raw[pos] === "]") {
    assertNothingAfter(raw.slice(pos + 1), lineNo);
    return items;
  }
  for (;;) {
    skipSpace();
    if (pos >= raw.length) {
      throw new FrontmatterError(lineNo, "unterminated flow sequence (it must close on the same line)");
    }
    const c = raw[pos];
    let item;
    if (c === '"' || c === "'") {
      const close = raw.indexOf(c, pos + 1);
      if (close === -1) throw new FrontmatterError(lineNo, "unterminated quoted item in a flow sequence");
      item = { value: raw.slice(pos + 1, close), plain: false };
      if (c === '"' && item.value.includes("\\")) {
        throw new FrontmatterError(lineNo, "escapes are not read in a quoted sequence item");
      }
      if (c === "'" && raw[close + 1] === "'") {
        throw new FrontmatterError(lineNo, "escaped single quote ('') is not read; use double quotes");
      }
      pos = close + 1;
    } else if (c === "," || c === "]") {
      throw new FrontmatterError(lineNo, "empty item in a flow sequence");
    } else {
      let end = pos;
      while (end < raw.length && raw[end] !== "," && raw[end] !== "]") end++;
      const text = raw.slice(pos, end).replace(/ +$/, "");
      checkPlain(text, lineNo, "flow");
      item = { value: text, plain: true };
      pos = end;
    }
    items.push(item);
    skipSpace();
    if (raw[pos] === ",") {
      pos++;
      skipSpace();
      if (raw[pos] === "]") {
        assertNothingAfter(raw.slice(pos + 1), lineNo);
        return items;
      }
      continue;
    }
    if (raw[pos] === "]") {
      assertNothingAfter(raw.slice(pos + 1), lineNo);
      return items;
    }
    throw new FrontmatterError(lineNo, "expected , or ] in a flow sequence");
  }
}

function assertNothingAfter(rest, lineNo) {
  if (rest.includes("\t")) {
    throw new FrontmatterError(lineNo, TAB_MESSAGE);
  }
  if (rest.trim() !== "") {
    throw new FrontmatterError(
      lineNo,
      `unexpected text after the value: ${JSON.stringify(rest.trim())} (trailing comments are not read)`,
    );
  }
}
