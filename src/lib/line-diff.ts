const CONTEXT_LINES = 3;

/** Unified diff body for one file; `undefined` means the file does not exist on that side. */
export function diffFile(
  path: string,
  before: string | undefined,
  after: string | undefined,
): string[] {
  if (before === after) return [];
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];

  // shortcut: O(n*m) table, switch to Myers if files ever exceed a few thousand lines.
  const common = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] =
        a[i] === b[j] ?
          common[i + 1]![j + 1]! + 1
        : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }

  const lines: { mark: " " | "-" | "+"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ mark: " ", text: a[i]! });
      i++;
      j++;
    } else if (
      i < a.length &&
      (j >= b.length || common[i + 1]![j]! >= common[i]![j + 1]!)
    ) {
      lines.push({ mark: "-", text: a[i++]! });
    } else {
      lines.push({ mark: "+", text: b[j++]! });
    }
  }

  const output = [`diff --git a/${path} b/${path}`];
  if (before === undefined) output.push("new file");
  if (after === undefined) output.push("deleted file");
  output.push(
    before === undefined ? "--- /dev/null" : `--- a/${path}`,
    after === undefined ? "+++ /dev/null" : `+++ b/${path}`,
  );

  const isNearChange = (index: number) =>
    lines
      .slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1)
      .some((line) => line.mark !== " ");

  let oldLine = 1;
  let newLine = 1;
  let index = 0;
  while (index < lines.length) {
    if (!isNearChange(index)) {
      oldLine++;
      newLine++;
      index++;
      continue;
    }
    const hunk: string[] = [];
    const oldStart = oldLine;
    const newStart = newLine;
    for (; index < lines.length && isNearChange(index); index++) {
      const { mark, text } = lines[index]!;
      if (mark !== "+") oldLine++;
      if (mark !== "-") newLine++;
      const colour =
        mark === "+" ? "\u001b[32m"
        : mark === "-" ? "\u001b[31m"
        : "";
      hunk.push(`${colour}${mark}${text}${colour && "\u001b[m"}`);
    }
    const range = (start: number, end: number) =>
      `${end === start ? start - 1 : start},${end - start}`;
    output.push(
      `\u001b[34m@@ -${range(oldStart, oldLine)} +${range(newStart, newLine)} @@\u001b[m`,
      ...hunk,
    );
  }
  return output;
}
