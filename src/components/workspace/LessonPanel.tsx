"use client";

import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  CheckCircle,
  Play,
  RotateCcw,
  Target,
} from "lucide-react";

import { getCommandDoneFlags } from "@/lib/command-checklist";
import { resolveCommandTemplate } from "@/lib/command-templates";
import { parseInlineStyles } from "@/lib/lesson-markdown";
import { lessons } from "@/lib/lessons";
import { useGitStore } from "@/store/git-store";

export function LessonPanel() {
  const {
    gitState,
    currentLessonId,
    currentStepIndex,
    furthestStepIndex,
    isObjectiveSolved,
    quizAnsweredIdx,
    stepCommandLog,
    nextStep,
    prevStep,
    answerQuiz,
    setTerminalInput,
    selectLesson,
    restartStep,
  } = useGitStore();

  const fillTerminal = (command: string) => {
    setTerminalInput(resolveCommandTemplate(command, gitState));
    document.getElementById("terminal-input")?.focus();
  };

  // Commands inside lesson text are plain HTML buttons marked with data-command.
  const handleTextClick = (e: React.MouseEvent) => {
    const command = (e.target as HTMLElement).dataset.command;
    if (command) fillTerminal(command);
  };

  if (currentLessonId === "sandbox") {
    return (
      <div className="flex h-full flex-col justify-between gap-4 overflow-y-auto border-r border-zinc-200 bg-zinc-50 p-6 text-zinc-600 transition-colors duration-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
        <div className="space-y-6">
          <div className="flex items-center gap-2 text-orange-700 dark:text-orange-500">
            <Award className="size-4" />
            <p className="text-xs font-bold tracking-wider uppercase">
              Free Play Sandbox
            </p>
          </div>

          <h1 className="-mt-4 text-xl font-extrabold text-zinc-800 dark:text-white">
            Learn Git by doing
          </h1>

          <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800/80 dark:bg-zinc-900/40">
            <h2 className="mb-3 text-base font-bold text-zinc-800 dark:text-zinc-100">
              Welcome to Sandbox Mode!
            </h2>
            <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
              You are in a fully interactive, unguided sandbox. You have full
              freedom to build any Git repository history.
            </p>
            <h3 className="mt-4 mb-2 text-xs font-semibold tracking-wider text-zinc-700 uppercase dark:text-zinc-300">
              Suggested actions to try:
            </h3>
            <ul className="list-inside list-disc space-y-2 text-xs text-zinc-600 dark:text-zinc-400">
              <li>
                Type{" "}
                <button
                  type="button"
                  onClick={() => fillTerminal("git init")}
                  className="inline-block cursor-pointer rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono whitespace-nowrap text-orange-700 transition-colors hover:bg-orange-50 hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-orange-400 dark:hover:bg-orange-950/20"
                >
                  git init
                </button>{" "}
                to initialize a repository.
              </li>
              <li>
                Create files using the files workspace (+) or the terminal.
              </li>
              <li>
                Stage changes using{" "}
                <button
                  type="button"
                  onClick={() => fillTerminal("git add .")}
                  className="inline-block cursor-pointer rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono whitespace-nowrap text-orange-700 transition-colors hover:bg-orange-50 hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-orange-400 dark:hover:bg-orange-950/20"
                >
                  git add .
                </button>
                .
              </li>
              <li>
                Make commits using{" "}
                <button
                  type="button"
                  onClick={() => fillTerminal('git commit -m "initial commit"')}
                  className="inline-block cursor-pointer rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono whitespace-nowrap text-orange-700 transition-colors hover:bg-orange-50 hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-orange-400 dark:hover:bg-orange-950/20"
                >
                  git commit -m "initial commit"
                </button>
                .
              </li>
              <li>
                Create branch paths using{" "}
                <button
                  type="button"
                  onClick={() => fillTerminal("git branch dev")}
                  className="inline-block cursor-pointer rounded border border-zinc-200 bg-zinc-100 px-1.5 py-0.5 font-mono whitespace-nowrap text-orange-700 transition-colors hover:bg-orange-50 hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-orange-400 dark:hover:bg-orange-950/20"
                >
                  git branch dev
                </button>
                .
              </li>
              <li>Perform merges, rebases, and explore cherry-picks!</li>
            </ul>
          </div>
        </div>

        <section aria-labelledby="guided-lessons">
          <h2
            id="guided-lessons"
            className="mb-2 text-xs font-semibold tracking-wider text-zinc-700 uppercase dark:text-zinc-300"
          >
            Guided Git lessons
          </h2>
          <ul className="space-y-1">
            {lessons.map((lesson) => (
              <li key={lesson.id}>
                <button
                  type="button"
                  onClick={() => selectLesson(lesson.id)}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-left text-xs font-semibold text-zinc-700 transition hover:bg-orange-50 hover:text-orange-700 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-300 dark:hover:bg-orange-950/20 dark:hover:text-orange-400"
                >
                  {lesson.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }

  const lesson = lessons.find((l) => l.id === currentLessonId);
  if (!lesson) return null;

  const step = lesson.steps[currentStepIndex];
  if (!step) return null;

  const isLastStep = currentStepIndex === lesson.steps.length - 1;

  const renderMarkdown = (text: string) => {
    return text.split("\n\n").map((para, i) => {
      if (para.startsWith("- ") || para.startsWith("* ")) {
        return (
          <ul
            key={i}
            className="my-2 list-inside list-disc space-y-1.5 text-sm text-zinc-600 dark:text-zinc-300"
          >
            {para.split("\n").map((line, j) => {
              const cleaned = line.replace(/^[-*]\s+/, "");
              return (
                <li
                  key={j}
                  dangerouslySetInnerHTML={{
                    __html: parseInlineStyles(cleaned),
                  }}
                />
              );
            })}
          </ul>
        );
      }

      return (
        <p
          key={i}
          className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-300"
          dangerouslySetInnerHTML={{ __html: parseInlineStyles(para) }}
        />
      );
    });
  };

  return (
    <div className="flex h-full flex-col justify-between overflow-x-hidden border-r border-zinc-200 bg-zinc-50 p-6 text-zinc-600 transition-colors duration-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
      {/* Keyed so that every step opens scrolled to the top. */}
      <div
        key={`${currentLessonId}-${currentStepIndex}`}
        className="space-y-5 overflow-x-hidden overflow-y-auto pr-1"
      >
        <div className="flex items-center justify-between">
          <span className="rounded border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-700 dark:border-orange-500/20 dark:bg-orange-500/10 dark:text-orange-400">
            {lesson.category}
          </span>
          <span className="text-xs font-medium text-zinc-500">
            Step {currentStepIndex + 1} of {lesson.steps.length}
          </span>
        </div>

        <div>
          <h1 className="text-base font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
            {lesson.title}
          </h1>
          <h2 className="mt-1 text-xl font-extrabold text-zinc-800 dark:text-white">
            {step.title}
          </h2>
        </div>

        <div className="space-y-3 pt-2" onClick={handleTextClick}>
          {renderMarkdown(step.explanation)}
        </div>

        {step.objective && (
          <div
            className={`mt-5 rounded-xl border p-4 transition-all duration-300 ${
              isObjectiveSolved ?
                "border-emerald-500/30 bg-emerald-50 shadow-md shadow-emerald-500/5 dark:bg-emerald-950/15"
              : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/40"
            }`}
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                <Target className="size-4 text-orange-500" />
                <span>Target Objective</span>
              </div>
              {isObjectiveSolved ?
                <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle className="size-3.5" /> Solved
                </span>
              : <span className="text-xs font-medium text-amber-500">
                  Pending
                </span>
              }
            </div>
            <p
              className={`text-sm ${isObjectiveSolved ? "text-emerald-700 line-through opacity-85 dark:text-emerald-300" : "text-zinc-800 dark:text-zinc-100"}`}
            >
              {step.objective.description}
            </p>

            {!isObjectiveSolved &&
              step.commandPreset &&
              (() => {
                const templates =
                  Array.isArray(step.commandPreset) ?
                    step.commandPreset
                  : [step.commandPreset];
                const commands = templates.map((cmd) =>
                  resolveCommandTemplate(cmd, gitState),
                );
                const doneFlags = getCommandDoneFlags(
                  templates,
                  stepCommandLog,
                );
                const doneCount = doneFlags.filter(Boolean).length;
                return (
                  <div className="mt-3 space-y-1.5">
                    {commands.length > 1 && (
                      <p className="text-xxs font-semibold text-zinc-500 dark:text-zinc-400">
                        This step needs {commands.length} commands, in order.{" "}
                        {doneCount} of {commands.length} done:
                      </p>
                    )}
                    {commands.map((cmd, idx) => {
                      const isDone = doneFlags[idx];
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => fillTerminal(cmd)}
                          className={`flex w-full cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition active:scale-95 ${
                            isDone ?
                              "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/25 dark:bg-emerald-950/20 dark:text-emerald-400 dark:hover:bg-emerald-950/35"
                            : "border-zinc-200 bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                          }`}
                        >
                          {isDone ?
                            <Check className="size-3 shrink-0 text-emerald-700 dark:text-emerald-400" />
                          : <Play className="size-3 shrink-0 text-orange-500" />
                          }
                          <span
                            className={`truncate font-mono ${isDone ? "line-through opacity-70" : ""}`}
                          >
                            {cmd}
                          </span>
                          {commands.length > 1 && (
                            <span
                              className={`ml-auto shrink-0 rounded px-1.5 py-0.5 text-xxs font-bold ${
                                isDone ?
                                  "bg-emerald-200/60 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
                                : "bg-zinc-200 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400"
                              }`}
                            >
                              {idx + 1}/{commands.length}
                            </span>
                          )}
                        </button>
                      );
                    })}
                    {doneCount === commands.length && (
                      <p
                        role="status"
                        className="text-xs text-amber-700 dark:text-amber-400"
                      >
                        The commands ran, but the goal isn&apos;t met yet. The
                        repository was probably in a different state than this
                        step expects. Restart the step to try again.
                      </p>
                    )}
                  </div>
                );
              })()}
            <button
              type="button"
              onClick={restartStep}
              title="Put the repository back to how this step begins"
              className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-zinc-500 transition-colors hover:text-orange-700 dark:text-zinc-400 dark:hover:text-orange-400"
            >
              <RotateCcw className="size-3" />
              Restart this step
            </button>
          </div>
        )}

        {step.quiz && (
          <div
            className={`mt-5 rounded-xl border p-4 shadow-sm transition-all duration-300 ${
              isObjectiveSolved ?
                "border-emerald-500/30 bg-emerald-50 shadow-md shadow-emerald-500/5 dark:bg-emerald-950/15"
              : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/40"
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                <Target className="size-4 text-orange-500" />
                <span>Quiz Objective</span>
              </div>
              {isObjectiveSolved ?
                <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle className="size-3.5" /> Solved
                </span>
              : <span className="text-xs font-medium text-amber-500">
                  Pending
                </span>
              }
            </div>
            <h3 className="mb-3 text-sm font-bold text-zinc-800 dark:text-zinc-100">
              {step.quiz.question}
            </h3>
            <div className="space-y-2">
              {step.quiz.options.map((opt, idx) => {
                const isSelected = quizAnsweredIdx === idx;
                const isCorrect = step.quiz!.answerIdx === idx;
                const isSolved = quizAnsweredIdx === step.quiz!.answerIdx;

                let btnStyle =
                  "border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:bg-zinc-800 dark:text-zinc-300 cursor-pointer";
                if (isSolved && isCorrect) {
                  btnStyle =
                    "border-emerald-500/30 bg-emerald-50 text-emerald-700 font-medium dark:bg-emerald-950/25 dark:text-emerald-400";
                } else if (isSelected && !isCorrect) {
                  btnStyle =
                    "border-rose-500/30 bg-rose-50 text-rose-700 dark:bg-rose-950/25 dark:text-rose-400";
                } else if (isSolved) {
                  btnStyle =
                    "border-zinc-100 bg-zinc-50 text-zinc-400 opacity-60 dark:border-zinc-800/60 dark:bg-zinc-900/20 dark:text-zinc-400 cursor-not-allowed";
                }

                return (
                  <button
                    key={idx}
                    disabled={isSolved}
                    onClick={() => answerQuiz(idx)}
                    className={`w-full rounded-lg border p-3 text-left text-xs transition-all duration-150 ${btnStyle}`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {quizAnsweredIdx !== null && (
              <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-100 p-3 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                <span className="mb-1 block font-bold text-zinc-800 dark:text-zinc-200">
                  {quizAnsweredIdx === step.quiz.answerIdx ?
                    "✓ Correct!"
                  : "✗ Incorrect"}
                </span>
                {step.quiz.explanation}
              </div>
            )}
          </div>
        )}
      </div>
      {(() => {
        const isBackDisabled = currentStepIndex === 0;
        const isNextClickable =
          isObjectiveSolved ||
          currentStepIndex < furthestStepIndex ||
          (step.objective === undefined && step.quiz === undefined);

        const backBtnClass =
          isBackDisabled ?
            "border border-zinc-200 bg-zinc-50 text-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 opacity-40 cursor-not-allowed"
          : "border border-orange-500/20 bg-orange-500/5 text-orange-700 hover:bg-orange-500/10 active:scale-95 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-400 dark:hover:bg-orange-500/20 cursor-pointer";

        const nextBtnText =
          isLastStep ?
            currentLessonId === "stash" ?
              "Finish Playground"
            : "Next Lesson"
          : "Next";

        const nextBtnClass =
          isNextClickable ?
            isLastStep ?
              "bg-linear-to-r from-emerald-500 to-teal-600 text-white font-bold hover:from-emerald-600 hover:to-teal-700 hover:shadow-lg hover:shadow-emerald-500/20 transition-all duration-200 active:scale-98 cursor-pointer"
            : isObjectiveSolved ?
              "bg-linear-to-r from-orange-500 to-rose-600 text-white font-bold hover:from-orange-600 hover:to-rose-700 hover:shadow-lg hover:shadow-orange-500/20 transition-all duration-200 active:scale-98 cursor-pointer"
            : "bg-orange-700 text-white font-bold hover:bg-orange-800 transition-all duration-200 active:scale-98 shadow-md shadow-orange-500/15 cursor-pointer"
          : "border border-zinc-200 bg-zinc-100 text-zinc-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400 cursor-not-allowed opacity-50";

        return (
          <div className="mt-4 flex items-center justify-between border-t border-zinc-200 pt-4 dark:border-zinc-800/80">
            <button
              disabled={isBackDisabled}
              onClick={prevStep}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-all duration-200 ${backBtnClass}`}
            >
              <ArrowLeft className="size-4" />
              <span>Back</span>
            </button>

            <div className="flex gap-1.5">
              {lesson.steps.map((_, i) => (
                <div
                  key={i}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    i === currentStepIndex ? "w-4 bg-orange-500"
                    : i < currentStepIndex ? "w-1.5 bg-emerald-500"
                    : "w-1.5 bg-zinc-300 dark:bg-zinc-700"
                  }`}
                />
              ))}
            </div>

            <button
              disabled={!isNextClickable}
              onClick={nextStep}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-4 py-1 text-xs font-semibold transition-all duration-200 ${nextBtnClass}`}
            >
              <span>{nextBtnText}</span>
              <ArrowRight className="size-4" />
            </button>
          </div>
        );
      })()}
    </div>
  );
}
