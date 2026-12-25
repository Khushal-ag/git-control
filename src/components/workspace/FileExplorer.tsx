"use client";

import { useState } from "react";

import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  Edit2,
  FileText,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";

import { Dialog } from "@/components/Dialog";
import { quoteArg } from "@/lib/command-line";
import { getHeadCommitId } from "@/lib/git-engine";
import { cn } from "@/lib/utils";
import { useGitStore } from "@/store/git-store";

const STATE_COLORS = {
  untracked:
    "border-zinc-200 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400",
  modified:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-950/20 dark:text-amber-400",
  staged:
    "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/25 dark:bg-blue-950/20 dark:text-blue-400",
  committed:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-950/20 dark:text-emerald-400",
  deleted:
    "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-950/20 dark:text-rose-400",
  conflict:
    "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-950/20 dark:text-rose-400",
};

type CardState = keyof typeof STATE_COLORS;

const CARD_COLORS = {
  working:
    "border-zinc-200 bg-zinc-50/50 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900/20 dark:hover:bg-zinc-900/30",
  staging:
    "border-blue-200 bg-blue-50/20 dark:border-blue-900/30 dark:bg-blue-950/5",
  repo: "border-emerald-200 bg-emerald-50/20 dark:border-emerald-900/35 dark:bg-emerald-950/5",
};

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-xs text-zinc-800 outline-none focus:ring-2 focus:ring-orange-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100";
const LABEL_CLASS =
  "mb-1.5 block text-xs font-bold text-zinc-600 dark:text-zinc-400";
const PRIMARY_CLASS =
  "flex items-center gap-1.5 rounded-lg bg-orange-700 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-800";
const SECONDARY_CLASS =
  "rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-bold text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800";

function Column({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex w-[210px] min-w-[210px] flex-1 flex-col p-4 md:w-auto md:min-w-0"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-xxs font-extrabold tracking-wider text-zinc-600 uppercase dark:text-zinc-400">
          {title}
        </h3>
        <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-xxs font-bold text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
          {count} {count === 1 ? "file" : "files"}
        </span>
      </div>
      <div className="scrollbar-thin flex-1 scrollbar-thumb-zinc-200 space-y-2 overflow-y-auto pr-0.5 dark:scrollbar-thumb-zinc-800">
        <AnimatePresence mode="popLayout">{children}</AnimatePresence>
        {count === 0 && (
          <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-zinc-200 px-2 text-center text-xxs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            {empty}
          </div>
        )}
      </div>
    </section>
  );
}

function FileCard({
  column,
  path,
  state,
  actions,
  children,
}: {
  column: keyof typeof CARD_COLORS;
  path: string;
  state: CardState;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <motion.div
      layoutId={`${column}-${path}`}
      className={cn(
        "rounded-xl border p-3",
        state === "conflict" ?
          "border-rose-300 bg-rose-50 dark:border-rose-500 dark:bg-rose-950/15"
        : CARD_COLORS[column],
      )}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0 flex-1">
          <span
            title={path}
            className={cn(
              "block truncate text-xs font-bold text-zinc-800 dark:text-zinc-200",
              state === "deleted" && "line-through opacity-70",
            )}
          >
            {path}
          </span>
          <span
            className={cn(
              "mt-1 inline-block rounded-md border px-1.5 py-0.5 text-xxs font-semibold",
              STATE_COLORS[state],
            )}
          >
            {state}
          </span>
        </div>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </div>
      {children}
    </motion.div>
  );
}

function IconButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        "rounded p-1.5 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
        className,
      )}
    >
      {children}
    </button>
  );
}

const ACCENT_CLASS =
  "bg-orange-500/10 text-orange-700 hover:bg-orange-700 hover:text-white dark:text-orange-400 dark:hover:bg-orange-700 dark:hover:text-white";

