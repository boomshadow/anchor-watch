/**
 * `anchor-watch drift` (SPEC-002): the one-shot a CI job runs. It prepares a
 * run, runs the image's own `claude` with the prepared arguments in the head
 * checkout, and judges the output, exactly the three steps a developer's
 * machine runs through the local plug.
 */

import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { prepare, RUN_FILES } from "./prepare.mjs";
import { verdict } from "./verdict.mjs";

/** Reads a NUL-separated argument list, as prepare writes it. */
export function readArgs(path) {
  const text = readFileSync(path, "utf-8");
  return text.split("\0").slice(0, -1);
}

export function runDrift({ cwd, runDir, base, head, env, out = console.log, err = console.error }) {
  const prepared = prepare({ cwd, runDir, base, head, env });
  const dir = prepared.runDir;
  if (!prepared.empty) {
    const input = openSync(join(dir, RUN_FILES.prompt), "r");
    const output = openSync(join(dir, RUN_FILES.output), "w");
    try {
      const result = spawnSync("claude", readArgs(join(dir, RUN_FILES.args)), {
        cwd: join(dir, RUN_FILES.head),
        env,
        stdio: [input, output, "inherit"],
      });
      if (result.error) err(`anchor-watch drift: cannot run claude: ${result.error.message}`);
    } finally {
      closeSync(input);
      closeSync(output);
    }
  }
  // Unconditionally: it judges whatever claude left, and removes the run.
  return verdict({ runDir: dir, out, err });
}
