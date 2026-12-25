"use client";

import { AlertTriangle, CheckCircle2, FileText } from "lucide-react";

import { Dialog } from "@/components/Dialog";
import { useGitStore } from "@/store/git-store";

function StashAndReflogPanel() {
  const { gitState, conflictDialogOpen, openConflictDialog } = useGitStore();
  const hasConflicts = Object.keys(gitState.conflicts).length > 0;
  const showReviewBanner = hasConflicts && !conflictDialogOpen;

  return (
    <div className="flex h-full flex-col rounded-xl border border-zinc-200 bg-white p-4 font-sans transition-colors duration-300 dark:border-zinc-900 dark:bg-zinc-950">
      <h4 className="mb-3 flex items-center gap-1.5 text-xxs font-extrabold tracking-widest text-zinc-500 uppercase">
        <FileText className="size-3.5 text-zinc-400" />
        <span>Stash Storage & Reflog</span>
      </h4>

      {showReviewBanner && (
        <button
          type="button"
          onClick={openConflictDialog}
          className="mb-3 flex w-full items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-left transition hover:bg-rose-100 dark:border-rose-900/40 dark:bg-rose-950/30 dark:hover:bg-rose-950/50"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-rose-500" />
          <span className="min-w-0">
            <span className="block text-xs font-bold text-rose-700 dark:text-rose-300">
              Conflict waiting
            </span>
            <span className="mt-0.5 block text-xxs font-medium text-rose-700/80 dark:text-rose-400/80">
              Open the resolver to compare both versions
            </span>
          </span>
        </button>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
        <div>
          <h5 className="mb-2 flex items-center justify-between text-xxs font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            <span>Stash Stack (refs/stash)</span>
            <span className="rounded bg-zinc-100 px-1.5 font-mono text-xxs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              {gitState.stash.length} items
            </span>
          </h5>

          {gitState.stash.length > 0 ?
            <div className="space-y-2">
              {gitState.stash.map((entry, idx) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-zinc-200 bg-zinc-50/50 p-3 transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:border-zinc-700"
                >
                  <div className="flex items-center justify-between text-xxs font-bold text-zinc-600 dark:text-zinc-300">
                    <span className="font-mono text-orange-700 dark:text-orange-400">
                      stash@&#123;{idx}&#125;
                    </span>
                    <span className="font-mono text-zinc-500 dark:text-zinc-400">
                      {entry.id.substring(6, 12)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-zinc-700 dark:text-zinc-400">
                    {entry.message}
                  </p>
                  <div className="mt-2 flex items-center gap-1 text-xxs text-zinc-500 dark:text-zinc-400">
                    <span>
                      Files:{" "}
                      {[
                        ...Object.keys(entry.workingDirectory),
                        ...entry.deletedPaths,
                      ].join(", ")}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          : <div className="rounded-lg border border-dashed border-zinc-200 px-2 py-2.5 text-center text-xxs text-zinc-400 dark:border-zinc-800 dark:text-zinc-400">
              Stash stack is empty. Run 'git stash' to save temporary changes.
            </div>
          }
        </div>

        <div className="h-px bg-zinc-200 dark:bg-zinc-900" />

        <div>
          <h5 className="mb-2 text-xxs font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            HEAD Reflog (Recent Movements)
          </h5>
          {gitState.reflog.length > 0 ?
            <div className="space-y-1.5">
              {gitState.reflog.slice(0, 6).map((entry, idx) => {
                const isReset =
                  entry.action.includes("reset: ") &&
                  entry.previousHead !== entry.nextHead;
                return (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-0.5 font-mono text-xxs leading-relaxed"
                  >
                    <div className="flex items-start gap-1.5">
                      <span className="text-amber-700 dark:text-amber-500">
                        {entry.nextHead.substring(0, 7)}
                      </span>
                      <span className="text-zinc-500 dark:text-zinc-400">
                        HEAD@&#123;{idx}&#125;:
                      </span>
                      <span className="flex-1 truncate text-zinc-600 dark:text-zinc-400">
                        {entry.action}
                      </span>
                    </div>
                    {isReset && entry.previousHead && (
                      <p className="pl-1 text-xxs text-rose-500 dark:text-rose-400">
                        Left behind {entry.previousHead.substring(0, 7)}. Go
                        back with{" "}
                        <span className="font-bold">
                          git checkout HEAD@&#123;{idx + 1}&#125;
                        </span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          : <div className="rounded-lg border border-dashed border-zinc-200 px-2 py-2.5 text-center text-xxs text-zinc-400 dark:border-zinc-800 dark:text-zinc-400">
              No reflog entries yet.
            </div>
          }
        </div>
      </div>
    </div>
  );
}

function ConflictOverlay() {
  const { gitState, resolveConflictVisually, closeConflictDialog } =
    useGitStore();
  const files = Object.entries(gitState.conflicts);
  const [path, conflict] = files[0]!;
  const finish =
    gitState.mergeHead ? "git commit"
    : gitState.sequencer ? `git ${gitState.sequencer.type} --continue`
    : null;

  const sides = [
    {
      choice: "ours",
      title: "Current (ours)",
      content: conflict.ours,
      action: "Accept ours",
      box: "border-emerald-200 dark:border-emerald-900/50",
      header:
        "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
      button: "bg-emerald-700 hover:bg-emerald-800",
    },
    {
      choice: "theirs",
      title: `Incoming (${conflict.label})`,
      content: conflict.theirs,
      action: "Accept theirs",
      box: "border-purple-200 dark:border-purple-900/50",
      header:
        "bg-purple-50 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300",
      button: "bg-purple-700 hover:bg-purple-800",
    },
  ] as const;

  return (
    <Dialog
      title={`Conflict in ${path}`}
      onClose={closeConflictDialog}
      className="max-w-3xl"
    >
      <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
        Both sides changed this file, so Git needs you to decide which version
        to keep.
        {files.length > 1 && ` ${files.length} files left to resolve.`}
      </p>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2">
        {sides.map((side) => (
          <div
            key={side.choice}
            className={`flex min-h-0 flex-col overflow-hidden rounded-xl border ${side.box}`}
          >
            <div
              className={`flex shrink-0 items-center justify-between gap-2 px-3 py-2 ${side.header}`}
            >
              <span
                className="truncate font-mono text-xs font-bold"
                title={side.title}
              >
                {side.title}
              </span>
              <button
                type="button"
                onClick={() => resolveConflictVisually(path, side.choice)}
                className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-bold text-white transition ${side.button}`}
              >
                {side.action}
              </button>
            </div>
            <pre className="min-h-28 flex-1 overflow-auto bg-zinc-50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap dark:bg-zinc-950">
              {side.content === null ?
                "(file deleted on this side)"
              : side.content || "(empty file)"}
            </pre>
          </div>
        ))}
      </div>

      <div className="mt-4 flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          Your choice is staged for you.
          {finish && (
            <>
              {" "}
              Then run{" "}
              <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono dark:bg-zinc-800">
                {finish}
              </code>{" "}
              to finish.
            </>
          )}
        </p>
        {conflict.ours !== null && conflict.theirs !== null && (
          <button
            type="button"
            onClick={() => resolveConflictVisually(path, "both")}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-bold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <CheckCircle2 className="size-4 text-orange-500" />
            Keep both changes
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function ConflictResolver() {
  const { gitState, conflictDialogOpen } = useGitStore();
  const hasConflicts = Object.keys(gitState.conflicts).length > 0;

  return (
    <>
      <StashAndReflogPanel />
      {hasConflicts && conflictDialogOpen && <ConflictOverlay />}
    </>
  );
}
