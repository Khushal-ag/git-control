import { beforeEach, describe, expect, it } from "vitest";

import { quoteArg } from "@/lib/command-line";
import { resolveCommandTemplate } from "@/lib/command-templates";
import { lessons } from "@/lib/lessons";

const storage = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
} as Storage;

const { STORAGE_KEY, useGitStore } = await import("@/store/git-store");
const store = () => useGitStore.getState();
const run = (...commands: string[]) =>
  commands.forEach((command) => store().runCommand(command));
const canContinue = () =>
  store().isObjectiveSolved ||
  store().currentStepIndex < store().furthestStepIndex;

beforeEach(() => {
  useGitStore.setState(useGitStore.getInitialState(), true);
  storage.clear();
});

describe("lessons", () => {
  it("can be completed from start to finish using the suggested commands", () => {
    store().selectLesson(lessons[0]!.id);
    for (const lesson of lessons) {
      expect(store().currentLessonId).toBe(lesson.id);
      for (const step of lesson.steps) {
        for (const command of [step.commandPreset ?? []].flat()) {
          run(resolveCommandTemplate(command, store().gitState));
        }
        if (step.quiz) store().answerQuiz(step.quiz.answerIdx);
        if (step.quiz || step.objective) {
          expect(canContinue(), `${lesson.title} / ${step.title}`).toBe(true);
        }
        store().nextStep();
      }
    }
    expect(store().currentLessonId).toBe("sandbox");
    expect(store().completedLessonIds).toEqual(lessons.map(({ id }) => id));

    store().selectLesson("basics");
    expect(store().currentStepIndex).toBe(0);
  });

  it("can finish every step after going off-script and restarting it", () => {
    const detours = [
      "git checkout HEAD && git checkout main",
      "git checkout HEAD~0 && echo x > x.txt && git add . && git commit -m x",
      "echo dirty >> index.js",
      "echo dirty >> index.js && git add .",
      "rm index.js",
    ];
    const followStep = (lessonId: string) => {
      const step = lessons.find(({ id }) => id === lessonId)!.steps[
        store().currentStepIndex
      ]!;
      for (const command of [step.commandPreset ?? []].flat()) {
        run(resolveCommandTemplate(command, store().gitState));
      }
      if (step.quiz) store().answerQuiz(step.quiz.answerIdx);
      return !step.objective || store().isObjectiveSolved;
    };
    for (const lesson of lessons) {
      store().selectLesson(lesson.id);
      for (const step of lesson.steps) {
        for (const detour of step.objective ? detours : []) {
          run(detour);
          store().restartStep();
          expect(store().isObjectiveSolved).toBe(false);
          expect(followStep(lesson.id), `${step.title} / ${detour}`).toBe(true);
          store().restartStep();
        }
        followStep(lesson.id);
        store().nextStep();
      }
    }
  });

  it("accepts any hard reset that drops the WIP commit", () => {
    store().selectLesson("recovery");
    for (const back of ["HEAD~1", "HEAD^", "HEAD@{1}"]) {
      useGitStore.setState({ currentStepIndex: 2 });
      store().restartStep();
      run("git reset --hard");
      expect(store().isObjectiveSolved).toBe(false);
      run("echo x >> index.js && git commit -am oops");
      run(`git reset --hard ${back}`);
      expect(store().isObjectiveSolved, back).toBe(true);
    }
  });

  it("restarts the same lesson on reset instead of leaving a broken repo", () => {
    store().selectLesson("stash");
    store().nextStep();
    run("rm index.js");
    store().resetWorkspace();
    expect(store().currentLessonId).toBe("stash");
    expect(store().currentStepIndex).toBe(0);
    expect(store().gitState.initialized).toBe(true);
    expect(store().gitState.workingDirectory["index.js"]).toBeDefined();
  });

  it("keeps a passed step unlocked after going back or exploring", () => {
    store().selectLesson("branching");
    store().nextStep();
    run("git branch feature/login");
    store().nextStep();
    store().prevStep();
    run("git branch -d feature/login");
    expect(canContinue()).toBe(true);
  });

  it("keeps the quiz solved when a command runs afterwards", () => {
    store().selectLesson("basics");
    const quizIndex = lessons[0]!.steps.findIndex((step) => step.quiz);
    useGitStore.setState({ currentStepIndex: quizIndex });
    store().answerQuiz(lessons[0]!.steps[quizIndex]!.quiz!.answerIdx);
    run("git init");
    expect(store().isObjectiveSolved).toBe(true);
  });

  it("brings the sandbox back after visiting a lesson", () => {
    run("git init", "git add .", 'git commit -m "mine"');
    const { gitState } = store();
    store().selectLesson("rebase");
    store().selectLesson("sandbox");
    expect(store().gitState).toEqual(gitState);
  });
});

