import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { GitState } from "@/types/git";

import { splitCommands } from "@/lib/command-line";
import {
  createInitialState,
  executeGitCommand,
  invalidPathReason,
  refreshFileStates,
} from "@/lib/git-engine";
import { createLessonState, createStepState, lessons } from "@/lib/lessons";

export const STORAGE_KEY = "gitcontrol-workspace";

const MAX_UNDO = 100;
const MAX_LOG_LINES = 500;
const MAX_INPUT_HISTORY = 100;

/** Everything that belongs to one lesson (or the sandbox) and is resumed later. */
interface Session {
  gitState: GitState;
  terminalLogs: string[];
  currentStepIndex: number;
  /** Steps before this one stay unlocked, even if their objective is undone. */
  furthestStepIndex: number;
  isObjectiveSolved: boolean;
  quizAnsweredIdx: number | null;
  stepCommandLog: string[];
}

interface GitStore extends Session {
  historyStack: GitState[];
  redoStack: GitState[];
  terminalInputHistory: string[];
  terminalInput: string;
  currentLessonId: string;
  completedLessonIds: string[];
  savedSessions: Record<string, Session>;
  conflictDialogOpen: boolean;
  theme: "dark" | "light";

  runCommand: (command: string) => void;
  setTerminalInput: (val: string) => void;
  undo: () => void;
  redo: () => void;
  resetWorkspace: () => void;
  restartStep: () => void;
  selectLesson: (lessonId: string) => void;
  nextStep: () => void;
  prevStep: () => void;

  /** Returns why the file could not be created, or null on success. */
  createFile: (path: string, content: string) => string | null;
  editFile: (path: string, content: string) => void;
  deleteFile: (path: string) => void;
  resolveConflictVisually: (
    path: string,
    choice: "ours" | "theirs" | "both",
  ) => void;
  openConflictDialog: () => void;
  closeConflictDialog: () => void;

  toggleTheme: () => void;
  answerQuiz: (answerIdx: number) => void;
}

/** localStorage that never throws when it is blocked, full or missing (server). */
const safeStorage = {
  getItem: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Saving is a convenience; the workspace keeps working without it.
    }
  },
  removeItem: (key: string) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing to remove when storage is unavailable.
    }
  },
};

const hasConflicts = (state: GitState) =>
  Object.keys(state.conflicts).length > 0;

const findStep = (lessonId: string, stepIdx: number) =>
  lessons.find((lesson) => lesson.id === lessonId)?.steps[stepIdx];

/** False when saved progress points at a lesson or step that no longer exists. */
const canResume = (lessonId: string, session: Session | undefined) =>
  !!session &&
  (lessonId === "sandbox" || !!findStep(lessonId, session.currentStepIndex));

function isStepSolved(
  gitState: GitState,
  lessonId: string,
  stepIdx: number,
  quizAnsweredIdx: number | null,
): boolean {
  const step = findStep(lessonId, stepIdx);
  if (step?.quiz) return quizAnsweredIdx === step.quiz.answerIdx;
  try {
    return step?.objective?.validate(gitState) ?? false;
  } catch {
    return false;
  }
}

function newSession(lessonId: string): Session {
  const title = lessons.find((lesson) => lesson.id === lessonId)?.title;
  return {
    gitState: createLessonState(lessonId),
    terminalLogs:
      title ?
        [`Starting lesson: ${title}`, "Good luck!", ""]
      : [
          "Welcome to the GitControl Sandbox!",
          "Type 'git init' to begin, 'help' to list commands, or pick a lesson above.",
          "",
        ],
    currentStepIndex: 0,
    furthestStepIndex: 0,
    isObjectiveSolved: false,
    quizAnsweredIdx: null,
    stepCommandLog: [],
  };
}

const sessionOf = (store: GitStore): Session => ({
  gitState: store.gitState,
  terminalLogs: store.terminalLogs,
  currentStepIndex: store.currentStepIndex,
  furthestStepIndex: store.furthestStepIndex,
  isObjectiveSolved: store.isObjectiveSolved,
  quizAnsweredIdx: store.quizAnsweredIdx,
  stepCommandLog: store.stepCommandLog,
});