function CreateFileDialog({ onClose }: { onClose: () => void }) {
  const createFile = useGitStore((store) => store.createFile);
  const [path, setPath] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog title="Create a new file" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const reason = createFile(path.trim(), content);
          if (reason) setError(reason);
          else onClose();
        }}
      >
        <div>
          <label htmlFor="new-file-name" className={LABEL_CLASS}>
            File name
          </label>
          <input
            id="new-file-name"
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={path}
            onChange={(e) => {
              setPath(e.target.value);
              setError(null);
            }}
            aria-invalid={!!error}
            aria-describedby={error ? "new-file-error" : undefined}
            placeholder="e.g. app.js"
            className={INPUT_CLASS}
          />
          {error && (
            <p
              id="new-file-error"
              role="alert"
              className="mt-1.5 text-xs text-rose-700 dark:text-rose-400"
            >
              Can&apos;t create this file: {error}.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="new-file-content" className={LABEL_CLASS}>
            Content (optional)
          </label>
          <textarea
            id="new-file-content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            spellCheck={false}
            className={cn(INPUT_CLASS, "resize-none")}
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY_CLASS}>
            Cancel
          </button>
          <button type="submit" className={PRIMARY_CLASS}>
            Create file
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function EditFileDialog({
  path,
  initialContent,
  onClose,
}: {
  path: string;
  initialContent: string;
  onClose: () => void;
}) {
  const editFile = useGitStore((store) => store.editFile);
  const [content, setContent] = useState(initialContent);

  return (
    <Dialog title={`Edit ${path}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          editFile(path, content);
          onClose();
        }}
      >
        <textarea
          autoFocus
          aria-label={`Content of ${path}`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={9}
          spellCheck={false}
          className={cn(INPUT_CLASS, "resize-y")}
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY_CLASS}>
            Cancel
          </button>
          <button type="submit" className={PRIMARY_CLASS}>
            <Save className="size-4" />
            Save changes
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function FileExplorer() {
  const { gitState, deleteFile, runCommand, openConflictDialog } =
    useGitStore();
  const [isCreating, setIsCreating] = useState(false);
  const [editing, setEditing] = useState<{
    path: string;
    content: string;
  } | null>(null);

  const { workingDirectory, stagingArea, conflicts } = gitState;
  const committed = gitState.commits[getHeadCommitId(gitState)]?.files ?? {};
  const has = (files: object, path: string) => Object.hasOwn(files, path);

  // Deleted files stay listed until the deletion is staged and committed.
  const working = [
    ...Object.values(workingDirectory).map(({ path, state }) => ({
      path,
      state: (has(conflicts, path) ? "conflict" : state) as CardState,
    })),
    ...Object.keys(stagingArea)
      .filter((path) => !has(workingDirectory, path))
      .map((path) => ({ path, state: "deleted" as CardState })),
  ];
  const staged = [
    ...Object.keys(stagingArea)
      .filter((path) => stagingArea[path] !== committed[path])
      .map((path) => ({ path, state: "staged" as CardState })),
    ...Object.keys(committed)
      .filter((path) => !has(stagingArea, path) && !has(conflicts, path))
      .map((path) => ({ path, state: "deleted" as CardState })),
  ];

  return (
    <section
      aria-label="Files"
      className="flex h-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white text-zinc-800 transition-colors duration-300 dark:border-zinc-900 dark:bg-zinc-950 dark:text-zinc-300"
    >
      <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-4 py-2 dark:border-zinc-900 dark:bg-zinc-900/40">
        <h2 className="flex items-center gap-2 text-xs font-bold tracking-wider text-zinc-600 uppercase dark:text-zinc-400">
          <FileText className="size-4 text-orange-500" />
          File States
        </h2>
        <button
          type="button"
          onClick={() => setIsCreating(true)}
          className="flex items-center gap-1 rounded-md bg-orange-700 px-2.5 py-1.5 text-xxs font-semibold text-white transition-colors hover:bg-orange-800"
        >
          <Plus className="size-3" />
          Create file
        </button>
      </div>

      <div className="flex scrollbar-thin min-h-0 flex-1 scrollbar-thumb-zinc-200 divide-x divide-zinc-200 overflow-x-auto overflow-y-hidden dark:scrollbar-thumb-zinc-800 dark:divide-zinc-900">
        <Column
          title="Working Directory"
          count={working.length}
          empty="No files yet"
        >
          {working.map(({ path, state }) => (
            <FileCard
              key={path}
              column="working"
              path={path}
              state={state}
              actions={
                state === "deleted" ?
                  <>
                    <IconButton
                      label={`Restore ${path}`}
                      onClick={() =>
                        runCommand(`git restore ${quoteArg(path)}`)
                      }
                    >
                      <RotateCcw className="size-3.5" />
                    </IconButton>
                    <IconButton
                      label={`Stage deletion of ${path} (git add)`}
                      onClick={() => runCommand(`git add ${quoteArg(path)}`)}
                      className={ACCENT_CLASS}
                    >
                      <Plus className="size-3.5" />
                    </IconButton>
                  </>
                : <>
                    <IconButton
                      label={`Edit ${path}`}
                      onClick={() =>
                        setEditing({
                          path,
                          content: workingDirectory[path]!.content,
                        })
                      }
                    >
                      <Edit2 className="size-3.5" />
                    </IconButton>
                    <IconButton
                      label={`Delete ${path}`}
                      onClick={() => deleteFile(path)}
                      className="hover:text-rose-700 dark:hover:text-rose-400"
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                    {gitState.initialized &&
                      (state === "untracked" || state === "modified") && (
                        <IconButton
                          label={`Stage ${path} (git add)`}
                          onClick={() =>
                            runCommand(`git add ${quoteArg(path)}`)
                          }
                          className={ACCENT_CLASS}
                        >
                          <Plus className="size-3.5" />
                        </IconButton>
                      )}
                  </>
              }
            >
              {state === "conflict" && (
                <button
                  type="button"
                  onClick={openConflictDialog}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-rose-700 px-2 py-1.5 text-xxs font-bold text-white transition hover:bg-rose-800"
                >
                  <AlertCircle className="size-3.5" />
                  Compare versions
                </button>
              )}
            </FileCard>
          ))}
        </Column>

        <Column
          title="Staging Area"
          count={staged.length}
          empty="Nothing staged. Use git add."
        >
          {staged.map(({ path, state }) => (
            <FileCard
              key={path}
              column="staging"
              path={path}
              state={state}
              actions={
                <IconButton
                  label={`Unstage ${path} (git reset)`}
                  onClick={() => runCommand(`git reset HEAD ${quoteArg(path)}`)}
                >
                  <ArrowLeft className="size-3.5" />
                </IconButton>
              }
            />
          ))}
        </Column>

        <Column
          title="Local Repository"
          count={Object.keys(committed).length}
          empty="Nothing committed yet"
        >
          {Object.keys(committed).map((path) => (
            <FileCard key={path} column="repo" path={path} state="committed" />
          ))}
        </Column>
      </div>

      {isCreating && <CreateFileDialog onClose={() => setIsCreating(false)} />}
      {editing && (
        <EditFileDialog
          path={editing.path}
          initialContent={editing.content}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
