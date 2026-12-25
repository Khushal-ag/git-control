import { escapeHtml } from "@/lib/utils";

/** Escapes a terminal line, then turns its ANSI colours into styled spans. */
export function terminalLineToHtml(line: string): string {
  /* eslint-disable-next-line no-control-regex */
  const redRegex = /\u001b\[31m([\s\S]*?)\u001b\[m/g;
  /* eslint-disable-next-line no-control-regex */
  const greenRegex = /\u001b\[32m([\s\S]*?)\u001b\[m/g;
  /* eslint-disable-next-line no-control-regex */
  const yellowRegex = /\u001b\[33m([\s\S]*?)\u001b\[m/g;
  /* eslint-disable-next-line no-control-regex */
  const blueRegex = /\u001b\[34m([\s\S]*?)\u001b\[m/g;

  return escapeHtml(line)
    .replace(/\t/g, "&nbsp;&nbsp;&nbsp;&nbsp;")
    .replace(
      redRegex,
      '<span class="text-rose-700 dark:text-rose-400 font-semibold">$1</span>',
    )
    .replace(
      greenRegex,
      '<span class="text-emerald-700 dark:text-emerald-400 font-semibold">$1</span>',
    )
    .replace(
      yellowRegex,
      '<span class="text-amber-700 dark:text-amber-400 font-bold">$1</span>',
    )
    .replace(
      blueRegex,
      '<span class="text-sky-600 dark:text-sky-400 font-semibold">$1</span>',
    );
}
