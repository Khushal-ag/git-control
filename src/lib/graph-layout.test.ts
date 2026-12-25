import { describe, expect, it } from "vitest";

import { executeGitCommand } from "@/lib/git-engine";
import { layoutGraph } from "@/lib/graph-layout";
import { createLessonState } from "@/lib/lessons";

const layout = (...commands: string[]) =>
  layoutGraph(
    commands.reduce(
      (state, command) => executeGitCommand(command, state).nextState,
      createLessonState("merging"),
    ),
  );

describe("layoutGraph", () => {
  it("keeps main in the top lane and other work below it", () => {
    const { nodes } = layout(
      "git switch -c dev",
      "git commit --allow-empty -m dev1",
      "git switch main",
      "git commit --allow-empty -m main1",
    );
    expect(nodes.map((node) => node.lane)).toEqual([0, 1, 0]);
    expect(nodes[1]!.y).toBeGreaterThan(nodes[0]!.y);
  });

  it("marks commits dropped by a reset as unreachable", () => {
    const { nodes } = layout(
      "git commit --allow-empty -m lost",
      "git reset --hard HEAD~1",
    );
    expect(nodes.map((node) => node.isReachable)).toEqual([true, false]);
  });
});
