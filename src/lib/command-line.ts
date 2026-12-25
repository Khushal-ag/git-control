export interface ParsedCommand {
  words: string[];
  redirect?: { path: string; append: boolean };
  /** A literal `<commit-hash>`-style placeholder the learner forgot to replace. */
  placeholder?: string;
  error?: string;
}

/** Split a line on unquoted `&&` and `;`, keeping which operator came before each part. */
export function splitCommands(
  line: string,
): { command: string; afterAnd: boolean }[] {
  const parts: { command: string; afterAnd: boolean }[] = [];
  let current = "";
  let quote = "";
  let afterAnd = false;

  const push = (nextAfterAnd: boolean) => {
    if (current.trim()) parts.push({ command: current.trim(), afterAnd });
    current = "";
    afterAnd = nextAfterAnd;
  };

  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === "\\" && quote !== "'") {
      current += char + (line[++i] ?? "");
    } else if (quote) {
      if (char === quote) quote = "";
      current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === "&" && line[i + 1] === "&") {
      i++;
      push(true);
    } else if (char === ";") {
      push(false);
    } else {
      current += char;
    }
  }
  push(false);
  return parts;
}

/** Shell-style word splitting: quotes, backslashes and `>` / `>>` redirection. */
export function parseCommand(command: string): ParsedCommand {
  const words: string[] = [];
  let word: string | null = null;
  let quote = "";
  let placeholder: string | undefined;
  let append: boolean | null = null;
  let redirect: ParsedCommand["redirect"];

  const endWord = () => {
    if (word === null) return;
    if (append !== null && !redirect) redirect = { path: word, append };
    else words.push(word);
    word = null;
  };

  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;
    const next = command[i + 1];

    if (quote) {
      if (char === quote) quote = "";
      else if (char === "\\" && quote === '"' && next && '"\\$`'.includes(next))
        word += command[++i]!;
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
    } else if (char === "\\" && next) {
      word = (word ?? "") + next;
      i++;
    } else if (/\s/.test(char)) {
      endWord();
    } else if (char === "<" && /^<[\w-]+>/.test(command.slice(i))) {
      placeholder = command.slice(i).match(/^<[\w-]+>/)![0];
      word = (word ?? "") + placeholder;
      i += placeholder.length - 1;
    } else if (char === ">") {
      endWord();
      if (append !== null)
        return { words, error: "bash: only one redirect is supported" };
      append = next === ">";
      if (append) i++;
    } else if (char === "|") {
      return {
        words,
        error: "Pipes (|) are not simulated. Run one command at a time.",
      };
    } else {
      word = (word ?? "") + char;
    }
  }

  if (quote) return { words, error: `bash: missing closing ${quote} quote` };
  endWord();
  if (append !== null && !redirect)
    return { words, error: "bash: syntax error: expected a file name after >" };
  return { words, redirect, placeholder };
}

/** Quote a file name so the terminal reads it as one argument. */
export function quoteArg(value: string): string {
  // A leading dash would be read as an option.
  const safe = value.startsWith("-") ? `./${value}` : value;
  return /^[\w./-]+$/.test(safe) ? safe : (
      `"${safe.replace(/(["\\])/g, "\\$1")}"`
    );
}
