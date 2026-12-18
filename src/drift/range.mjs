/**
 * Which two commits a drift check compares (SPEC-002, "Choosing the commits").
 *
 * Explicit --base/--head win. --head alone takes the local rule below with that
 * head, which is how a pre-push hook checks the commit being pushed rather than
 * the checked-out one. Otherwise the CI environment decides: a GitLab
 * merge request pipeline (including merged results and merge trains), a GitLab
 * branch pipeline on a branch other than the default, or a GitHub pull_request
 * event. pull_request_target is never served: it runs with the base
 * repository's secrets on changes from forks. Outside CI the default is the
 * change on the checked-out branch: from where HEAD left the remote's default
 * branch, to HEAD. Anything else is an error, never a guess.
 *
 * A GitHub pull request from a fork is not checked at all (forkSkip): the
 * check never runs a fork's change with the repository's credential.
 */

import { readFileSync } from "node:fs";
import { git } from "../git.mjs";

export class DriftError extends Error {}

// A default branch name reaches a refspec, so only plain ref characters pass.
const BRANCH_NAME = /^[A-Za-z0-9._/-]+$/;
// A full object name, SHA-1 or SHA-256.
const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The commit `rev` names, as a full object name, or null when it names none. */
export function resolveCommit(root, rev) {
  const out = git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`], {
    allowFailure: true,
  });
  return out === null ? null : out.toString("utf-8").trim();
}

function mustResolve(root, rev, what) {
  const sha = resolveCommit(root, rev);
  if (sha === null) throw new DriftError(`${what} ${rev} does not resolve to a commit in this repository.`);
  return sha;
}

function mergeBase(root, a, b) {
  const out = git(root, ["merge-base", "--end-of-options", a, b], { allowFailure: true });
  if (out === null) throw new DriftError(`${a} and ${b} have no common ancestor.`);
  return out.toString("utf-8").trim();
}

// A CI clone is often shallow, which hides the base commit and the merge base.
// Failure is expected and ignored when the clone is already complete.
function unshallow(root) {
  git(root, ["fetch", "--quiet", "--unshallow"], { allowFailure: true });
}

// The pull_request object of a GitHub pull_request event, or null for any
// other environment.
function githubPullRequest(env) {
  if (env.GITHUB_EVENT_NAME !== "pull_request" || !env.GITHUB_EVENT_PATH) return null;
  let payload;
  try {
    payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf-8"));
  } catch (error) {
    throw new DriftError(`Cannot read the GitHub event payload: ${error.message}`);
  }
  if (payload === null || typeof payload.pull_request !== "object" || payload.pull_request === null) {
    throw new DriftError("The GitHub event payload has no pull_request.");
  }
  return payload.pull_request;
}

/**
 * Why a check is skipped, or null when it runs. A GitHub pull request whose
 * head is in another repository than its base, a fork, is skipped: the check
 * never runs a fork's change with the repository's credential. A head
 * repository that no longer exists (a deleted fork) counts as a fork.
 */
export function forkSkip(env) {
  const pullRequest = githubPullRequest(env);
  if (pullRequest === null) return null;
  const baseRepo = pullRequest.base?.repo?.full_name;
  if (typeof baseRepo !== "string" || baseRepo === "") {
    throw new DriftError("The GitHub event payload has no pull_request base repository.");
  }
  const headRepo = pullRequest.head?.repo?.full_name;
  if (headRepo === baseRepo) return null;
  const from = typeof headRepo === "string" && headRepo !== "" ? headRepo : "a repository that no longer exists";
  return (
    `Skipped: this pull request comes from a fork (${from}), and the drift check never runs a fork's change ` +
    `with ${baseRepo}'s credential. To check it, push the change to a branch in this repository and open ` +
    "the pull request from there."
  );
}

/**
 * Returns { base, head, mode } with base and head as full commit ids.
 * `args` holds the explicit --base/--head: both, neither, or --head alone;
 * `env` is the environment to read CI variables from.
 */
