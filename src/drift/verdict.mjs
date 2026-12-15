/**
 * `anchor-watch drift verdict` (SPEC-002): judges claude's output for a run,
 * prints the findings, and always removes the run.
 *
 * Exit codes: 0 no drift, 1 drift found, 2 no verdict — no output, output that
 * cannot be read or does not match the schema, an error result, or any denied
 * tool call. A run that could not read what it needed is incomplete, so a
 * denial fails it whatever it found.
 */

import { randomBytes } from "node:crypto";
import { readFileSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const META = "meta.json";
// Everything prepare writes, plus claude's output. Cleanup removes exactly these.
const RUN_ENTRIES = [
  "head",
  "base",
  "diff",
  "export.index",
  "system-prompt.md",
  "prompt.md",
  "verdict.schema.json",
  "claude-args",
  "claude-min-version",
  "claude-output.json",
  "meta.json",
];

function readMeta(runDir) {
  try {
    const meta = JSON.parse(readFileSync(join(runDir, META), "utf-8"));
    return meta?.anchorWatchRun === 1 ? meta : null;
  } catch {
    return null;
  }
}

/**
 * Removes a run: every entry a run writes, `meta.json` last so a run that
 * cannot be fully removed is still recognised as one. Nothing else in the
 * directory is touched, and the directory itself is removed when that leaves it
 * empty (a mount point stays, for its owner to remove). The exports are plain
 * directories, so the repository holds nothing to clean. Never throws.
 */
export function cleanup(runDir) {
  if (readMeta(runDir) === null) return;
  for (const entry of RUN_ENTRIES) {
    try {
      rmSync(join(runDir, entry), { recursive: true, force: true });
    } catch {
      // Best effort: a leftover file must not hide the verdict.
    }
  }
  try {
    rmdirSync(runDir);
  } catch {
    // Not empty, or a mount point the caller removes.
  }
}

// Checks the structured output against the verdict schema's shape. The schema
// file is what claude is held to; this is the same contract, checked here.
export function schemaProblem(output) {
  if (output === null || typeof output !== "object" || Array.isArray(output)) return "it is not an object";
  if (!Array.isArray(output.findings)) return "findings is not an array";
  if (typeof output.summary !== "string") return "summary is not a string";
  for (const [i, f] of output.findings.entries()) {
    if (f === null || typeof f !== "object" || Array.isArray(f)) return `finding ${i + 1} is not an object`;
    for (const key of ["file", "affected_artifact", "justification", "suggestion"]) {
      if (typeof f[key] !== "string") return `finding ${i + 1} has no ${key} string`;
    }
    if (f.lines !== undefined && typeof f.lines !== "string") return `finding ${i + 1} has a lines value that is not a string`;
  }
  return null;
}

// Text from the model or the repository, made safe to print: C0 control
// characters other than tab and newline (ESC and lone carriage returns among
// them), DEL, C1 controls and bidirectional controls are shown as \u escapes,
// so output cannot move the cursor, rewrite earlier lines, or reorder text in a
// terminal or a CI log.
export function printable(value) {
  return String(value).replace(
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

// A bold rule line marks where each block starts. GitLab's job log drops
// empty lines, so a blank line cannot separate findings there.
function heading(out, title) {
  out(`\x1b[1;33m━━━━ ${title} ${"━".repeat(Math.max(4, 60 - title.length))}\x1b[0m`);
}

function formatFindings(out, result) {
  const { findings } = result;
  if (findings.length === 0) out("No drift detected.");
  findings.forEach((f, i) => {
    const location = f.lines ? `${f.file}:${f.lines}` : f.file;
    heading(out, `Drift finding ${i + 1} of ${findings.length}`);
    out(`DRIFT: ${printable(location)}`);
    out(`  Affected:   ${printable(f.affected_artifact)}`);
    out(`  Reason:     ${printable(f.justification)}`);
    out(`  Suggestion: ${printable(f.suggestion)}`);
  });
  if (result.summary) {
    heading(out, "Summary");
    out(printable(result.summary));
  }
}

// What a denied call tried to reach.
function describeDenial(d) {
  const input = d?.tool_input ?? {};
  if (input.command !== undefined) return String(input.command);
  if (input.file_path !== undefined) return String(input.file_path);
  if (input.pattern !== undefined) {
    return input.path === undefined ? String(input.pattern) : `${input.pattern} in ${input.path}`;
  }
  if (input.path !== undefined) return String(input.path);
  return JSON.stringify(input);
}

function judge(runDir, meta, out, err) {
  if (meta.empty) {
    out("Empty diff — nothing to check.");
    return 0;
  }
  const outputPath = join(runDir, "claude-output.json");
  let text;
  try {
    text = readFileSync(outputPath, "utf-8");
  } catch {
    err("anchor-watch drift: claude produced no output.");
    return 2;
  }
  if (text.trim() === "") {
    err("anchor-watch drift: claude produced no output.");
    return 2;
  }
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    err("anchor-watch drift: claude's output is not JSON:");
    err(printable(text.slice(0, 2000)));
    return 2;
  }
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    err("anchor-watch drift: claude's output is not a result object.");
    return 2;
  }

  // Printed before anything else is judged, so a run that fails still shows
  // what it was refused.
  const denials = Array.isArray(result.permission_denials) ? result.permission_denials : [];
  if (denials.length > 0) {
    heading(out, `Denied tool calls (${denials.length})`);
    for (const d of denials) out(`DENIED: ${printable(d?.tool_name)}: ${printable(describeDenial(d))}`);
  }

  if (result.is_error === true || (result.subtype !== undefined && result.subtype !== "success")) {
    const kind = result.subtype !== undefined && result.subtype !== "success" ? ` (${printable(result.subtype)})` : "";
    err(`anchor-watch drift: claude ended with an error${kind}.`);
    if (typeof result.result === "string" && result.result !== "") err(printable(result.result.slice(0, 2000)));
    return 2;
  }
  const structured = result.structured_output;
  if (structured === undefined || structured === null) {
    err("anchor-watch drift: claude's output has no structured verdict.");
    return 2;
  }
  const problem = schemaProblem(structured);
  if (problem !== null) {
    err(`anchor-watch drift: the verdict does not match the schema: ${problem}.`);
    return 2;
  }

  formatFindings(out, structured);

  if (denials.length > 0) {
    err(
      `anchor-watch drift: ${denials.length} tool call(s) were denied, so the drift detector ` +
        "could not read everything it needed. The run is incomplete.",
    );
    return 2;
  }
  return structured.findings.length > 0 ? 1 : 0;
}

/**
 * Judges a run and removes it. Returns the exit code.
 *
 * In GitHub Actions a line of output that starts with `::` is a workflow
 * command, and a finding, a denial or claude's own text can hold such a line:
 * printable() keeps newlines. So everything judge prints there sits between
 * `::stop-commands::<token>` and `::<token>::`, with a token drawn fresh for
 * each run, which turns command processing off and back on around it. GitHub
 * reads commands from both standard output and standard error, and the two
 * streams can reach the log in either order, so there everything judge prints
 * goes to standard output, where the markers are, and stays between them.
 */
export function verdict({ runDir, out = console.log, err = console.error, env = process.env }) {
  const meta = readMeta(runDir);
  if (meta === null) {
    err(`anchor-watch drift: ${runDir} is not an anchor-watch run directory.`);
    return 2;
  }
  const token = env.GITHUB_ACTIONS === "true" ? randomBytes(16).toString("hex") : null;
  if (token !== null) out(`::stop-commands::${token}`);
  try {
    return judge(runDir, meta, out, token === null ? err : out);
  } finally {
    if (token !== null) out(`::${token}::`);
    cleanup(runDir);
  }
}