export const useGitStore = create<GitStore>()(
  persist(
    (set, get) => {
      /** Record a new repository state, making it undoable if anything changed. */
      const commitChange = (gitState: GitState, terminalLogs: string[]) => {
        const store = get();
        const changed = gitState !== store.gitState;
        set({
          gitState,
          terminalLogs: terminalLogs.slice(-MAX_LOG_LINES),
          ...(changed && {
            historyStack: [...store.historyStack, store.gitState].slice(
              -MAX_UNDO,
            ),
            redoStack: [],
          }),
          // Once solved, a step stays solved while the learner keeps exploring.
          isObjectiveSolved:
            store.isObjectiveSolved ||
            isStepSolved(
              gitState,
              store.currentLessonId,
              store.currentStepIndex,
              store.quizAnsweredIdx,
            ),
          conflictDialogOpen:
            hasConflicts(gitState) &&
            (store.conflictDialogOpen || !hasConflicts(store.gitState)),
        });
      };

      const updateFiles = (changes: Partial<GitState>, log: string) =>
        commitChange(refreshFileStates({ ...get().gitState, ...changes }), [
          ...get().terminalLogs,
          log,
        ]);

      const timeTravel = (from: "historyStack" | "redoStack", log: string) => {
        const store = get();
        const to = from === "historyStack" ? "redoStack" : "historyStack";
        const gitState = store[from].at(-1);
        if (!gitState) return;
        set({
          gitState,
          [from]: store[from].slice(0, -1),
          [to]: [...store[to], store.gitState],
          isObjectiveSolved: isStepSolved(
            gitState,
            store.currentLessonId,
            store.currentStepIndex,
            store.quizAnsweredIdx,
          ),
          conflictDialogOpen: false,
          terminalLogs: [...store.terminalLogs, log].slice(-MAX_LOG_LINES),
        });
      };

      const goToStep = (stepIndex: number) => {
        const store = get();
        const { gitState, currentLessonId } = store;
        set({
          currentStepIndex: stepIndex,
          furthestStepIndex: Math.max(
            store.furthestStepIndex,
            stepIndex,
            store.isObjectiveSolved ? store.currentStepIndex + 1 : 0,
          ),
          isObjectiveSolved: isStepSolved(
            gitState,
            currentLessonId,
            stepIndex,
            null,
          ),
          quizAnsweredIdx: null,
          stepCommandLog: [],
        });
      };

      return {
        ...newSession("sandbox"),
        historyStack: [],
        redoStack: [],
        terminalInputHistory: [],
        terminalInput: "",
        currentLessonId: "sandbox",
        completedLessonIds: [],
        savedSessions: {},
        conflictDialogOpen: false,
        theme: "light",

        runCommand: (command) => {
          let { gitState } = get();
          let logs = [...get().terminalLogs, `$ ${command}`];
          const succeeded: string[] = [];
          let lastFailed = false;

          for (const { command: part, afterAnd } of splitCommands(command)) {
            if (afterAnd && lastFailed) continue;
            let output: string[];
            try {
              const result = executeGitCommand(part, gitState);
              gitState = result.nextState;
              output = result.output;
              lastFailed = !!result.error;
            } catch (err) {
              console.error("GitControl engine error for command:", part, err);
              output = [
                `error: internal simulator error while running '${part}'`,
                err instanceof Error ? err.message : String(err),
              ];
              lastFailed = true;
            }
            if (output.includes("__CLEAR__")) logs = [];
            else logs.push(...output);
            if (!lastFailed) succeeded.push(part);
          }

          const { stepCommandLog, terminalInputHistory } = get();
          commitChange(gitState, logs);
          set({
            terminalInput: "",
            stepCommandLog: [...stepCommandLog, ...succeeded],
            terminalInputHistory: [...terminalInputHistory, command].slice(
              -MAX_INPUT_HISTORY,
            ),
          });
        },

        setTerminalInput: (val) => set({ terminalInput: val }),

        undo: () => timeTravel("historyStack", "Undo last action"),
        redo: () => timeTravel("redoStack", "Redo last action"),

        resetWorkspace: () =>
          set({
            ...newSession(get().currentLessonId),
            historyStack: [],
            redoStack: [],
            conflictDialogOpen: false,
          }),

        restartStep: () => {
          const { currentLessonId, currentStepIndex, terminalLogs } = get();
          const step = findStep(currentLessonId, currentStepIndex);
          if (!step) return;
          commitChange(createStepState(currentLessonId, currentStepIndex), [
            ...terminalLogs,
            `Restarted step: ${step.title}`,
          ]);
          set({
            isObjectiveSolved: false,
            quizAnsweredIdx: null,
            stepCommandLog: [],
          });
        },

        selectLesson: (lessonId) => {
          const store = get();
          if (lessonId === store.currentLessonId) return;
          const savedSessions = {
            ...store.savedSessions,
            [store.currentLessonId]: sessionOf(store),
          };
          const saved = savedSessions[lessonId];
          set({
            ...(saved && canResume(lessonId, saved) ? saved : (
              newSession(lessonId)
            )),
            savedSessions,
            currentLessonId: lessonId,
            historyStack: [],
            redoStack: [],
            conflictDialogOpen: false,
            terminalInput: "",
          });
        },

        nextStep: () => {
          const store = get();
          const index = lessons.findIndex(
            (lesson) => lesson.id === store.currentLessonId,
          );
          const lesson = lessons[index];
          if (!lesson) return;

          if (store.currentStepIndex < lesson.steps.length - 1) {
            goToStep(store.currentStepIndex + 1);
            return;
          }
          set({
            completedLessonIds: [
              ...new Set([...store.completedLessonIds, lesson.id]),
            ],
          });
          store.selectLesson(lessons[index + 1]?.id ?? "sandbox");
          // A finished lesson starts from the beginning when opened again.
          const savedSessions = { ...get().savedSessions };
          delete savedSessions[lesson.id];
          set({ savedSessions });
        },

        prevStep: () => {
          const { currentLessonId, currentStepIndex } = get();
          if (currentLessonId === "sandbox" || currentStepIndex === 0) return;
          goToStep(currentStepIndex - 1);
        },

        createFile: (path, content) => {
          const reason = invalidPathReason(path);
          if (reason) return reason;
          const { workingDirectory } = get().gitState;
          if (Object.hasOwn(workingDirectory, path)) {
            return "a file with this name already exists";
          }
          updateFiles(
            {
              workingDirectory: {
                ...workingDirectory,
                [path]: { path, state: "untracked", content },
              },
            },
            `Created file: ${path}`,
          );
          return null;
        },

        editFile: (path, content) => {
          const { workingDirectory } = get().gitState;
          const file = workingDirectory[path];
          if (!file || file.content === content) return;
          updateFiles(
            {
              workingDirectory: {
                ...workingDirectory,
                [path]: { ...file, content },
              },
            },
            `Edited file: ${path}`,
          );
        },

        deleteFile: (path) => {
          const workingDirectory = { ...get().gitState.workingDirectory };
          delete workingDirectory[path];
          updateFiles({ workingDirectory }, `Deleted file: ${path}`);
        },

        resolveConflictVisually: (path, choice) => {
          const { conflicts, workingDirectory, stagingArea } = get().gitState;
          const conflict = conflicts[path];
          if (!conflict) return;

          const { ours, theirs } = conflict;
          const content =
            choice === "ours" ? ours
            : choice === "theirs" ? theirs
            : [ours, theirs].filter(Boolean).join("\n");

          const nextFiles = { ...workingDirectory };
          const nextStaging = { ...stagingArea };
          const nextConflicts = { ...conflicts };
          delete nextConflicts[path];
          if (content === null) {
            delete nextFiles[path];
            delete nextStaging[path];
          } else {
            nextFiles[path] = { path, state: "staged", content };
            nextStaging[path] = content;
          }
          updateFiles(
            {
              workingDirectory: nextFiles,
              stagingArea: nextStaging,
              conflicts: nextConflicts,
            },
            `Resolved conflict in ${path} using ${choice} (staged)`,
          );
        },

        openConflictDialog: () => set({ conflictDialogOpen: true }),
        closeConflictDialog: () => set({ conflictDialogOpen: false }),

        toggleTheme: () => {
          const theme = get().theme === "dark" ? "light" : "dark";
          document.documentElement.classList.toggle("dark", theme === "dark");
          safeStorage.setItem("theme", theme);
          set({ theme });
        },

        answerQuiz: (answerIdx) => {
          const { currentLessonId, currentStepIndex } = get();
          const quiz = findStep(currentLessonId, currentStepIndex)?.quiz;
          if (!quiz) return;
          set({
            quizAnsweredIdx: answerIdx,
            isObjectiveSolved: quiz.answerIdx === answerIdx,
          });
        },
      };
    },
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      // Restored after mount (see page.tsx) so server and client HTML match.
      skipHydration: true,
      partialize: (store) => ({
        ...sessionOf(store),
        terminalInputHistory: store.terminalInputHistory,
        currentLessonId: store.currentLessonId,
        completedLessonIds: store.completedLessonIds,
        savedSessions: store.savedSessions,
      }),
      // Fill in fields that an older or damaged save may lack.
      merge: (saved, current) => {
        const stored = (saved ?? {}) as Partial<GitStore>;
        const merged = { ...current, ...stored };
        if (!canResume(merged.currentLessonId, merged)) {
          return {
            ...current,
            completedLessonIds: merged.completedLessonIds,
          };
        }
        return {
          ...merged,
          gitState: { ...createInitialState(), ...stored.gitState },
        };
      },
    },
  ),
);
