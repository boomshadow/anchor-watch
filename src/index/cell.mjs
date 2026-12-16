/**
 * Text as a single-line Markdown table cell, shared by the index renderer and
 * the check of the repository's declared columns and values (SPEC-001).
 */

// The characters Python's str.split() treats as whitespace. The skills'
// generators collapsed whitespace with it, so this keeps table cells identical.
const WHITESPACE = /[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

/** Every run of whitespace as a single space, with none at either end. */
export function collapse(value) {
  return value
    .split(WHITESPACE)
    .filter((part) => part !== "")
    .join(" ");
}

/** A value rendered as a single-line Markdown table cell. */
export function tableCell(value) {
  return collapse(value).replaceAll("|", "\\|");
}