describe("terminal", () => {
  it("does not split && inside quotes and stops a chain on failure", () => {
    run("git init && git add .", 'git commit -m "a && b"');
    const [commit] = Object.values(store().gitState.commits);
    expect(commit?.message).toBe("a && b");

    run("git nope && touch never.txt; touch always.txt");
    const files = store().gitState.workingDirectory;
    expect(files["never.txt"]).toBeUndefined();
    expect(files["always.txt"]).toBeDefined();
  });

  it("only makes real changes undoable", () => {
    run("git init", "git status", "git nope");
    expect(store().historyStack).toHaveLength(1);
    store().undo();
    expect(store().gitState.initialized).toBe(false);
    store().redo();
    expect(store().gitState.initialized).toBe(true);
  });
});

describe("files", () => {
  it("refuses to overwrite an existing file or escape the workspace", () => {
    const before = store().gitState;
    expect(store().createFile("index.js", "gone")).toMatch(/already exists/);
    expect(store().createFile("../etc/passwd", "x")).toMatch(/workspace/);
    expect(store().createFile("__proto__", "x")).toBeTruthy();
    expect(store().gitState).toBe(before);
  });
});

describe("quoteArg", () => {
  it.each([
    "my notes.txt",
    'say "hi".md',
    "back\\slash",
    "it's",
    "-rf",
    "a&&b;c",
  ])("lets buttons stage a file named %s", (path) => {
    run("git init");
    expect(store().createFile(path, "x")).toBeNull();
    run(`git add ${quoteArg(path)}`);
    expect(Object.keys(store().gitState.stagingArea)).toEqual([path]);
  });
});

describe("conflicts", () => {
  const conflict = (theirChange: string) =>
    run(
      "git init && git add . && git commit -m init",
      `git switch -c side && ${theirChange} && git add -A && git commit -m side`,
      "git switch main && echo B > index.js && git commit -am main",
      "git merge side",
    );

  it("can be resolved visually with our version and committed", () => {
    conflict("echo A > index.js");
    expect(store().conflictDialogOpen).toBe(true);
    store().closeConflictDialog();
    run("git status");
    expect(store().conflictDialogOpen).toBe(false);

    store().resolveConflictVisually("index.js", "ours");
    run("git commit");
    const { branches, commits } = store().gitState;
    expect(commits[branches.main!.commitId]?.parentIds).toHaveLength(2);
  });

  it("can accept the side that deleted the file", () => {
    conflict("rm index.js");
    store().resolveConflictVisually("index.js", "theirs");
    expect(store().gitState.workingDirectory["index.js"]).toBeUndefined();
    expect(store().gitState.conflicts).toEqual({});
  });
});

describe("saving", () => {
  it("survives a page refresh", async () => {
    store().selectLesson("branching");
    run("git branch feature/login");
    const { gitState } = store();
    const saved = storage.get(STORAGE_KEY)!;

    useGitStore.setState(useGitStore.getInitialState(), true);
    storage.set(STORAGE_KEY, saved);
    await useGitStore.persist.rehydrate();
    expect(store().currentLessonId).toBe("branching");
    expect(store().gitState).toEqual(gitState);
  });

  it("falls back to the sandbox when the saved lesson no longer exists", async () => {
    storage.set(
      STORAGE_KEY,
      JSON.stringify({ state: { currentLessonId: "removed" }, version: 1 }),
    );
    await useGitStore.persist.rehydrate();
    expect(store().currentLessonId).toBe("sandbox");
  });

  it("starts fresh when the saved data is corrupt", async () => {
    storage.set(STORAGE_KEY, "{not json");
    await useGitStore.persist.rehydrate();
    expect(store().gitState.initialized).toBe(false);
  });
});
