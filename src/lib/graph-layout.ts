import type { GitCommit, GitState } from "@/types/git";

import { getHeadCommitId } from "@/lib/git-engine";

const COLUMN_WIDTH = 170;
const LANE_GAP = 76;
const LABEL_HEIGHT = 26;
const PADDING = 40;

export interface GraphNode {
  commit: GitCommit;
  x: number;
  y: number;
  lane: number;
  isHead: boolean;
  /** False once no branch or HEAD can reach the commit (after a reset or rebase). */
  isReachable: boolean;
  labels: { name: string; isCurrent: boolean; isDetachedHead: boolean }[];
}

/** Place commits left to right in creation order, one lane per line of work. */
export function layoutGraph(state: GitState): {
  nodes: GraphNode[];
  width: number;
  height: number;
} {
  const commits = Object.values(state.commits);
  const headId = getHeadCommitId(state);
  const branches = Object.values(state.branches);
  // `main` (or the oldest branch) claims the top lane, so it stays a straight line.
  const ordered = [...branches].sort(
    (a, b) => Number(b.name === "main") - Number(a.name === "main"),
  );

  const lanes = new Map<string, number>();
  let laneCount = 0;
  const claimLane = (tip: string | undefined) => {
    let id = tip;
    if (!id || !state.commits[id] || lanes.has(id)) return;
    const lane = laneCount++;
    while (id && state.commits[id] && !lanes.has(id)) {
      lanes.set(id, lane);
      id = state.commits[id]!.parentIds[0];
    }
  };
  ordered.forEach((branch) => claimLane(branch.commitId));
  claimLane(headId);

  const reachable = new Set<string>();
  const queue = [headId, ...branches.map((branch) => branch.commitId)];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (!state.commits[id] || reachable.has(id)) continue;
    reachable.add(id);
    queue.push(...state.commits[id]!.parentIds);
  }
  // Newest first, so a chain of abandoned or merged commits shares one lane.
  [...commits].reverse().forEach((commit) => claimLane(commit.id));

  const labelsOf = (id: string) => [
    ...(!state.currentBranch && id === headId ?
      [{ name: "HEAD (detached)", isCurrent: true, isDetachedHead: true }]
    : []),
    ...branches
      .filter((branch) => branch.commitId === id)
      .map(({ name }) => ({
        name,
        isCurrent: name === state.currentBranch,
        isDetachedHead: false,
      })),
  ];

  const rowsPerLane = Array.from({ length: laneCount }, () => 0);
  const labels = new Map(commits.map(({ id }) => [id, labelsOf(id)]));
  for (const { id } of commits) {
    const lane = lanes.get(id)!;
    rowsPerLane[lane] = Math.max(rowsPerLane[lane]!, labels.get(id)!.length);
  }
  const laneY: number[] = [];
  let y = PADDING - 10;
  for (const rows of rowsPerLane) {
    y += rows * LABEL_HEIGHT;
    laneY.push(y);
    y += LANE_GAP;
  }

  return {
    nodes: commits.map((commit, index) => ({
      commit,
      x: PADDING + 24 + index * COLUMN_WIDTH,
      y: laneY[lanes.get(commit.id)!]!,
      lane: lanes.get(commit.id)!,
      isHead: commit.id === headId,
      isReachable: reachable.has(commit.id),
      labels: labels.get(commit.id)!,
    })),
    width: PADDING * 2 + commits.length * COLUMN_WIDTH,
    height: y,
  };
}