export function determineRange(root, args, env) {
  if (args.base !== undefined && args.head === undefined) {
    throw new DriftError("--base needs --head: give both, --head alone, or neither.");
  }
  if (args.base === undefined && args.head !== undefined) {
    return localRange(root, mustResolve(root, args.head, "--head"));
  }
  if (args.base !== undefined) {
    return {
      base: mustResolve(root, args.base, "--base"),
      head: mustResolve(root, args.head, "--head"),
      mode: "explicit",
    };
  }

  // GitLab merge request pipeline. The diff base is already the merge base.
  // In a merged results or merge train pipeline the commit is a merge of the
  // source branch into the target branch, so from the diff base the target
  // branch's own later commits would show up as part of the change. The base
  // is GitLab's pipeline base, which it documents as showing only the merge
  // request's changes, or else the merge commit's first parent.
  const mrBase = env.CI_MERGE_REQUEST_DIFF_BASE_SHA;
  const commitSha = env.CI_COMMIT_SHA;
  if (mrBase && commitSha) {
    unshallow(root);
    const merged = env.CI_MERGE_REQUEST_EVENT_TYPE === "merged_result" || env.CI_MERGE_REQUEST_EVENT_TYPE === "merge_train";
    if (merged) {
      const head = mustResolve(root, commitSha, "CI_COMMIT_SHA");
      if (env.CI_MERGE_REQUEST_PIPELINE_BASE_SHA) {
        return {
          base: mustResolve(root, env.CI_MERGE_REQUEST_PIPELINE_BASE_SHA, "CI_MERGE_REQUEST_PIPELINE_BASE_SHA"),
          head,
          mode: "gitlab-merged-result",
        };
      }
      const parents = git(root, ["rev-list", "--parents", "-n", "1", "--end-of-options", head])
        .toString("utf-8")
        .trim()
        .split(" ")
        .slice(1);
      if (parents.length !== 2) {
        throw new DriftError(
          `A ${env.CI_MERGE_REQUEST_EVENT_TYPE} pipeline's commit ${head} is not a merge of two commits, so it has no base to compare with.`,
        );
      }
      return { base: parents[0], head, mode: "gitlab-merged-result" };
    }
    return {
      base: mustResolve(root, mrBase, "CI_MERGE_REQUEST_DIFF_BASE_SHA"),
      head: mustResolve(root, commitSha, "CI_COMMIT_SHA"),
      mode: "gitlab-merge-request",
    };
  }

  // GitLab branch pipeline on a branch other than the default: how a pull
  // mirror of a repository hosted elsewhere runs CI, with no merge requests.
  const branch = env.CI_COMMIT_BRANCH;
  const defaultBranch = env.CI_DEFAULT_BRANCH;
  if (branch && defaultBranch && branch !== defaultBranch && commitSha) {
    if (!BRANCH_NAME.test(defaultBranch)) {
      throw new DriftError(`Unexpected default branch name: ${defaultBranch}`);
    }
    unshallow(root);
    git(root, ["fetch", "--quiet", "origin", `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`]);
    const head = mustResolve(root, commitSha, "CI_COMMIT_SHA");
    // Not the tip of the default branch: commits merged there after the
    // branch was cut would show up reversed in the diff.
    return { base: mergeBase(root, `refs/remotes/origin/${defaultBranch}`, head), head, mode: "gitlab-branch" };
  }

  // GitHub pull request. Only pull_request: a pull_request_target workflow runs
  // with the base repository's secrets on a fork's change, and falls through to
  // the unrecognised-CI refusal below.
  const pullRequest = githubPullRequest(env);
  if (pullRequest !== null) {
    const baseSha = pullRequest.base?.sha;
    const headSha = pullRequest.head?.sha;
    if (!OBJECT_ID.test(baseSha ?? "") || !OBJECT_ID.test(headSha ?? "")) {
      throw new DriftError("The GitHub event payload has no pull_request base and head commits.");
    }
    // Nothing is fetched: in GitHub Actions the checkout's .git belongs to the
    // runner's user, and anything this root container wrote there would stay
    // root-owned after the job (ADR-008). The whole history has to be there
    // already, which actions/checkout gives with fetch-depth: 0.
    const shallow = git(root, ["rev-parse", "--is-shallow-repository"]).toString("utf-8").trim() === "true";
    if (shallow || resolveCommit(root, baseSha) === null || resolveCommit(root, headSha) === null) {
      throw new DriftError(
        "The pull request's base and head commits and their history are not all in this checkout. " +
          "Check the repository out with actions/checkout and fetch-depth: 0.",
      );
    }
    const head = mustResolve(root, headSha, "the pull request head");
    return { base: mergeBase(root, mustResolve(root, baseSha, "the pull request base"), head), head, mode: "github-pull-request" };
  }

  // In CI, anything not recognised above is an error rather than a fall back
  // to the local default, which would compare against whatever a CI clone
  // happens to hold.
  if (env.CI || env.GITLAB_CI || env.GITHUB_ACTIONS) {
    throw new DriftError(
      "Cannot determine what to check in this CI pipeline. Run it in a GitLab merge request pipeline, " +
        "a GitLab branch pipeline on a branch other than the default branch, or a GitHub pull_request " +
        "workflow, or pass --base and --head.",
    );
  }

  // Local default: the change on the checked-out branch.
  return localRange(root, mustResolve(root, "HEAD", "HEAD"));
}

// The local rule: from where `head` left the remote's default branch, to `head`.
function localRange(root, head) {
  let defaultRef = null;
  const symbolic = git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], { allowFailure: true });
  if (symbolic !== null) defaultRef = symbolic.toString("utf-8").trim();
  else if (resolveCommit(root, "refs/remotes/origin/main") !== null) defaultRef = "refs/remotes/origin/main";
  if (defaultRef === null) {
    throw new DriftError(
      "Cannot find the remote's default branch (origin/HEAD or origin/main). Run git fetch origin, " +
        "or pass --base and --head.",
    );
  }
  return { base: mergeBase(root, mustResolve(root, defaultRef, defaultRef), head), head, mode: "local" };
}
