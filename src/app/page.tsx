"use client";

import { useEffect } from "react";

import { Navbar } from "@/components/layout/Navbar";
import { CommitGraph } from "@/components/workspace/CommitGraph";
import { ConflictResolver } from "@/components/workspace/ConflictResolver";
import { FileExplorer } from "@/components/workspace/FileExplorer";
import { GitTerminal } from "@/components/workspace/GitTerminal";
import { LessonPanel } from "@/components/workspace/LessonPanel";
import { STORAGE_KEY, useGitStore } from "@/store/git-store";

export default function App() {
  const { undo, redo } = useGitStore();

  useEffect(() => {
    void useGitStore.persist.rehydrate();
    // The inline script in the layout already applied the saved theme.
    useGitStore.setState({
      theme:
        document.documentElement.classList.contains("dark") ? "dark" : "light",
    });
  }, []);

  useEffect(() => {
    // Follow changes from other tabs, so a stale tab never overwrites newer work.
    const handleStorage = async (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || !e.newValue) return;
      await useGitStore.persist.rehydrate();
      useGitStore.setState({ historyStack: [], redoStack: [] });
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;

      // Leave normal text undo alone while someone is typing or in a dialog.
      const field = e.target as HTMLInputElement;
      const isTyping = /^(INPUT|TEXTAREA)$/.test(field.tagName) && field.value;
      if (isTyping || document.querySelector("dialog[open]")) return;

      e.preventDefault();
      if (key === "y" || e.shiftKey) redo();
      else undo();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, redo]);

  return (
    <main className="relative flex h-dvh max-h-dvh flex-col overflow-hidden bg-zinc-50 text-zinc-900 transition-colors duration-300 dark:bg-zinc-950 dark:text-zinc-100">
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.03),transparent_60%)] dark:bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.05),transparent_60%)]"
        aria-hidden
      />

      <Navbar />

      <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <div className="h-[380px] w-full shrink-0 border-b border-zinc-200 lg:h-full lg:w-[28%] lg:max-w-[380px] lg:min-w-[320px] lg:border-r lg:border-b-0 dark:border-zinc-900">
          <LessonPanel />
        </div>

        <div className="flex h-auto min-w-0 flex-1 flex-col gap-4 p-4 lg:h-full lg:overflow-y-auto">
          <div className="h-60 shrink-0 lg:h-[28%] lg:min-h-40">
            <CommitGraph />
          </div>

          <div className="h-75 shrink-0 lg:h-auto lg:min-h-36 lg:flex-1">
            <FileExplorer />
          </div>

          <div className="flex shrink-0 flex-col gap-4 lg:h-[30%] lg:min-h-44 lg:flex-row">
            <div className="h-75 min-w-0 lg:h-full lg:flex-1">
              <GitTerminal />
            </div>

            <div className="h-75 w-full shrink-0 lg:h-full lg:w-[320px]">
              <ConflictResolver />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
