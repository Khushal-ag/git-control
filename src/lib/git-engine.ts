import type {
  FileState,
  GitCommit,
  GitConflict,
  GitFile,
  GitSequencer,
  GitState,
  StashEntry,
} from "@/types/git";

import { parseCommand } from "@/lib/command-line";
import { diffFile } from "@/lib/line-diff";

type Files = Record<string, string>;

export interface CommandResult {
  nextState: GitState;
  output: string[];
  error?: boolean;
}

const AUTHOR = "learner@git-control.dev";
export const CONFLICT_MARKER = "<<<<<<<";

const ok = (nextState: GitState, ...output: string[]): CommandResult => ({
  nextState,
  output,
});

const fail = (nextState: GitState, ...output: string[]): CommandResult => ({
  nextState,
  output,
  error: true,
});

/** Own-property lookup, so names like `constructor` never hit Object.prototype. */
const own = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const without = <T>(record: Record<string, T>, keys: string[]) =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key)),
  );

const unionKeys = (...records: Record<string, unknown>[]) => [
  ...new Set(records.flatMap((record) => Object.keys(record))),
];

const short = (id: string) => id.substring(0, 7);

export function generateHash(): string {
  let hash = "";
  // An all-digit id would be an integer-like key, which objects sort first.
  while (!/[a-f]/.test(hash)) {
    hash = Array.from({ length: 7 }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
  }
  return hash;
}

export function createInitialState(): GitState {
  const file = (path: string, content: string): GitFile => ({
    path,
    state: "untracked",
    content,
  });

  return {
    initialized: false,
    commits: {},
    branches: {},
    currentBranch: null,
    HEAD: "main",
    workingDirectory: {
      "README.md": file(
        "README.md",
        "# Git Sandbox\nWelcome to your interactive visual workspace. Try running some commands!",
      ),
      "index.js": file("index.js", "console.log('Hello, Git!');"),
    },
    stagingArea: {},
    stash: [],
    reflog: [],
    mergeHead: null,
    conflicts: {},
    sequencer: null,
  };
}

// ---------------------------------------------------------------------------
// Reading the repository
// ---------------------------------------------------------------------------

/** Commit HEAD points at, or "" on a branch without commits. */
export function getHeadCommitId(state: GitState): string {
  return state.currentBranch ?
      (own(state.branches, state.currentBranch)?.commitId ?? "")
    : (own(state.commits, state.HEAD)?.id ?? "");
}

const filesOf = (state: GitState, commitId: string | undefined): Files =>
  (commitId && own(state.commits, commitId)?.files) || {};

const headFilesOf = (state: GitState) => filesOf(state, getHeadCommitId(state));

const stagedPaths = (state: GitState) => {
  const head = headFilesOf(state);
  return unionKeys(head, state.stagingArea).filter(
    (path) =>
      own(head, path) !== own(state.stagingArea, path) &&
      !own(state.conflicts, path),
  );
};

/** Tracked files whose working copy differs from the index. */
const unstagedPaths = (state: GitState) =>
  Object.keys(state.stagingArea).filter(
    (path) =>
      own(state.workingDirectory, path)?.content !== state.stagingArea[path],
  );

function ancestorsOf(
  commits: Record<string, GitCommit>,
  commitId: string,
): Set<string> {
  const ancestors = new Set<string>();
  const queue = commitId ? [commitId] : [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (ancestors.has(current)) continue;
    ancestors.add(current);
    queue.push(...(own(commits, current)?.parentIds ?? []));
  }
  return ancestors;
}

/** Find the nearest common ancestor of two commits. */
export function findMergeBase(
  commits: Record<string, GitCommit>,
  commitAId: string,
  commitBId: string,
): string | null {
  const common = ancestorsOf(commits, commitAId);
  const shared = [...ancestorsOf(commits, commitBId)].filter((id) =>
    common.has(id),
  );
  // The best base is a shared commit that no other shared commit descends from.
  return (
    shared.find((id) =>
      shared.every(
        (other) => other === id || !ancestorsOf(commits, other).has(id),
      ),
    ) ?? null
  );
}

/** Resolve HEAD, branches, short hashes, HEAD@{n} and ~ / ^ suffixes to a commit id. */
export function resolveRevision(state: GitState, rev: string): string | null {
  const match = rev.match(/^(.*?)((?:~\d*|\^\d*)*)$/);
  const base = match?.[1] ?? "";
  const reflogIndex = base.match(/^(?:HEAD|@)?@\{(\d+)\}$/)?.[1];

  let id: string | undefined;
  if (base === "HEAD" || base === "@") {
    id = getHeadCommitId(state);
  } else if (reflogIndex !== undefined) {
    const target = state.reflog[Number(reflogIndex)]?.nextHead ?? "";
    id = own(state.commits, target)?.id;
  } else if (own(state.branches, base)) {
    id = state.branches[base]!.commitId;
  } else if (/^[a-f0-9]{4,}$/i.test(base)) {
    const matches = Object.keys(state.commits).filter((commitId) =>
      commitId.startsWith(base.toLowerCase()),
    );
    id = matches.length === 1 ? matches[0] : undefined;
  }

  for (const [, kind, count] of (match?.[2] ?? "").matchAll(/([~^])(\d*)/g)) {
    const n = count ? Number(count) : 1;
    if (kind === "^") {
      if (n > 0) id = own(state.commits, id ?? "")?.parentIds[n - 1];
    } else {
      for (let i = 0; i < n && id; i++) {
        id = own(state.commits, id)?.parentIds[0];
      }
    }
  }
  return id || null;
}

const unknownRevision = (state: GitState, rev: string) =>
  fail(
    state,
    `fatal: ambiguous argument '${rev}': unknown revision or path not in the working tree.`,
  );

/** Paths matching a pathspec: exact name, `.`, a folder, or a `*` pattern. */
function matchPaths(spec: string, candidates: string[]): string[] {
  const path = spec.replace(/^\.\//, "").replace(/\/$/, "");
  if (path === "." || path === "") return candidates;
  if (path.includes("*")) {
    const pattern = new RegExp(
      `^${path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
    );
    return candidates.filter((candidate) => pattern.test(candidate));
  }
  return candidates.filter(
    (candidate) => candidate === path || candidate.startsWith(`${path}/`),
  );
}

/** Expand several pathspecs; reports the first one that matches nothing. */
function expandPaths(specs: string[], candidates: string[]) {
  const paths = new Set<string>();
  for (const spec of specs) {
    const matches = matchPaths(spec, candidates);
    if (matches.length === 0 && spec !== ".") {
      return { paths: [], unmatched: spec };
    }
    matches.forEach((path) => paths.add(path));
  }
  return { paths: [...paths], unmatched: null };
}

// ---------------------------------------------------------------------------
// Updating the repository
// ---------------------------------------------------------------------------

/** Derive every file's label from HEAD, the index and the working copy. */
export function refreshFileStates(state: GitState): GitState {
  const head = headFilesOf(state);
  let changed = false;

  const entries = Object.entries(state.workingDirectory).map(
    ([path, file]): [string, GitFile] => {
      const staged = own(state.stagingArea, path);
      const next: FileState =
        own(state.conflicts, path) ? "modified"
        : staged === undefined ? "untracked"
        : staged !== file.content ? "modified"
        : staged !== own(head, path) ? "staged"
        : "committed";
      if (next === file.state) return [path, file];
      changed = true;
      return [path, { ...file, state: next }];
    },
  );
  return changed ?
      { ...state, workingDirectory: Object.fromEntries(entries) }
    : state;
}

function withLog(
  state: GitState,
  action: string,
  previousHead: string | null,
): GitState {
  return {
    ...state,
    reflog: [
      {
        id: `reflog-${generateHash()}`,
        action,
        previousHead: previousHead || null,
        nextHead: getHeadCommitId(state) || state.HEAD,
        timestamp: Date.now(),
      },
      ...state.reflog,
    ],
  };
}

/** Point the current branch (or detached HEAD) at a commit. */
function moveHead(state: GitState, commitId: string): GitState {
  if (!state.currentBranch) return { ...state, HEAD: commitId };
  return {
    ...state,
    branches: {
      ...state.branches,
      [state.currentBranch]: { name: state.currentBranch, commitId },
    },
  };
}

function addCommit(
  state: GitState,
  commit: Pick<GitCommit, "message" | "files" | "parentIds">,
): GitState {
  const id = generateHash();
  return moveHead(
    {
      ...state,
      commits: {
        ...state.commits,
        [id]: { ...commit, id, author: AUTHOR, timestamp: Date.now() },
      },
    },
    id,
  );
}

function writeFiles(
  workingDirectory: Record<string, GitFile>,
  changes: Record<string, string | undefined>,
): Record<string, GitFile> {
  const next = { ...workingDirectory };
  for (const [path, content] of Object.entries(changes)) {
    if (content === undefined) delete next[path];
    else next[path] = { path, state: "committed", content };
  }
  return next;
}

/**
 * Move the index and working directory from HEAD to `target`, touching only the
 * paths that differ. Refuses, like Git, when that would lose uncommitted work.
 */
function switchTree(
  state: GitState,
  target: Files,
): { state: GitState } | { blocked: { dirty: string[]; untracked: string[] } } {
  const head = headFilesOf(state);
  const dirty: string[] = [];
  const untracked: string[] = [];
  const changes: Record<string, string | undefined> = {};
  const stagingArea = { ...state.stagingArea };

  for (const path of unionKeys(head, target)) {
    const from = own(head, path);
    const to = own(target, path);
    const staged = own(state.stagingArea, path);
    const working = own(state.workingDirectory, path)?.content;
    if (from === to || (staged === to && to !== undefined)) continue;

    if (staged !== from) {
      dirty.push(path);
    } else if (working !== undefined && working !== staged && working !== to) {
      (staged === undefined ? untracked : dirty).push(path);
    } else {
      changes[path] = to;
      if (to === undefined) delete stagingArea[path];
      else stagingArea[path] = to;
    }
  }

  if (dirty.length > 0 || untracked.length > 0) {
    return { blocked: { dirty, untracked } };
  }
  return {
    state: {
      ...state,
      stagingArea,
      workingDirectory: writeFiles(state.workingDirectory, changes),
    },
  };
}

function blockedBy(
  state: GitState,
  blocked: { dirty: string[]; untracked: string[] },
  action: string,
): CommandResult {
  const output: string[] = [];
  const next = action === "checkout" ? "switch branches" : action;
  if (blocked.dirty.length > 0) {
    output.push(
      `error: Your local changes to the following files would be overwritten by ${action}:`,
      ...blocked.dirty.map((path) => `\t${path}`),
      `Please commit your changes or stash them before you ${next}.`,
    );
  }
  if (blocked.untracked.length > 0) {
    output.push(
      `error: The following untracked working tree files would be overwritten by ${action}:`,
      ...blocked.untracked.map((path) => `\t${path}`),
      `Please move or remove them before you ${next}.`,
    );
  }
  return fail(state, ...output, "Aborting");
}

/**
 * Reset the index and tracked files to `target`, keeping untracked files.
 * With `keepUnstaged`, edits to files the operation never touched survive (abort).
 */
function resetTree(
  state: GitState,
  target: Files,
  keepUnstaged: boolean,
): GitState {
  const changes: Record<string, string | undefined> = {};
  for (const path of unionKeys(
    headFilesOf(state),
    state.stagingArea,
    state.conflicts,
    target,
  )) {
    const untouched =
      own(state.stagingArea, path) === own(target, path) &&
      !own(state.conflicts, path);
    if (!(keepUnstaged && untouched)) changes[path] = own(target, path);
  }
  return {
    ...state,
    stagingArea: { ...target },
    workingDirectory: writeFiles(state.workingDirectory, changes),
    mergeHead: null,
    conflicts: {},
    sequencer: null,
  };
}

// ---------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------

export const conflictText = ({ ours, theirs, label }: GitConflict) =>
  `<<<<<<< HEAD\n${ours ?? ""}\n=======\n${theirs ?? ""}\n>>>>>>> ${label}`;

// shortcut: files merge as a whole, so edits to separate parts of one file still
// conflict; add a line-level merge when lessons need to teach that.
function mergeTrees(base: Files, ours: Files, theirs: Files, label: string) {
  const files: Files = {};
  const conflicts: Record<string, GitConflict> = {};

  for (const path of unionKeys(base, ours, theirs)) {
    const b = own(base, path);
    const o = own(ours, path);
    const t = own(theirs, path);
    if (o === t || b === t) {
      if (o !== undefined) files[path] = o;
    } else if (b === o) {
      if (t !== undefined) files[path] = t;
    } else {
      conflicts[path] = { ours: o ?? null, theirs: t ?? null, label };
    }
  }
  return { files, conflicts };
}

/** Write a merge result to the index and working directory. */
function applyMerge(
  state: GitState,
  { files, conflicts }: ReturnType<typeof mergeTrees>,
) {
  const target = { ...files };
  for (const [path, conflict] of Object.entries(conflicts)) {
    // When one side deleted the file, Git leaves the surviving version in place.
    target[path] = conflict.ours ?? conflict.theirs ?? "";
    if (conflict.ours !== null && conflict.theirs !== null) {
      target[path] = conflictText(conflict);
    }
  }
  const switched = switchTree(state, target);
  if ("blocked" in switched) return switched;
  return {
    state: {
      ...switched.state,
      stagingArea: without(switched.state.stagingArea, Object.keys(conflicts)),
      conflicts,
    },
  };
}

const describeConflicts = (conflicts: Record<string, GitConflict>) =>
  Object.entries(conflicts).map(([path, { ours, theirs, label }]) =>
    ours === null ?
      `CONFLICT (modify/delete): ${path} deleted in HEAD and modified in ${label}.`
    : theirs === null ?
      `CONFLICT (modify/delete): ${path} deleted in ${label} and modified in HEAD.`
    : `CONFLICT (content): Merge conflict in ${path}`,
  );

// ---------------------------------------------------------------------------
// Cherry-pick, revert and rebase
// ---------------------------------------------------------------------------

const withSuffix = (message: string, suffix: string) =>
  message.endsWith(suffix) ? message : `${message} ${suffix}`;

const replayMessage = (type: GitSequencer["type"], message: string) =>
  type === "revert" ? `Revert "${message}"`
  : type === "rebase" ? withSuffix(message, "(rebased)")
  : withSuffix(message, "(cherry-picked)");

/** Commit the index as the replayed version of `sequencer.current`. */
function commitReplay(
  state: GitState,
  sequencer: GitSequencer,
  output: string[],
): GitState {
  const head = getHeadCommitId(state);
  const source = state.commits[sequencer.current]!;
  const message = replayMessage(sequencer.type, source.message);
  const changed = stagedPaths(state).length;
  const next = addCommit(state, {
    message,
    files: { ...state.stagingArea },
    parentIds: [head],
  });
  if (sequencer.type === "rebase") {
    output.push(`Applying: ${source.message}`);
    return next;
  }
  output.push(
    `[${state.currentBranch ?? "detached HEAD"} ${getHeadCommitId(next)}] ${message}`,
    ` ${changed} file(s) changed`,
  );
  return withLog(next, `${sequencer.type}: ${source.id}`, head);
}

/** Apply the commits left in the sequencer, pausing at the first conflict. */
function runSequencer(
  original: GitState,
  start: GitState,
  sequencer: GitSequencer,
  output: string[],
): CommandResult {
  const { type } = sequencer;
  let state = start;

  for (let i = 0; i < sequencer.todo.length; i++) {
    const commit = state.commits[sequencer.todo[i]!]!;
    const before = filesOf(state, commit.parentIds[0]);
    const label =
      type === "revert" ?
        `parent of ${short(commit.id)} (${commit.message})`
      : `${short(commit.id)} (${commit.message})`;
    const merged =
      type === "revert" ?
        mergeTrees(commit.files, headFilesOf(state), before, label)
      : mergeTrees(before, headFilesOf(state), commit.files, label);

    const applied = applyMerge(state, merged);
    if ("blocked" in applied) {
      return blockedBy(original, applied.blocked, type);
    }
    state = applied.state;
    const step = {
      ...sequencer,
      current: commit.id,
      todo: sequencer.todo.slice(i + 1),
    };

    if (Object.keys(merged.conflicts).length > 0) {
      return fail(
        { ...state, sequencer: step },
        ...output,
        ...describeConflicts(merged.conflicts),
        `error: could not apply ${short(commit.id)}... ${commit.message}`,
        `hint: Fix the conflicts, stage them with "git add <file>", then run "git ${type} --continue".`,
        `hint: To undo everything instead, run "git ${type} --abort".`,
      );
    }
    if (stagedPaths(state).length === 0) {
      if (type !== "rebase") {
        return fail(
          state,
          ...output,
          `nothing to commit: ${short(commit.id)} makes no difference on top of the current HEAD.`,
        );
      }
      output.push(
        `dropping ${short(commit.id)} ${commit.message} -- patch contents already upstream`,
      );
      continue;
    }
    state = commitReplay(state, step, output);
  }
  return finishSequencer(state, sequencer, output);
}

function finishSequencer(
  state: GitState,
  { type, originalBranch, originalHead, onto }: GitSequencer,
  output: string[],
): CommandResult {
  if (type !== "rebase") return ok({ ...state, sequencer: null }, ...output);

  const tip = getHeadCommitId(state);
  const attached =
    originalBranch ?
      moveHead(
        { ...state, currentBranch: originalBranch, HEAD: originalBranch },
        tip,
      )
    : state;
  return ok(
    withLog(
      { ...attached, sequencer: null },
      `rebase onto ${onto}: finished`,
      originalHead,
    ),
    ...output,
    `Successfully rebased and updated ${originalBranch ?? "HEAD"}.`,
  );
}

/** `--continue`, `--skip` and `--abort` for a paused operation. */
function controlSequencer(
  state: GitState,
  type: GitSequencer["type"],
  action: "continue" | "skip" | "abort",
): CommandResult {
  const { sequencer } = state;
  if (sequencer?.type !== type) {
    return fail(state, `fatal: no ${type} in progress`);
  }

  if (action === "abort") {
    const reset = resetTree(
      state,
      filesOf(state, sequencer.originalHead),
      true,
    );
    const { originalBranch, originalHead } = sequencer;
    return ok(
      type === "rebase" ?
        {
          ...reset,
          currentBranch: originalBranch,
          HEAD: originalBranch ?? originalHead,
        }
      : moveHead(reset, originalHead),
      `${type} aborted. You are back where you started.`,
    );
  }

  const output: string[] = [];
  let next = state;
  if (action === "skip") {
    next = resetTree(state, headFilesOf(state), true);
  } else {
    if (Object.keys(state.conflicts).length > 0) {
      return fail(state, ...unresolvedMessage(state));
    }
    if (stagedPaths(state).length > 0) {
      next = commitReplay(state, sequencer, output);
    }
  }
  return runSequencer(state, { ...next, sequencer: null }, sequencer, output);
}

const unresolvedMessage = (state: GitState) => [
  "error: you still have unresolved conflicts:",
  ...Object.keys(state.conflicts).map((path) => `\t${path}`),
  'hint: Fix them, then use "git add <file>" to mark them as resolved.',
];

/** Message explaining which paused operation blocks the current command. */
function inProgress(state: GitState): string[] | null {
  const type = state.mergeHead ? "merge" : state.sequencer?.type;
  if (type) {
    return [
      `fatal: a ${type} is still in progress.`,
      type === "merge" ?
        'hint: Finish it with "git commit", or undo it with "git merge --abort".'
      : `hint: Finish it with "git ${type} --continue", or undo it with "git ${type} --abort".`,
    ];
  }
  return Object.keys(state.conflicts).length > 0 ?
      unresolvedMessage(state)
    : null;
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

interface Options {
  has: (...names: string[]) => boolean;
  values: (...names: string[]) => string[];
  args: string[];
  /** Arguments after `--`, or null when there was no `--`. */
  paths: string[] | null;
  error?: string;
}

/** Parse arguments, rejecting any option the command does not list. */
function parseOptions(
  args: string[],
  flags: string[],
  valueFlags: string[] = [],
): Options {
  const found = new Map<string, string[]>();
  const rest: string[] = [];
  let paths: string[] | null = null;
  let error: string | undefined;
  const add = (name: string, value?: string) =>
    found.set(name, [
      ...(found.get(name) ?? []),
      ...(value === undefined ? [] : [value]),
    ]);

  for (let i = 0; i < args.length && !error; i++) {
    const arg = args[i]!;
    const takeValue = (name: string) => {
      const value = args[++i];
      if (value === undefined) error = `error: option '${name}' needs a value`;
      else add(name, value);
    };

    if (arg === "--") {
      paths = args.slice(i + 1);
      break;
    } else if (!arg.startsWith("-") || arg === "-") {
      rest.push(arg);
    } else if (flags.includes(arg)) {
      add(arg);
    } else if (valueFlags.includes(arg)) {
      takeValue(arg);
    } else if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = equals === -1 ? arg : arg.slice(0, equals);
      if (equals !== -1 && valueFlags.includes(name)) {
        add(name, arg.slice(equals + 1));
      } else {
        error = `error: option '${name}' is not supported in this simulator`;
      }
    } else {
      // Combined short options such as -am, or a glued value such as -n3.
      for (let c = 1; c < arg.length && !error; c++) {
        const name = `-${arg[c]}`;
        if (flags.includes(name)) {
          add(name);
        } else if (valueFlags.includes(name)) {
          if (c + 1 < arg.length) add(name, arg.slice(c + 1));
          else takeValue(name);
          break;
        } else {
          error = `error: option '${name}' is not supported in this simulator`;
        }
      }
    }
  }

  return {
    has: (...names) => names.some((name) => found.has(name)),
    values: (...names) => names.flatMap((name) => found.get(name) ?? []),
    args: rest,
    paths,
    error,
  };
}

// ---------------------------------------------------------------------------
// Shell helpers
// ---------------------------------------------------------------------------

/** Returns why a file name can't be used, or null when it is fine. */
export function invalidPathReason(path: string): string | null {
  if (!path.trim()) return "a file name is required";
  if (path === "__proto__") return "this name is reserved";
  if (path.endsWith("/")) return "that is a folder, not a file name";
  if (path.startsWith("/") || path.startsWith("~"))
    return "files must stay inside the workspace";
  if (path.split("/").some((part) => part === ".." || part === "."))
    return "files must stay inside the workspace";
  if (path === ".git" || path.startsWith(".git/"))
    return "the .git folder is managed by Git";
  return null;
}

const cleanPath = (path: string) => path.replace(/^(\.\/)+/, "");

function writeFile(
  state: GitState,
  rawPath: string,
  content: (existing: string | undefined) => string,
): CommandResult {
  const path = cleanPath(rawPath);
  const reason = invalidPathReason(path);
  if (reason) return fail(state, `bash: ${rawPath}: ${reason}`);
  const existing = own(state.workingDirectory, path);
  return ok({
    ...state,
    workingDirectory: {
      ...state.workingDirectory,
      [path]: {
        path,
        state: existing?.state ?? "untracked",
        content: content(existing?.content),
      },
    },
  });
}

const HELP = [
  "Git commands in this simulator:",
  "  init, status, add, commit, branch, checkout, switch, merge,",
  "  rebase, cherry-pick, stash, reset, revert, reflog, log,",
  "  restore, diff, show, rm, mv",
  "Shell helpers:",
  "  echo, cat, ls, touch, rm, pwd, clear, help",
];

function runShell(
  state: GitState,
  name: string,
  args: string[],
): CommandResult | null {
  const files = Object.keys(state.workingDirectory);
  const names = args.filter((arg) => !arg.startsWith("-"));

  switch (name) {
    case "clear":
      return ok(state, "__CLEAR__");
    case "help":
      return ok(state, ...HELP);
    case "pwd":
      return ok(state, "/workspace");
    case "ls": {
      const shown = names.length ? expandPaths(names, files) : null;
      if (shown?.unmatched) {
        return fail(state, `ls: ${shown.unmatched}: No such file or directory`);
      }
      const list = [...(shown?.paths ?? files)].sort();
      return ok(state, list.length ? list.join("    ") : "(directory empty)");
    }
    case "cat": {
      if (names.length === 0) return fail(state, "usage: cat <filename>");
      const { paths, unmatched } = expandPaths(names, files);
      if (unmatched) {
        return fail(state, `cat: ${unmatched}: No such file or directory`);
      }
      return ok(
        state,
        ...paths.flatMap((path) =>
          state.workingDirectory[path]!.content.split("\n"),
        ),
      );
    }
    case "touch": {
      if (names.length === 0) return fail(state, "usage: touch <filename>");
      let next = state;
      for (const path of names) {
        const result = writeFile(next, path, (existing) => existing ?? "");
        if (result.error) return fail(state, ...result.output);
        next = result.nextState;
      }
      return ok(next, `Created ${names.join(", ")}`);
    }
    case "rm": {
      if (names.length === 0) return fail(state, "usage: rm <filename>");
      const { paths, unmatched } = expandPaths(names, files);
      if (unmatched) {
        return fail(state, `rm: ${unmatched}: No such file or directory`);
      }
      return ok(
        {
          ...state,
          workingDirectory: without(state.workingDirectory, paths),
        },
        `Removed ${paths.join(", ")}`,
      );
    }
    case "mkdir":
      return fail(
        state,
        "mkdir is not needed here. Folders appear when you create a file in them,",
        "for example: touch src/app.js",
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Git commands
// ---------------------------------------------------------------------------

function gitInit(state: GitState): CommandResult {
  if (state.initialized) {
    return ok(state, "Reinitialized existing Git repository");
  }
  return ok(
    withLog(
      {
        ...state,
        initialized: true,
        currentBranch: "main",
        HEAD: "main",
        branches: { main: { name: "main", commitId: "" } },
      },
      "init: initialized repo",
      null,
    ),
    "Initialized empty Git repository in /workspace/.git/",
  );
}

function gitStatus(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, ["-s", "--short"]);
  if (options.error) return fail(state, options.error);

  const head = headFilesOf(state);
  const staged = stagedPaths(state).map((path) => ({
    path,
    kind:
      own(state.stagingArea, path) === undefined ? "deleted"
      : own(head, path) === undefined ? "new file"
      : "modified",
  }));
  const unstaged = unstagedPaths(state).map((path) => ({
    path,
    kind: own(state.workingDirectory, path) ? "modified" : "deleted",
  }));
  const unmerged = Object.keys(state.conflicts);
  const untracked = Object.keys(state.workingDirectory).filter(
    (path) =>
      own(state.stagingArea, path) === undefined && !unmerged.includes(path),
  );

  if (options.has("-s", "--short")) {
    const code = { deleted: "D", "new file": "A", modified: "M" } as const;
    const find = (list: typeof staged, path: string) => {
      const kind = list.find((entry) => entry.path === path)?.kind;
      return kind ? code[kind as keyof typeof code] : " ";
    };
    const tracked = new Set([...staged, ...unstaged].map(({ path }) => path));
    return ok(
      state,
      ...unmerged.map((path) => `UU ${path}`),
      ...[...tracked].map(
        (path) => `${find(staged, path)}${find(unstaged, path)} ${path}`,
      ),
      ...untracked.map((path) => `?? ${path}`),
    );
  }

  const output = [
    state.currentBranch ?
      `On branch ${state.currentBranch}`
    : `HEAD detached at ${short(state.HEAD)}`,
  ];
  if (!getHeadCommitId(state)) output.push("", "No commits yet", "");

  const operation = state.mergeHead ? "merge" : state.sequencer?.type;
  if (operation) {
    const finish =
      operation === "merge" ? "git commit" : `git ${operation} --continue`;
    output.push(
      unmerged.length > 0 ?
        `You are in the middle of a ${operation} and have unmerged paths.`
      : `All conflicts fixed but you are still in the middle of a ${operation}.`,
      unmerged.length > 0 ?
        `  (fix conflicts, run "git add <file>", then "${finish}")`
      : `  (use "${finish}" to finish)`,
      `  (use "git ${operation} --abort" to undo the ${operation})`,
      "",
    );
  }

  const section = (title: string, hint: string, lines: string[]) => {
    if (lines.length > 0) {
      output.push(title, `  (${hint})`, ...lines.map((l) => `\t${l}`), "");
    }
  };
  const describe = ({ kind, path }: { kind: string; path: string }) =>
    `${`${kind}:`.padEnd(12)}${path}`;

  section(
    "Changes to be committed:",
    'use "git restore --staged <file>..." to unstage',
    staged.map(describe),
  );
  section(
    "Unmerged paths:",
    'use "git add <file>..." to mark resolution',
    unmerged.map((path) => `both modified:   ${path}`),
  );
  section(
    "Changes not staged for commit:",
    'use "git add <file>..." to update what will be committed',
    unstaged.map(describe),
  );
  section(
    "Untracked files:",
    'use "git add <file>..." to include in what will be committed',
    untracked,
  );

  if (staged.length === 0 && unmerged.length === 0 && !operation) {
    output.push(
      unstaged.length > 0 ?
        'no changes added to commit (use "git add" and/or "git commit -a")'
      : untracked.length > 0 ?
        'nothing added to commit but untracked files present (use "git add" to track)'
      : "nothing to commit, working tree clean",
    );
  }
  return ok(state, ...output);
}

/** Copy working files into the index, including deletions. */
function stagePaths(state: GitState, paths: string[]): CommandResult {
  const unresolved = paths.filter(
    (path) =>
      own(state.conflicts, path) &&
      own(state.workingDirectory, path)?.content.includes(CONFLICT_MARKER),
  );
  if (unresolved.length > 0) {
    return fail(
      state,
      ...unresolved.map(
        (path) => `error: '${path}' still contains conflict markers.`,
      ),
      "hint: Real Git would let you commit the markers by mistake, so we stop you here.",
      "hint: Edit the file or use the conflict resolver, then run git add again.",
    );
  }
  const stagingArea = { ...state.stagingArea };
  for (const path of paths) {
    const file = own(state.workingDirectory, path);
    if (file) stagingArea[path] = file.content;
    else delete stagingArea[path];
  }
  return ok({
    ...state,
    stagingArea,
    conflicts: without(state.conflicts, paths),
  });
}

function gitAdd(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, ["-A", "--all", "-u", "--update"]);
  if (options.error) return fail(state, options.error);

  const specs = [...options.args, ...(options.paths ?? [])];
  const onlyTracked = options.has("-u", "--update");
  const everything = onlyTracked || options.has("-A", "--all");
  if (specs.length === 0 && !everything) {
    return fail(
      state,
      "Nothing specified, nothing added.",
      "hint: Maybe you wanted to say 'git add .'?",
    );
  }

  const candidates = unionKeys(
    state.stagingArea,
    state.conflicts,
    onlyTracked ? {} : state.workingDirectory,
  );
  const { paths, unmatched } = expandPaths(
    specs.length > 0 ? specs : ["."],
    candidates,
  );
  if (unmatched) {
    return fail(
      state,
      `fatal: pathspec '${unmatched}' did not match any files`,
    );
  }
  const result = stagePaths(state, paths);
  if (result.error) return result;
  return ok(
    result.nextState,
    specs.length === 0 || specs.includes(".") ?
      "Staged all changes"
    : `Staged ${paths.join(", ")}`,
  );
}

function gitCommit(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(
    args,
    ["-a", "--all", "--amend", "--no-edit", "--allow-empty"],
    ["-m", "--message"],
  );
  if (options.error) return fail(state, options.error);
  if (options.args.length > 0 || options.paths) {
    return fail(
      state,
      `error: pathspec '${options.args[0] ?? options.paths?.[0] ?? ""}' did not match any file(s) known to git`,
      'hint: Put the whole message in quotes: git commit -m "your message"',
    );
  }

  const head = getHeadCommitId(state);
  const headCommit = own(state.commits, head);
  const amend = options.has("--amend");
  if (amend && !headCommit) {
    return fail(state, "fatal: You have nothing yet to amend.");
  }
  if (amend && (state.mergeHead || state.sequencer)) {
    return fail(
      state,
      "fatal: You are in the middle of another operation -- cannot amend.",
    );
  }
  if (Object.keys(state.conflicts).length > 0) {
    return fail(
      state,
      "error: Committing is not possible because you have unmerged files.",
      ...unresolvedMessage(state).slice(1),
    );
  }

  const mergedBranch = Object.values(state.branches).find(
    (branch) => branch.commitId === state.mergeHead,
  )?.name;
  const fallback =
    amend ? headCommit!.message
    : state.mergeHead ?
      mergeMessage(state, mergedBranch ?? short(state.mergeHead))
    : state.sequencer ?
      replayMessage(
        state.sequencer.type,
        state.commits[state.sequencer.current]!.message,
      )
    : "";
  const message =
    options.values("-m", "--message").join("\n\n").trim() || fallback;
  if (!message) {
    return fail(
      state,
      "error: this simulator requires a commit message",
      'usage: git commit -m "your message"',
    );
  }

  let next = state;
  if (options.has("-a", "--all")) {
    const staged = stagePaths(state, Object.keys(state.stagingArea));
    if (staged.error) return staged;
    next = staged.nextState;
  }

  const files = { ...next.stagingArea };
  const isEmpty = stagedPaths(next).length === 0;
  if (isEmpty && !amend && !next.mergeHead && !options.has("--allow-empty")) {
    return fail(state, ...gitStatus(next, []).output);
  }

  const parentIds =
    amend ?
      headCommit!.parentIds
    : [head, next.mergeHead].filter((id): id is string => !!id);
  const parentFiles = filesOf(next, parentIds[0]);
  const changed = unionKeys(files, parentFiles).filter(
    (path) => own(files, path) !== own(parentFiles, path),
  ).length;

  const committed = addCommit(next, { message, files, parentIds });
  const { sequencer } = next;
  // A rebase, or a pick with commits left, still needs --continue.
  const keepsGoing =
    sequencer && (sequencer.type === "rebase" || sequencer.todo.length > 0);

  return ok(
    withLog(
      {
        ...committed,
        mergeHead: null,
        sequencer: keepsGoing ? sequencer : null,
      },
      `commit${amend ? " (amend)" : ""}: ${message}`,
      head,
    ),
    `[${state.currentBranch ?? "detached HEAD"}${parentIds.length === 0 ? " (root-commit)" : ""} ${getHeadCommitId(committed)}] ${message}`,
    ` ${changed} file(s) changed`,
  );
}

function invalidBranchName(name: string): boolean {
  return (
    !/^[^\s~^:?*[\\]+$/.test(name) ||
    /^[-./]|\.\.|\/\/|\/\.|@\{|[./]$|\.lock$/.test(name) ||
    ["HEAD", "@", "__proto__"].includes(name)
  );
}

/** Create a branch; returns the updated state or an error result. */
function createBranch(
  state: GitState,
  name: string,
  start: string | undefined,
  force = false,
): CommandResult {
  if (invalidBranchName(name)) {
    return fail(state, `fatal: '${name}' is not a valid branch name`);
  }
  if (own(state.branches, name) && !force) {
    return fail(state, `fatal: a branch named '${name}' already exists`);
  }
  const commitId = resolveRevision(state, start ?? "HEAD");
  if (!commitId) {
    return start ?
        unknownRevision(state, start)
      : fail(
          state,
          `fatal: not a valid object name: '${state.HEAD}'`,
          "hint: Make a first commit before creating branches.",
        );
  }
  return ok(
    {
      ...state,
      branches: { ...state.branches, [name]: { name, commitId } },
    },
    `Created branch ${name} pointing to ${short(commitId)}`,
  );
}

function gitBranch(state: GitState, args: string[]): CommandResult {
  const deleteFlags = ["-d", "-D", "--delete"];
  const renameFlags = ["-m", "-M", "--move"];
  const listFlags = ["-a", "--all", "-v", "-vv", "--list", "-l"];
  const options = parseOptions(args, [
    ...deleteFlags,
    ...renameFlags,
    ...listFlags,
    "--show-current",
  ]);
  if (options.error) return fail(state, options.error);
  const names = options.args;

  if (options.has("--show-current")) {
    return ok(state, ...(state.currentBranch ? [state.currentBranch] : []));
  }

  if (options.has(...deleteFlags)) {
    if (names.length === 0) return fail(state, "fatal: branch name required");
    const reachable = ancestorsOf(state.commits, getHeadCommitId(state));
    for (const name of names) {
      const branch = own(state.branches, name);
      if (!branch) return fail(state, `error: branch '${name}' not found`);
      if (
        name === state.currentBranch ||
        name === state.sequencer?.originalBranch
      ) {
        return fail(
          state,
          `error: cannot delete branch '${name}' because you are on it`,
          "hint: Switch to another branch first.",
        );
      }
      if (!options.has("-D") && !reachable.has(branch.commitId)) {
        return fail(
          state,
          `error: the branch '${name}' is not fully merged`,
          `hint: If you are sure you want to delete it, run 'git branch -D ${name}'`,
        );
      }
    }
    return ok(
      { ...state, branches: without(state.branches, names) },
      ...names.map(
        (name) =>
          `Deleted branch ${name} (was ${short(state.branches[name]!.commitId)}).`,
      ),
    );
  }

  if (options.has(...renameFlags)) {
    const to = names.at(-1);
    const from = names.length > 1 ? names[0]! : state.currentBranch;
    if (!to || !from) return fail(state, "fatal: branch name required");
    const branch = own(state.branches, from);
    if (!branch) return fail(state, `error: branch '${from}' not found`);
    if (invalidBranchName(to)) {
      return fail(state, `fatal: '${to}' is not a valid branch name`);
    }
    if (to !== from && own(state.branches, to) && !options.has("-M")) {
      return fail(state, `fatal: a branch named '${to}' already exists`);
    }
    const isCurrent = from === state.currentBranch;
    return ok(
      {
        ...state,
        branches: {
          ...without(state.branches, [from]),
          [to]: { name: to, commitId: branch.commitId },
        },
        currentBranch: isCurrent ? to : state.currentBranch,
        HEAD: isCurrent ? to : state.HEAD,
      },
      `Renamed branch ${from} to ${to}`,
    );
  }

  if (names.length > 0 && !options.has(...listFlags)) {
    return createBranch(state, names[0]!, names[1]);
  }

  const verbose = options.has("-v", "-vv");
  const describe = (commitId: string) =>
    verbose && commitId ?
      ` ${short(commitId)} ${state.commits[commitId]?.message ?? ""}`
    : "";
  return ok(
    state,
    ...(state.currentBranch ?
      []
    : [
        `* \u001b[32m(HEAD detached at ${short(state.HEAD)})\u001b[m${describe(state.HEAD)}`,
      ]),
    ...Object.values(state.branches)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, commitId }) =>
        name === state.currentBranch ?
          `* \u001b[32m${name}\u001b[m${describe(commitId)}`
        : `  ${name}${describe(commitId)}`,
      ),
  );
}

/** Restore files from the index, or from a commit when `source` is given. */
function restoreFiles(
  state: GitState,
  specs: string[],
  source: string | null,
  target: { index: boolean; worktree: boolean },
): CommandResult {
  const from = source === null ? state.stagingArea : filesOf(state, source);
  const { paths, unmatched } = expandPaths(
    specs,
    unionKeys(from, state.stagingArea, state.conflicts),
  );
  if (unmatched) {
    return fail(
      state,
      `error: pathspec '${unmatched}' did not match any file(s) known to git`,
    );
  }
  const conflicted = paths.filter((path) => own(state.conflicts, path));
  if (source === null && conflicted.length > 0) {
    return fail(
      state,
      ...conflicted.map((path) => `error: path '${path}' is unmerged`),
    );
  }

  const changes = Object.fromEntries(
    paths.map((path) => [path, own(from, path)]),
  );
  const stagingArea = { ...state.stagingArea };
  if (target.index) {
    for (const [path, content] of Object.entries(changes)) {
      if (content === undefined) delete stagingArea[path];
      else stagingArea[path] = content;
    }
  }
  return ok(
    {
      ...state,
      stagingArea,
      conflicts:
        target.index ? without(state.conflicts, paths) : state.conflicts,
      workingDirectory:
        target.worktree ?
          writeFiles(state.workingDirectory, changes)
        : state.workingDirectory,
    },
    target.worktree ?
      `Restored ${paths.join(", ")}`
    : `Unstaged ${paths.join(", ")}`,
  );
}

function gitCheckout(
  state: GitState,
  args: string[],
  command: "checkout" | "switch",
): CommandResult {
  // Accept -b and -c on both commands, since lessons teach them side by side.
  const createFlags = ["-b", "-c", "--create", "-B", "-C"];
  const options = parseOptions(
    args,
    ["-f", "--force", "--detach", "-d"],
    createFlags,
  );
  if (options.error) return fail(state, options.error);

  if (command === "checkout") {
    const known = unionKeys(state.stagingArea, headFilesOf(state));
    const [first] = options.args;
    const firstIsRevision = !!first && !!resolveRevision(state, first);
    const isFileCheckout =
      options.paths !== null ||
      (firstIsRevision && options.args.length > 1) ||
      (!!first && !firstIsRevision && matchPaths(first, known).length > 0);
    if (isFileCheckout && !options.has(...createFlags)) {
      const specs = [
        ...(firstIsRevision ? options.args.slice(1) : options.args),
        ...(options.paths ?? []),
      ];
      if (specs.length > 0) {
        return restoreFiles(
          state,
          specs,
          firstIsRevision ? resolveRevision(state, first) : null,
          { index: firstIsRevision, worktree: true },
        );
      }
    }
  }

  const paused = inProgress(state);
  if (paused) return fail(state, ...paused);

  const [newBranch] = options.values(...createFlags);
  let next = state;
  let target = options.args[0];

  if (newBranch !== undefined) {
    if (!getHeadCommitId(state) && !target) {
      // No commits yet: HEAD simply points at a different unborn branch.
      if (invalidBranchName(newBranch)) {
        return fail(state, `fatal: '${newBranch}' is not a valid branch name`);
      }
      return ok(
        {
          ...state,
          branches: {
            ...without(state.branches, [state.HEAD]),
            [newBranch]: { name: newBranch, commitId: "" },
          },
          currentBranch: newBranch,
          HEAD: newBranch,
        },
        `Switched to a new branch '${newBranch}'`,
      );
    }
    const force = options.has("-B", "-C");
    const created = createBranch(state, newBranch, target, force);
    if (created.error) return created;
    // Switch trees relative to where HEAD was, even if -B moved the current branch.
    next = { ...created.nextState, currentBranch: null };
    next.HEAD = getHeadCommitId(state);
    target = newBranch;
  }

  if (target === "-") {
    target = state.reflog
      .find((entry) => entry.action.startsWith("checkout: moving from "))
      ?.action.match(/from (\S+) to /)?.[1];
    if (!target) return fail(state, "fatal: no previous branch to switch to");
  }
  if (!target && options.has("--detach", "-d")) target = "HEAD";
  if (!target) return fail(state, `fatal: missing branch or commit argument`);

  const branch = own(next.branches, target);
  const isBranch = !!branch && !options.has("--detach", "-d");
  const commitId = branch ? branch.commitId : resolveRevision(next, target);
  if (!commitId && !(isBranch && target === state.currentBranch)) {
    return command === "switch" ?
        fail(state, `fatal: invalid reference: ${target}`)
      : fail(
          state,
          `error: pathspec '${target}' did not match any branch, commit or file`,
        );
  }
  if (command === "switch" && !isBranch && !options.has("--detach", "-d")) {
    return fail(
      state,
      `fatal: a branch is expected, got commit '${target}'`,
      "hint: If you want to detach HEAD at the commit, try again with the --detach option.",
    );
  }
  if (isBranch && target === state.currentBranch && newBranch === undefined) {
    return ok(state, `Already on '${target}'`);
  }

  const files = filesOf(next, commitId ?? "");
  if (options.has("-f", "--force")) {
    next = resetTree(next, files, false);
  } else {
    const switched = switchTree(next, files);
    if ("blocked" in switched) {
      return blockedBy(state, switched.blocked, "checkout");
    }
    next = switched.state;
  }

  const from = state.currentBranch ?? state.HEAD;
  next = withLog(
    {
      ...next,
      currentBranch: isBranch ? target : null,
      HEAD: isBranch ? target : commitId!,
    },
    `checkout: moving from ${from} to ${target}`,
    getHeadCommitId(state),
  );

  if (newBranch !== undefined) {
    return ok(next, `Switched to a new branch '${newBranch}'`);
  }
  if (isBranch) return ok(next, `Switched to branch '${target}'`);
  return ok(
    next,
    `Note: switching to '${target}'.`,
    "",
    "You are in 'detached HEAD' state. You can look around and make experimental",
    "commits. To keep them, create a branch with: git switch -c <new-branch-name>",
    "",
    `HEAD is now at ${short(commitId!)} ${next.commits[commitId!]?.message ?? ""}`,
  );
}

function mergeMessage(state: GitState, target: string) {
  const kind = own(state.branches, target) ? "branch" : "commit";
  const into =
    state.currentBranch === "main" ?
      ""
    : ` into ${state.currentBranch ?? "HEAD"}`;
  return `Merge ${kind} '${target}'${into}`;
}

function gitMerge(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(
    args,
    ["--abort", "--continue", "--no-ff", "--ff", "--ff-only", "--no-edit"],
    ["-m"],
  );
  if (options.error) return fail(state, options.error);

  if (options.has("--abort")) {
    if (!state.mergeHead) {
      return fail(
        state,
        "fatal: There is no merge to abort (MERGE_HEAD missing).",
      );
    }
    return ok(resetTree(state, headFilesOf(state), true), "Merge aborted.");
  }
  if (options.has("--continue")) {
    return state.mergeHead ?
        gitCommit(state, [])
      : fail(
          state,
          "fatal: There is no merge in progress (MERGE_HEAD missing).",
        );
  }

  const paused = inProgress(state);
  if (paused) return fail(state, ...paused);

  const [target] = options.args;
  if (!target) return fail(state, "fatal: merge requires a branch name");
  if (options.args.length > 1) {
    return fail(
      state,
      "error: merging several branches at once is not simulated",
    );
  }
  const theirs = resolveRevision(state, target);
  if (!theirs) {
    return fail(state, `merge: ${target} - not something we can merge`);
  }
  const head = getHeadCommitId(state);
  if (!head) {
    return fail(
      state,
      "fatal: make a first commit on this branch before merging",
    );
  }

  const base = findMergeBase(state.commits, head, theirs);
  if (base === theirs) return ok(state, "Already up to date.");

  if (base === head && !options.has("--no-ff")) {
    const switched = switchTree(state, filesOf(state, theirs));
    if ("blocked" in switched) {
      return blockedBy(state, switched.blocked, "merge");
    }
    return ok(
      withLog(
        moveHead(switched.state, theirs),
        `merge ${target}: Fast-forward`,
        head,
      ),
      `Updating ${short(head)}..${short(theirs)}`,
      "Fast-forward",
    );
  }
  if (options.has("--ff-only")) {
    return fail(state, "fatal: Not possible to fast-forward, aborting.");
  }
  const staged = stagedPaths(state);
  if (staged.length > 0) {
    return blockedBy(state, { dirty: staged, untracked: [] }, "merge");
  }

  const merged = mergeTrees(
    filesOf(state, base ?? ""),
    filesOf(state, head),
    filesOf(state, theirs),
    target,
  );
  const applied = applyMerge(state, merged);
  if ("blocked" in applied) return blockedBy(state, applied.blocked, "merge");

  if (Object.keys(merged.conflicts).length > 0) {
    return fail(
      { ...applied.state, mergeHead: theirs },
      ...describeConflicts(merged.conflicts),
      "Automatic merge failed; fix conflicts and then commit the result.",
    );
  }

  const message =
    options.values("-m").join("\n\n") || mergeMessage(state, target);
  const committed = addCommit(applied.state, {
    message,
    files: merged.files,
    parentIds: [head, theirs],
  });
  return ok(
    withLog(committed, `merge ${target}: Merge commit created`, head),
    "Merge made by the 'ort' strategy.",
    `[${state.currentBranch ?? "detached HEAD"} ${getHeadCommitId(committed)}] ${message}`,
  );
}

const SEQUENCER_FLAGS = ["--continue", "--skip", "--abort"];

const requestedControl = (options: Options) =>
  options.has("--abort") ? "abort"
  : options.has("--skip") ? "skip"
  : options.has("--continue") ? "continue"
  : null;

function gitRebase(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, SEQUENCER_FLAGS);
  if (options.error) return fail(state, options.error);
  const control = requestedControl(options);
  if (control) return controlSequencer(state, "rebase", control);

  const paused = inProgress(state);
  if (paused) return fail(state, ...paused);

  const [onto] = options.args;
  if (!onto) return fail(state, "fatal: rebase requires a branch name");
  const target = resolveRevision(state, onto);
  if (!target) return fail(state, `fatal: invalid upstream '${onto}'`);
  const head = getHeadCommitId(state);
  if (!head) return fail(state, "fatal: this branch has no commits to rebase");

  if (stagedPaths(state).length > 0 || unstagedPaths(state).length > 0) {
    return fail(
      state,
      "error: cannot rebase: You have uncommitted changes.",
      "error: Please commit or stash them.",
    );
  }

  const upstream = ancestorsOf(state.commits, target);
  const name = state.currentBranch ?? "HEAD";
  if (findMergeBase(state.commits, head, target) === target) {
    return ok(state, `Current branch ${name} is up to date.`);
  }
  const mine = ancestorsOf(state.commits, head);
  // Commits are stored oldest first, so this is already replay order.
  const todo = Object.values(state.commits)
    .filter(
      ({ id, parentIds }) =>
        mine.has(id) && !upstream.has(id) && parentIds.length < 2,
    )
    .map(({ id }) => id);

  const switched = switchTree(state, filesOf(state, target));
  if ("blocked" in switched)
    return blockedBy(state, switched.blocked, "rebase");
  return runSequencer(
    state,
    { ...switched.state, currentBranch: null, HEAD: target },
    {
      type: "rebase",
      current: "",
      todo,
      originalHead: head,
      originalBranch: state.currentBranch,
      onto,
    },
    [],
  );
}

function gitReplay(
  state: GitState,
  args: string[],
  type: "cherry-pick" | "revert",
): CommandResult {
  const options = parseOptions(args, [...SEQUENCER_FLAGS, "--no-edit"]);
  if (options.error) return fail(state, options.error);
  const control = requestedControl(options);
  if (control) return controlSequencer(state, type, control);

  const paused = inProgress(state);
  if (paused) return fail(state, ...paused);
  if (options.args.length === 0) {
    return fail(state, `fatal: ${type} requires a commit hash`);
  }
  const head = getHeadCommitId(state);
  if (!head) return fail(state, `fatal: cannot ${type} on an empty branch`);

  const todo: string[] = [];
  for (const rev of options.args) {
    const id = resolveRevision(state, rev);
    if (!id) return fail(state, `fatal: bad revision '${rev}'`);
    if (state.commits[id]!.parentIds.length > 1) {
      return fail(
        state,
        `error: commit ${short(id)} is a merge but no -m option was given.`,
        `fatal: ${type} failed`,
        `hint: This simulator can only ${type} ordinary, single-parent commits.`,
      );
    }
    todo.push(id);
  }

  const staged = stagedPaths(state);
  if (staged.length > 0) {
    return blockedBy(state, { dirty: staged, untracked: [] }, type);
  }
  return runSequencer(
    state,
    state,
    {
      type,
      current: "",
      todo,
      originalHead: head,
      originalBranch: state.currentBranch,
      onto: "",
    },
    [],
  );
}

function gitReset(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, ["--soft", "--mixed", "--hard", "-q"]);
  if (options.error) return fail(state, options.error);
  const mode =
    options.has("--soft") ? "soft"
    : options.has("--hard") ? "hard"
    : "mixed";

  const [first] = options.args;
  const firstIsRevision =
    !!first && (first === "HEAD" || !!resolveRevision(state, first));
  const specs = [
    ...(firstIsRevision ? options.args.slice(1) : options.args),
    ...(options.paths ?? []),
  ];
  const head = getHeadCommitId(state);
  const expression = firstIsRevision ? first : "HEAD";
  const target = resolveRevision(state, expression);

  if (specs.length > 0) {
    const known = unionKeys(
      state.stagingArea,
      filesOf(state, target ?? ""),
      state.conflicts,
    );
    const { unmatched } = expandPaths(specs, known);
    if (unmatched) return unknownRevision(state, unmatched);
    if (mode !== "mixed") {
      return fail(state, `fatal: Cannot do ${mode} reset with paths.`);
    }
    return restoreFiles(state, specs, target ?? "", {
      index: true,
      worktree: false,
    });
  }

  if (mode === "soft" && inProgress(state)) {
    return fail(
      state,
      "fatal: Cannot do a soft reset in the middle of a merge.",
    );
  }

  const files = filesOf(state, target ?? "");
  // Like Git, a reset cancels a merge, pick or revert but leaves a rebase paused.
  const sequencer = state.sequencer?.type === "rebase" ? state.sequencer : null;
  let next: GitState;
  if (mode === "hard") {
    next = { ...resetTree(state, files, false), sequencer };
  } else if (mode === "mixed") {
    next = {
      ...state,
      stagingArea: { ...files },
      mergeHead: null,
      conflicts: {},
      sequencer,
    };
  } else {
    next = state;
  }
  if (!target) return ok(next, "Unstaged all changes");

  next = withLog(
    moveHead(next, target),
    `reset: moving to ${expression} (${mode})`,
    head,
  );
  const unstaged = mode === "mixed" ? unstagedPaths(next) : [];
  return ok(
    next,
    `HEAD is now at ${short(target)} ${state.commits[target]!.message}`,
    ...(unstaged.length > 0 ?
      [
        "Unstaged changes after reset:",
        ...unstaged.map(
          (path) => `${own(next.workingDirectory, path) ? "M" : "D"}\t${path}`,
        ),
      ]
    : []),
  );
}

function gitRestore(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(
    args,
    ["--staged", "-S", "--worktree", "-W"],
    ["--source", "-s"],
  );
  if (options.error) return fail(state, options.error);
  const specs = [...options.args, ...(options.paths ?? [])];
  if (specs.length === 0) {
    return fail(state, "fatal: you must specify path(s) to restore");
  }

  const index = options.has("--staged", "-S");
  const [sourceName] = options.values("--source", "-s");
  let source: string | null = null;
  if (sourceName !== undefined) {
    source = resolveRevision(state, sourceName);
    if (!source) return fail(state, `fatal: could not resolve '${sourceName}'`);
  } else if (index) {
    source = getHeadCommitId(state);
  }
  return restoreFiles(state, specs, source, {
    index,
    worktree: !index || options.has("--worktree", "-W"),
  });
}

function gitStash(state: GitState, args: string[]): CommandResult {
  const [first = "push", ...rest] = args;
  const subcommand = first.startsWith("-") ? "push" : first;
  const options = parseOptions(
    first.startsWith("-") ? args : rest,
    subcommand === "push" || subcommand === "save" ?
      ["-u", "--include-untracked"]
    : [],
    subcommand === "push" ? ["-m", "--message"] : [],
  );
  if (options.error) return fail(state, options.error);

  if (subcommand === "list") {
    return ok(
      state,
      ...state.stash.map(
        (entry, index) => `stash@{${index}}: ${entry.message}`,
      ),
    );
  }
  if (subcommand === "clear") {
    return ok({ ...state, stash: [] }, "Dropped all stash entries");
  }

  if (["pop", "apply", "drop", "show"].includes(subcommand)) {
    if (state.stash.length === 0) {
      return fail(state, "No stash entries found.");
    }
    const ref = options.args[0] ?? "0";
    const index = Number(ref.match(/^(?:stash@\{)?(\d+)\}?$/)?.[1] ?? NaN);
    const entry = state.stash[index];
    if (!entry) return fail(state, `error: ${ref} is not a valid reference`);

    if (subcommand === "show") {
      const before = filesOf(state, entry.baseCommitId);
      return ok(
        state,
        ...[...Object.keys(entry.workingDirectory), ...entry.deletedPaths]
          .filter((path) => entry.workingDirectory[path]?.state !== "untracked")
          .flatMap((path) =>
            diffFile(
              path,
              own(before, path),
              own(entry.workingDirectory, path)?.content,
            ),
          ),
      );
    }
    const dropped = {
      ...state,
      stash: state.stash.filter((other) => other !== entry),
    };
    const message = `Dropped stash@{${index}} (${entry.message})`;
    if (subcommand === "drop") return ok(dropped, message);
    return applyStash(state, entry, subcommand === "pop" ? message : null);
  }

  if (subcommand !== "push" && subcommand !== "save") {
    return fail(
      state,
      `error: unknown stash command '${subcommand}'`,
      "Supported: git stash [push] / pop / apply / list / show / drop / clear",
    );
  }
  if (subcommand === "push" && options.args.length > 0) {
    return fail(state, "error: stashing only some files is not simulated");
  }

  const head = getHeadCommitId(state);
  if (!head)
    return fail(state, "error: You do not have the initial commit yet");
  if (Object.keys(state.conflicts).length > 0) {
    return fail(state, ...unresolvedMessage(state));
  }

  const headFiles = filesOf(state, head);
  const includeUntracked = options.has("-u", "--include-untracked");
  const dirty = refreshFileStates(state);
  const stashed = Object.fromEntries(
    Object.entries(dirty.workingDirectory).filter(([, file]) =>
      file.state === "untracked" ?
        includeUntracked
      : file.state !== "committed",
    ),
  );
  const deletedPaths = Object.keys(headFiles).filter(
    (path) =>
      own(state.workingDirectory, path) === undefined ||
      own(state.stagingArea, path) === undefined,
  );
  if (Object.keys(stashed).length === 0 && deletedPaths.length === 0) {
    return ok(state, "No local changes to save");
  }

  const branch = state.currentBranch ?? "(no branch)";
  const custom =
    subcommand === "save" ?
      options.args.join(" ")
    : options.values("-m", "--message").join(" ");
  const entry: StashEntry = {
    id: `stash-${generateHash()}`,
    baseCommitId: head,
    workingDirectory: stashed,
    deletedPaths,
    stagingArea: { ...state.stagingArea },
    message:
      custom ?
        `On ${branch}: ${custom}`
      : `WIP on ${branch}: ${short(head)} ${state.commits[head]!.message}`,
    timestamp: Date.now(),
  };

  const reset = resetTree(state, headFiles, false);
  const shelvedUntracked = Object.values(stashed)
    .filter((file) => file.state === "untracked")
    .map((file) => file.path);
  return ok(
    {
      ...reset,
      workingDirectory: without(reset.workingDirectory, shelvedUntracked),
      mergeHead: state.mergeHead,
      sequencer: state.sequencer,
      stash: [entry, ...state.stash],
    },
    `Saved working directory and index state ${entry.message}`,
  );
}

function applyStash(
  state: GitState,
  entry: StashEntry,
  dropMessage: string | null,
): CommandResult {
  if (Object.keys(state.conflicts).length > 0) {
    return fail(state, ...unresolvedMessage(state));
  }
  const base = filesOf(state, entry.baseCommitId);
  const files = Object.values(entry.workingDirectory);
  const untracked = files.filter((file) => file.state === "untracked");
  const theirs: Files = without(base, entry.deletedPaths);
  for (const file of files) {
    if (file.state !== "untracked") theirs[file.path] = file.content;
  }

  const existing = untracked.filter((file) =>
    own(state.workingDirectory, file.path),
  );
  if (existing.length > 0) {
    return fail(
      state,
      ...existing.map((file) => `${file.path} already exists, no checkout`),
      "error: could not restore untracked files from stash",
      "The stash entry is kept in case you need it again.",
    );
  }

  // Merge against the index, as Git does, by treating it as a temporary HEAD.
  const merged = mergeTrees(base, state.stagingArea, theirs, "Stashed changes");
  const scratch: GitState = {
    ...state,
    currentBranch: null,
    HEAD: "index",
    commits: {
      index: {
        id: "index",
        parentIds: [],
        message: "",
        author: AUTHOR,
        timestamp: 0,
        files: state.stagingArea,
      },
    },
  };
  const applied = applyMerge(scratch, merged);
  if ("blocked" in applied) return blockedBy(state, applied.blocked, "merge");

  const hasConflicts = Object.keys(merged.conflicts).length > 0;
  const added = Object.keys(merged.files).filter(
    (path) =>
      own(state.stagingArea, path) === undefined &&
      own(base, path) === undefined,
  );
  // Restored edits come back unstaged; only brand-new files return to the index.
  const stagingArea = {
    ...without(state.stagingArea, Object.keys(merged.conflicts)),
    ...Object.fromEntries(added.map((path) => [path, merged.files[path]!])),
  };
  const next: GitState = {
    ...state,
    stagingArea,
    conflicts: merged.conflicts,
    workingDirectory: writeFiles(
      applied.state.workingDirectory,
      Object.fromEntries(untracked.map((file) => [file.path, file.content])),
    ),
    stash:
      dropMessage && !hasConflicts ?
        state.stash.filter((other) => other !== entry)
      : state.stash,
  };
  if (hasConflicts) {
    return fail(
      next,
      ...describeConflicts(merged.conflicts),
      "The stash entry is kept in case you need it again.",
    );
  }
  return ok(
    next,
    "Restored stashed changes.",
    ...(dropMessage ? [dropMessage] : []),
  );
}

function gitReflog(state: GitState): CommandResult {
  return ok(
    state,
    ...state.reflog.map((entry, index) => {
      const lost =
        entry.action.includes("reset: ") && entry.previousHead ?
          ` (from ${short(entry.previousHead)})`
        : "";
      return `\u001b[33m${short(entry.nextHead)}\u001b[m HEAD@{${index}}: ${entry.action}${lost}`;
    }),
  );
}

function gitLog(state: GitState, args: string[]): CommandResult {
  // Accept the common "git log -3" shorthand.
  const options = parseOptions(
    args.map((arg) => arg.replace(/^-(\d+)$/, "-n$1")),
    ["--oneline", "--all", "--graph", "--decorate"],
    ["-n", "--max-count"],
  );
  if (options.error) return fail(state, options.error);
  if (options.paths) {
    return fail(state, "error: git log for a single file is not simulated");
  }

  const starts =
    options.has("--all") ?
      [
        getHeadCommitId(state),
        ...Object.values(state.branches).map((branch) => branch.commitId),
      ]
    : [];
  for (const rev of options.args.length > 0 ? options.args : ["HEAD"]) {
    const id = resolveRevision(state, rev);
    if (id) starts.push(id);
    else if (options.args.length > 0) return unknownRevision(state, rev);
  }
  if (!starts.some(Boolean)) {
    return fail(
      state,
      `fatal: your current branch '${state.HEAD}' does not have any commits yet`,
    );
  }

  const shown = new Set(
    starts.flatMap((id) => [...ancestorsOf(state.commits, id)]),
  );
  const limit = Number(options.values("-n", "--max-count").at(-1) ?? Infinity);
  if (Number.isNaN(limit)) return fail(state, "fatal: -n needs a number");

  const head = getHeadCommitId(state);
  const refsOf = (id: string) => {
    const refs = Object.values(state.branches)
      .filter(
        (branch) =>
          branch.commitId === id && branch.name !== state.currentBranch,
      )
      .map((branch) => branch.name);
    if (id === head) {
      refs.unshift(
        state.currentBranch ? `HEAD -> ${state.currentBranch}` : "HEAD",
      );
    }
    return refs.length > 0 ? ` (${refs.join(", ")})` : "";
  };

  const commits = Object.values(state.commits)
    .filter((commit) => shown.has(commit.id))
    .reverse()
    .slice(0, limit);
  const output =
    options.has("--oneline") ?
      commits.map(
        (commit) =>
          `\u001b[33m${short(commit.id)}${refsOf(commit.id)}\u001b[m ${commit.message.split("\n")[0]}`,
      )
    : commits.flatMap((commit) => [
        `\u001b[33mcommit ${commit.id}${refsOf(commit.id)}\u001b[m`,
        ...describeCommit(commit),
        "",
      ]);
  if (options.has("--graph")) {
    output.push("(The Commit Graph panel above draws the branches for you.)");
  }
  return ok(state, ...output);
}

const describeCommit = (commit: GitCommit) => [
  ...(commit.parentIds.length > 1 ?
    [`Merge: ${commit.parentIds.map(short).join(" ")}`]
  : []),
  `Author: ${commit.author}`,
  `Date:   ${new Date(commit.timestamp).toUTCString()}`,
  "",
  ...commit.message.split("\n").map((line) => `    ${line}`),
];

const diffTrees = (before: Files, after: Files, paths?: string[]) =>
  (paths ?? unionKeys(before, after).sort()).flatMap((path) =>
    diffFile(path, own(before, path), own(after, path)),
  );

function gitDiff(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, ["--staged", "--cached"]);
  if (options.error) return fail(state, options.error);

  const revisions: string[] = [];
  const specs = [...(options.paths ?? [])];
  for (const arg of options.args) {
    const ends = arg.split("..").map((rev) => rev || "HEAD");
    const ids = ends.map((rev) => resolveRevision(state, rev));
    if (ids.length <= 2 && ids.every((id): id is string => id !== null)) {
      revisions.push(...ids);
    } else {
      specs.push(arg);
    }
  }

  const isStaged = options.has("--staged", "--cached");
  // Untracked files never show up in git diff.
  const tracked = Object.fromEntries(
    Object.values(state.workingDirectory)
      .filter(
        (file) =>
          own(state.stagingArea, file.path) !== undefined ||
          own(state.conflicts, file.path),
      )
      .map((file) => [file.path, file.content]),
  );
  const conflictBase = Object.fromEntries(
    Object.entries(state.conflicts).map(([path, { ours }]) => [
      path,
      ours ?? "",
    ]),
  );
  const before =
    revisions[0] ? filesOf(state, revisions[0])
    : isStaged ? headFilesOf(state)
    : { ...state.stagingArea, ...conflictBase };
  const after =
    revisions[1] ? filesOf(state, revisions[1])
    : isStaged ? state.stagingArea
    : tracked;

  if (specs.length === 0) return ok(state, ...diffTrees(before, after));
  const { paths, unmatched } = expandPaths(
    specs,
    unionKeys(before, after, state.workingDirectory),
  );
  if (unmatched) return unknownRevision(state, unmatched);
  return ok(state, ...diffTrees(before, after, paths));
}

function gitShow(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, []);
  if (options.error) return fail(state, options.error);
  const rev = options.args[0] ?? "HEAD";
  const id = resolveRevision(state, rev);
  if (!id) return unknownRevision(state, rev);
  const commit = state.commits[id]!;
  return ok(
    state,
    `\u001b[33mcommit ${commit.id}\u001b[m`,
    ...describeCommit(commit),
    "",
    ...(commit.parentIds.length > 1 ?
      []
    : diffTrees(filesOf(state, commit.parentIds[0]), commit.files)),
  );
}

function gitRm(state: GitState, args: string[]): CommandResult {
  const options = parseOptions(args, ["--cached", "-r", "-f", "--force"]);
  if (options.error) return fail(state, options.error);
  const specs = [...options.args, ...(options.paths ?? [])];
  if (specs.length === 0) {
    return fail(
      state,
      "fatal: No pathspec was given. Which files should I remove?",
    );
  }
  const { paths, unmatched } = expandPaths(
    specs,
    unionKeys(state.stagingArea, state.conflicts),
  );
  if (unmatched) {
    return fail(
      state,
      `fatal: pathspec '${unmatched}' did not match any files`,
    );
  }
  const keepFile = options.has("--cached");
  const dirty = [...stagedPaths(state), ...unstagedPaths(state)];
  const unsafe = paths.filter(
    (path) => dirty.includes(path) && own(state.workingDirectory, path),
  );
  if (unsafe.length > 0 && !keepFile && !options.has("-f", "--force")) {
    return fail(
      state,
      "error: the following files have local modifications:",
      ...unsafe.map((path) => `\t${path}`),
      "hint: use --cached to keep the file, or -f to force removal",
    );
  }
  return ok(
    {
      ...state,
      stagingArea: without(state.stagingArea, paths),
      conflicts: without(state.conflicts, paths),
      workingDirectory:
        keepFile ?
          state.workingDirectory
        : without(state.workingDirectory, paths),
    },
    ...paths.map((path) => `rm '${path}'`),
  );
}

function gitMv(state: GitState, args: string[]): CommandResult {
  const [from, to, extra] = args.map(cleanPath);
  if (!from || !to || extra !== undefined) {
    return fail(state, "usage: git mv <old-name> <new-name>");
  }
  const file = own(state.workingDirectory, from);
  const staged = own(state.stagingArea, from);
  if (!file || staged === undefined) {
    return fail(state, `fatal: bad source, source=${from}, destination=${to}`);
  }
  const reason = invalidPathReason(to);
  if (reason) return fail(state, `fatal: ${to}: ${reason}`);
  if (own(state.workingDirectory, to)) {
    return fail(
      state,
      `fatal: destination exists, source=${from}, destination=${to}`,
    );
  }
  return ok(
    {
      ...state,
      stagingArea: { ...without(state.stagingArea, [from]), [to]: staged },
      workingDirectory: {
        ...without(state.workingDirectory, [from]),
        [to]: { ...file, path: to },
      },
    },
    `Renamed ${from} to ${to}`,
  );
}

const UNSUPPORTED: Record<string, string> = {
  pull: "git pull is not simulated (no remotes). Merge a local branch instead: git merge <branch>",
  push: "git push is not simulated (no remotes). This playground is local-only.",
  fetch: "git fetch is not simulated (no remotes).",
  remote: "git remote is not simulated. This playground is local-only.",
  clone: "git clone is not simulated. Use git init in this workspace.",
  config:
    "git config is not needed here. Every commit is made as the same learner.",
  tag: "git tag is not simulated yet.",
  clean:
    "git clean is not simulated yet. Delete untracked files with: rm <file>",
};

function runGit(state: GitState, args: string[]): CommandResult {
  const [command, ...rest] = args;
  if (!command || ["-h", "--help", "help"].includes(command)) {
    return ok(state, "usage: git <command> [<args>]", "", ...HELP);
  }
  if (["-v", "--version", "version"].includes(command)) {
    return ok(state, "git version 2.45.2 (gitcontrol-simulator)");
  }
  if (own(UNSUPPORTED, command)) return fail(state, UNSUPPORTED[command]!);
  if (command === "init") return gitInit(state);

  const commands: Record<string, () => CommandResult> = {
    status: () => gitStatus(state, rest),
    add: () => gitAdd(state, rest),
    commit: () => gitCommit(state, rest),
    branch: () => gitBranch(state, rest),
    checkout: () => gitCheckout(state, rest, "checkout"),
    switch: () => gitCheckout(state, rest, "switch"),
    merge: () => gitMerge(state, rest),
    rebase: () => gitRebase(state, rest),
    "cherry-pick": () => gitReplay(state, rest, "cherry-pick"),
    revert: () => gitReplay(state, rest, "revert"),
    stash: () => gitStash(state, rest),
    reset: () => gitReset(state, rest),
    restore: () => gitRestore(state, rest),
    reflog: () => gitReflog(state),
    log: () => gitLog(state, rest),
    diff: () => gitDiff(state, rest),
    show: () => gitShow(state, rest),
    rm: () => gitRm(state, rest),
    mv: () => gitMv(state, rest),
  };
  const run = own(commands, command);
  if (!run) {
    return fail(
      state,
      `git: '${command}' is not a git command in this simulator.`,
      "See 'git --help' for supported commands.",
    );
  }
  if (!state.initialized) {
    return fail(
      state,
      "fatal: not a git repository (or any of the parent directories): .git",
      "hint: Run 'git init' first.",
    );
  }
  return run();
}

/** Run one command against a state. Pure: the given state is never modified. */
export function executeGitCommand(
  command: string,
  state: GitState,
): CommandResult {
  const { words, redirect, placeholder, error } = parseCommand(command);
  if (error) return fail(state, error);
  const [name, ...args] = words;
  if (!name) return ok(state);

  if (placeholder && name === "git") {
    return fail(
      state,
      `error: replace ${placeholder} with a real value.`,
      "hint: Commit hashes are shown under each commit in the graph and in 'git log'.",
    );
  }

  let result: CommandResult | null;
  if (name === "echo") {
    const text = args.join(" ");
    if (redirect) {
      const { path, append } = redirect;
      result = writeFile(state, path, (existing) =>
        append && existing ? `${existing}\n${text}` : text,
      );
      if (!result.error) {
        result.output = [`${append ? "Appended to" : "Wrote to"} ${path}`];
      }
    } else {
      result = ok(state, text);
    }
  } else if (redirect) {
    result = fail(
      state,
      "bash: only echo can write to a file in this simulator",
    );
  } else if (name === "git") {
    result = runGit(state, args);
  } else {
    result =
      runShell(state, name, args) ??
      fail(
        state,
        `bash: ${name}: command not found`,
        "hint: Type 'help' to see what you can run here.",
      );
  }
  return { ...result, nextState: refreshFileStates(result.nextState) };
}
