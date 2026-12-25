import { describe, expect, it } from "vitest";

import { terminalLineToHtml } from "@/lib/terminal-html";

describe("terminalLineToHtml", () => {
  it("escapes HTML in terminal output", () => {
    expect(terminalLineToHtml("<img src=x onerror=alert(1)> &lt;")).toBe(
      "&lt;img src=x onerror=alert(1)&gt; &amp;lt;",
    );
  });

  it("keeps ANSI colours while escaping the coloured text", () => {
    const html = terminalLineToHtml("\t\u001b[31m<b>.html\u001b[m");
    expect(html).toMatch(
      /^(&nbsp;){4}<span class="text-rose-700[^"]*">&lt;b&gt;\.html<\/span>$/,
    );
  });
});
