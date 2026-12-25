"use client";

import { useEffect, useRef, useState } from "react";

import {
  Eye,
  FileSearch,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  RefreshCw,
  Undo2,
  Unlink,
} from "lucide-react";

import { layoutGraph } from "@/lib/graph-layout";
import { cn } from "@/lib/utils";
import { useGitStore } from "@/store/git-store";

// Full literal class names so Tailwind can discover them.
const LANE_STROKES = [
  "stroke-blue-500",
  "stroke-purple-500",
  "stroke-amber-500",
  "stroke-pink-500",
  "stroke-cyan-500",
];

const COMMIT_ACTIONS = [
  { command: "git show", icon: FileSearch, color: "text-blue-500" },
  { command: "git checkout", icon: Eye, color: "text-emerald-500" },
  {
    command: "git cherry-pick",
    icon: GitPullRequest,
    color: "text-purple-500",
  },
  { command: "git revert", icon: Undo2, color: "text-amber-500" },
  { command: "git reset --hard", icon: RefreshCw, color: "text-rose-500" },
];

const MENU_WIDTH = 190;
const MENU_HEIGHT = 210;

function EmptyGraph({
  title,
  command,
  children,
}: {
  title: string;
  command: string;
  children: string;
}) {
  const setTerminalInput = useGitStore((store) => store.setTerminalInput);
  return (
    <div className="flex h-full flex-col items-center justify-center p-3 text-center">
      <GitPullRequest className="mb-3 size-10 text-zinc-300 lg:hidden dark:text-zinc-700" />
      <h3 className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
        {children}
      </p>
      <button
        type="button"
        onClick={() => {
          setTerminalInput(command);
          document.getElementById("terminal-input")?.focus();
        }}
        className="mt-3 rounded-md border border-zinc-200 bg-zinc-100 px-2.5 py-1 font-mono text-xs text-orange-700 transition hover:bg-orange-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-orange-400 dark:hover:bg-orange-950/20"
      >
        {command}
      </button>
    </div>
  );
}

