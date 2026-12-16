/**
 * The repository's index configuration, `.anchor-watch/index.json`
 * (SPEC-001, "Declared Fields"; ADR-010): extra frontmatter fields a
 * repository requires of its specs or ADRs, each with a fixed list of
 * allowed values and a column in the index.
 *
 * It is read from the same tree as the documents, the working tree or the
 * commit `--check --ref` names, and checked strictly: anything it does not
 * expect is reported, never ignored.
 *
 *   {
 *     "decisions": {
 *       "fields": [
 *         { "name": "signoff", "column": "Signoff", "values": ["pending", "approved"] }
 *       ]
 *     }
 *   }
 */

import { collapse } from "./cell.mjs";

export const CONFIG_DIR = ".anchor-watch";
export const CONFIG_PATH = `${CONFIG_DIR}/index.json`;
export const CONFIG_MAX_BYTES = 64 * 1024;

// The fields every document already requires, and the columns every index
// already has. A declared field or column may not reuse one.
export const BUILT_IN_FIELDS = ["title", "description", "status", "tags"];
export const BUILT_IN_COLUMNS = ["Number", "Title", "Description", "Status", "Tags"];

// A frontmatter key (see frontmatter.mjs), lowercase only.
const FIELD_NAME = /^[a-z_][a-z0-9_-]*$/;

// Characters that have no place in a single table cell: C0 and C1 controls.
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

const SET_KEYS = ["specs", "decisions"];
const FIELD_KEYS = ["name", "column", "values"];

/** No declared fields: what a repository without the file gets. */
export const NO_CONFIG = Object.freeze({ specs: [], decisions: [] });

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks parsed configuration. Returns `{ config, errors }`: the declared
 * fields of each set, by set key, and every problem found, each as a message
 * naming the setting it is about.
 */
export function checkConfig(parsed) {
  const errors = [];
  const config = { specs: [], decisions: [] };
  const fail = (where, message) => errors.push(`${CONFIG_PATH}: ${where}${message}`);

  if (!isObject(parsed)) {
    fail("", "the top level must be an object, such as {\"decisions\": {\"fields\": [...]}}");
    return { config, errors };
  }
  for (const key of Object.keys(parsed)) {
    if (!SET_KEYS.includes(key)) fail("", `unknown key ${JSON.stringify(key)}; expected ${SET_KEYS.join(" or ")}`);
  }

  for (const setKey of SET_KEYS) {
    if (!Object.hasOwn(parsed, setKey)) continue;
    const set = parsed[setKey];
    if (!isObject(set)) {
      fail(`${setKey}: `, "must be an object, such as {\"fields\": [...]}");
      continue;
    }
    for (const key of Object.keys(set)) {
      if (key !== "fields") fail(`${setKey}: `, `unknown key ${JSON.stringify(key)}; expected fields`);
    }
    if (!Object.hasOwn(set, "fields")) {
      fail(`${setKey}: `, "missing key fields");
      continue;
    }
    if (!Array.isArray(set.fields)) {
      fail(`${setKey}.fields: `, "must be a list");
      continue;
    }

    const names = new Set();
    const columns = new Set(BUILT_IN_COLUMNS);
    const fields = [];
    set.fields.forEach((field, i) => {
      const where = `${setKey}.fields[${i}]`;
      const before = errors.length;
      if (!isObject(field)) {
        fail(`${where}: `, "must be an object with name, column and values");
        return;
      }
      for (const key of Object.keys(field)) {
        if (!FIELD_KEYS.includes(key)) fail(`${where}: `, `unknown key ${JSON.stringify(key)}; expected name, column or values`);
      }
      for (const key of FIELD_KEYS) {
        if (!Object.hasOwn(field, key)) fail(`${where}: `, `missing key ${key}`);
      }

      const { name, column, values } = field;
      if (Object.hasOwn(field, "name")) {
        if (typeof name !== "string" || !FIELD_NAME.test(name)) {
          fail(
            `${where}.name: `,
            `${JSON.stringify(name)} is not a lowercase frontmatter key: a lowercase letter or underscore, then lowercase letters, digits, underscores or hyphens`,
          );
        } else if (BUILT_IN_FIELDS.includes(name)) {
          fail(`${where}.name: `, `${JSON.stringify(name)} is a built-in field`);
        } else if (names.has(name)) {
          fail(`${where}.name: `, `${JSON.stringify(name)} is declared more than once`);
        } else {
          names.add(name);
        }
      }

      if (Object.hasOwn(field, "column")) {
        if (typeof column !== "string" || column === "") {
          fail(`${where}.column: `, "must be a non-empty string");
        } else if (column.includes("|") || CONTROL.test(column) || collapse(column) !== column) {
          fail(
            `${where}.column: `,
            `${JSON.stringify(column)} would break the table: a heading has no |, no control character, and only single spaces between words`,
          );
        } else if (columns.has(column)) {
          fail(`${where}.column: `, `${JSON.stringify(column)} is already a column of the index`);
        } else {
          columns.add(column);
        }
      }

      if (Object.hasOwn(field, "values")) {
        if (!Array.isArray(values) || values.length === 0) {
          fail(`${where}.values: `, "must be a non-empty list of strings");
        } else {
          const seen = new Set();
          values.forEach((value, j) => {
            const at = `${where}.values[${j}]: `;
            if (typeof value !== "string" || value === "") {
              fail(at, "must be a non-empty string");
            } else if (CONTROL.test(value) || collapse(value) !== value) {
              fail(at, `${JSON.stringify(value)} has a control character, or whitespace other than single spaces between words`);
            } else if (seen.has(value)) {
              fail(at, `${JSON.stringify(value)} is listed more than once`);
            } else {
              seen.add(value);
            }
          });
        }
      }

      if (errors.length === before) fields.push({ name, column, values: [...values] });
    });
    config[setKey] = fields;
  }

  return { config, errors };
}
