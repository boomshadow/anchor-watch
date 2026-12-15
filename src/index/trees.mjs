/**
 * The two places `anchor-watch index` reads documents from: the working tree
 * on disk, or a commit read from git objects without checking it out.
 *
 * Both expose the same three operations, with paths relative to the
 * repository root:
 *
 *   kind(path)  "absent", "directory", "file", "symlink" or "other"; a
 *               symbolic link is reported as one, never followed
 *   list(dir)   [{ name, kind }] where kind is "file", "symlink" or "other"
 *   read(path)  the file's bytes as a Buffer, or null when it does not exist
 */

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../git.mjs";

export class TreeError extends Error {}

export class WorkingTree {
  constructor(root) {
    this.root = root;
    this.label = "the working tree";
  }

  kind(path) {
    const stat = lstatSync(join(this.root, path), { throwIfNoEntry: false });
    if (stat === undefined) return "absent";
    if (stat.isSymbolicLink()) return "symlink";
    if (stat.isDirectory()) return "directory";
    return stat.isFile() ? "file" : "other";
  }

  list(dir) {
    return readdirSync(join(this.root, dir), { withFileTypes: true }).map((entry) => ({
      name: entry.name,
      kind: entry.isSymbolicLink() ? "symlink" : entry.isFile() ? "file" : "other",
    }));
  }

  read(path) {
    const stat = lstatSync(join(this.root, path), { throwIfNoEntry: false });
    if (stat === undefined) return null;
    if (stat.isSymbolicLink()) throw new TreeError(`${path} is a symbolic link, not a file`);
    if (!stat.isFile()) throw new TreeError(`${path} is not a file`);
    return readFileSync(join(this.root, path));
  }
}

export class CommitTree {
  /** Resolves `ref` to a commit in the repository whose top level is `root`. */
  constructor(root, ref) {
    this.root = root;
    const prefix = git(root, ["rev-parse", "--show-prefix"]).toString("utf-8").trim();
    if (prefix !== "") {
      throw new TreeError(`run from the repository root, not from ${prefix}`);
    }
    const sha = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], {
      allowFailure: true,
    });
    if (sha === null) {
      throw new TreeError(`cannot resolve ${JSON.stringify(ref)} to a commit`);
    }
    this.sha = sha.toString("utf-8").trim();
    this.label = `commit ${this.sha.slice(0, 12)}`;
  }

  // The entry for `path` in the commit as { mode, type }, or null.
  entry(path) {
    const out = git(this.root, ["ls-tree", "-z", "--full-tree", this.sha, "--", path]).toString("utf-8");
    for (const record of out.split("\0")) {
      if (record === "") continue;
      const tab = record.indexOf("\t");
      if (record.slice(tab + 1) !== path) continue;
      const [mode, type] = record.slice(0, tab).split(" ");
      return { mode, type };
    }
    return null;
  }

  kind(path) {
    const found = this.entry(path);
    if (found === null) return "absent";
    if (found.type === "tree") return "directory";
    return kindOf(found.mode, found.type);
  }

  list(dir) {
    const out = git(this.root, ["ls-tree", "-z", `${this.sha}:${dir}`]).toString("utf-8");
    return out
      .split("\0")
      .filter((record) => record !== "")
      .map((record) => {
        const tab = record.indexOf("\t");
        const [mode, type] = record.slice(0, tab).split(" ");
        return { name: record.slice(tab + 1), kind: kindOf(mode, type) };
      });
  }

  read(path) {
    const found = this.entry(path);
    if (found === null) return null;
    const kind = kindOf(found.mode, found.type);
    if (kind === "symlink") throw new TreeError(`${path} is a symbolic link in ${this.label}, not a file`);
    if (kind !== "file") throw new TreeError(`${path} is not a file in ${this.label}`);
    return git(this.root, ["cat-file", "blob", `${this.sha}:${path}`]);
  }
}

function kindOf(mode, type) {
  if (mode === "120000") return "symlink";
  return type === "blob" ? "file" : "other";
}