export function CommitGraph() {
  const { gitState, runCommand } = useGitStore();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(
    null,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<SVGGElement>(null);

  const { nodes, width, height } = layoutGraph(gitState);
  const nodeById = new Map(nodes.map((node) => [node.commit.id, node]));
  const head = nodes.find((node) => node.isHead);
  const headX = head?.x;
  const headY = head?.y;

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || headX === undefined || headY === undefined) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    container.scrollTo({
      left: headX - container.clientWidth + 220,
      top: headY - container.clientHeight / 2,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [headX, headY]);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector("button")?.focus();
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      triggerRef.current?.focus();
    };
    window.addEventListener("click", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const openMenu = (e: React.SyntheticEvent<SVGGElement>, id: string) => {
    e.stopPropagation();
    triggerRef.current = e.currentTarget;
    const rect = e.currentTarget
      .querySelector("circle")!
      .getBoundingClientRect();
    setMenu({
      id,
      x: Math.min(rect.right + 8, window.innerWidth - MENU_WIDTH - 8),
      y: Math.min(rect.top, window.innerHeight - MENU_HEIGHT - 8),
    });
  };

  return (
    <section
      aria-label="Commit graph"
      className="flex h-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white transition-colors duration-300 dark:border-zinc-900 dark:bg-zinc-950"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5 dark:border-zinc-900 dark:bg-zinc-900/40">
        <h2 className="flex items-center gap-2 text-xs font-bold tracking-wider text-zinc-600 uppercase dark:text-zinc-400">
          <GitCommitHorizontal className="size-4 text-orange-500" />
          Commit Graph
        </h2>
        {nodes.length > 0 && (
          <span className="truncate text-xxs text-zinc-500 dark:text-zinc-400">
            Select a commit for actions
            {nodes.some((node) => !node.isReachable) &&
              ". Faded commits are on no branch"}
          </span>
        )}
      </div>

      {!gitState.initialized ?
        <EmptyGraph title="No repository yet" command="git init">
          Create one to start building your commit history.
        </EmptyGraph>
      : nodes.length === 0 ?
        <EmptyGraph
          title="No commits yet"
          command='git add . && git commit -m "First commit"'
        >
          Stage your files and commit them to see your first node here.
        </EmptyGraph>
      : <div
          ref={scrollRef}
          onScroll={() => setMenu(null)}
          className="scrollbar-thin min-h-0 flex-1 scrollbar-thumb-zinc-200 overflow-auto dark:scrollbar-thumb-zinc-800"
        >
          <svg width={width} height={height} className="block">
            {nodes.flatMap((node) =>
              node.commit.parentIds.map((parentId, parentIndex) => {
                const parent = nodeById.get(parentId);
                if (!parent) return null;
                const bend = Math.min(80, (node.x - parent.x) / 2);
                const lane = parentIndex > 0 ? parent.lane : node.lane;
                return (
                  <path
                    key={`${parentId}-${node.commit.id}`}
                    d={
                      parentIndex > 0 ?
                        `M ${parent.x} ${parent.y} H ${node.x - bend * 2} C ${node.x - bend} ${parent.y}, ${node.x - bend} ${node.y}, ${node.x} ${node.y}`
                      : `M ${parent.x} ${parent.y} C ${parent.x + bend} ${parent.y}, ${parent.x + bend} ${node.y}, ${parent.x + bend * 2} ${node.y} H ${node.x}`
                    }
                    fill="none"
                    strokeDasharray={node.isReachable ? undefined : "4 4"}
                    className={cn(
                      "stroke-2",
                      LANE_STROKES[lane % LANE_STROKES.length],
                      node.isReachable ? "opacity-70" : "opacity-30",
                    )}
                  />
                );
              }),
            )}

            {nodes.map(
              ({ commit, x, y, lane, isHead, isReachable, labels }) => (
                <g key={commit.id}>
                  <g
                    role="button"
                    tabIndex={0}
                    aria-expanded={menu?.id === commit.id}
                    aria-label={`Commit ${commit.id}: ${commit.message}${isHead ? ", current HEAD" : ""}${isReachable ? "" : ", not on any branch"}`}
                    onClick={(e) => openMenu(e, commit.id)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      openMenu(e, commit.id);
                    }}
                    className={cn(
                      "group cursor-pointer outline-none",
                      !isReachable && "opacity-50",
                    )}
                  >
                    <title>
                      {`${commit.id}\n${commit.message}\n${new Date(commit.timestamp).toLocaleString()}`}
                    </title>
                    <circle
                      cx={x}
                      cy={y}
                      r="10"
                      className={cn(
                        "stroke-[2.5] transition-colors group-hover:fill-zinc-200 dark:group-hover:fill-zinc-700",
                        LANE_STROKES[lane % LANE_STROKES.length],
                        isHead ?
                          "fill-emerald-200 dark:fill-emerald-900"
                        : "fill-white dark:fill-zinc-900",
                      )}
                    />
                    {/* Second ring marks HEAD; the focus ring reuses the same shape. */}
                    <circle
                      cx={x}
                      cy={y}
                      r="15"
                      className={cn(
                        "fill-none stroke-2 group-focus-visible:stroke-orange-500",
                        isHead ? "stroke-emerald-500" : "stroke-transparent",
                      )}
                    />
                    {commit.parentIds.length > 1 && (
                      <circle cx={x} cy={y} r="4" className="fill-rose-500" />
                    )}
                    <foreignObject
                      x={x - 12}
                      y={y + 17}
                      width={158}
                      height={36}
                    >
                      <div className="font-mono text-xxs leading-tight">
                        <div className="font-semibold text-zinc-500 dark:text-zinc-400">
                          {commit.id}
                        </div>
                        <div className="truncate font-inter text-zinc-700 dark:text-zinc-300">
                          {commit.message}
                        </div>
                      </div>
                    </foreignObject>
                  </g>

                  {labels.map((label, row) => (
                    <foreignObject
                      key={label.name}
                      x={x - 12}
                      y={y - 42 - (labels.length - 1 - row) * 26}
                      width={166}
                      height={26}
                    >
                      <div
                        title={label.name}
                        className={cn(
                          "flex w-fit max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xxs font-bold whitespace-nowrap",
                          label.isDetachedHead ?
                            "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/50 dark:bg-rose-950 dark:text-rose-300"
                          : label.isCurrent ?
                            "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-950 dark:text-emerald-300"
                          : "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
                        )}
                      >
                        {label.isDetachedHead ?
                          <Unlink className="size-3 shrink-0" />
                        : <GitBranch className="size-3 shrink-0" />}
                        <span className="truncate">
                          {label.isCurrent &&
                            !label.isDetachedHead &&
                            "HEAD → "}
                          {label.name}
                        </span>
                      </div>
                    </foreignObject>
                  ))}
                </g>
              ),
            )}
          </svg>
        </div>
      }

      {menu && (
        <div
          ref={menuRef}
          role="group"
          aria-label={`Actions for commit ${menu.id}`}
          style={{ left: menu.x, top: menu.y, width: MENU_WIDTH }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-40 rounded-lg border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="mb-1 border-b border-zinc-200 px-2 py-1 font-mono text-xxs font-bold text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            {menu.id}
          </div>
          {COMMIT_ACTIONS.map(({ command, icon: Icon, color }) => (
            <button
              key={command}
              type="button"
              onClick={() => {
                runCommand(`${command} ${menu.id}`);
                setMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-xs text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Icon className={cn("size-3.5", color)} />
              {command}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
