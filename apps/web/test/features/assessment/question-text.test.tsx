import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionText } from "@/features/assessment/components/question-text";
import { splitQuestionText } from "@/features/assessment/question-text";

const html = (text: string, className?: string) => renderToStaticMarkup(<QuestionText text={text} className={className} />);

describe("splitQuestionText", () => {
  it("leaves a text without a fence as one text part, untouched", () => {
    expect(splitQuestionText("What does SQL stand for?\nAnswer briefly.")).toEqual([{ kind: "text", value: "What does SQL stand for?\nAnswer briefly." }]);
    expect(splitQuestionText("")).toEqual([{ kind: "text", value: "" }]);
  });

  it("finds a block with text before and after it", () => {
    expect(splitQuestionText("What is printed?\n```\nconsole.log(1);\n```\nChoose one.")).toEqual([
      { kind: "text", value: "What is printed?" },
      { kind: "code", value: "console.log(1);", language: "" },
      { kind: "text", value: "Choose one." },
    ]);
  });

  it("reads the language name of a fence", () => {
    expect(splitQuestionText("```ts\nconst a: number = 1;\n```")).toEqual([{ kind: "code", value: "const a: number = 1;", language: "ts" }]);
    expect(splitQuestionText("```c++\nint x;\n```")[0]).toMatchObject({ language: "c++" });
  });

  it("finds several blocks", () => {
    const parts = splitQuestionText("A\n```js\none\n```\nB\n```python\ntwo\n```\nC");
    expect(parts.map((part) => part.kind)).toEqual(["text", "code", "text", "code", "text"]);
  });

  it("keeps the indentation and blank lines inside a block", () => {
    const parts = splitQuestionText("```js\nfunction f() {\n    if (x) {\n\n        return 1;\n    }\n}\n```");
    expect(parts).toEqual([{ kind: "code", value: "function f() {\n    if (x) {\n\n        return 1;\n    }\n}", language: "js" }]);
  });

  it("reads Windows line endings", () => {
    expect(splitQuestionText("Intro\r\n```js\r\nlet a = 1;\r\nlet b = 2;\r\n```\r\nEnd")).toEqual([
      { kind: "text", value: "Intro" },
      { kind: "code", value: "let a = 1;\nlet b = 2;", language: "js" },
      { kind: "text", value: "End" },
    ]);
  });

  it("keeps an unclosed fence as plain text", () => {
    const text = "Look at this:\n```js\nlet a = 1;";
    expect(splitQuestionText(text)).toEqual([{ kind: "text", value: text }]);
  });

  it("does not take a fence in the middle of a line as a block", () => {
    const text = "Use ```x``` to write code.";
    expect(splitQuestionText(text)).toEqual([{ kind: "text", value: text }]);
  });

  it("keeps a block that is not closed after a block that is", () => {
    const parts = splitQuestionText("```\na\n```\nThen:\n```\nb");
    expect(parts).toEqual([
      { kind: "code", value: "a", language: "" },
      { kind: "text", value: "Then:\n```\nb" },
    ]);
  });
});

describe("QuestionText", () => {
  it("shows an old question without a fence exactly as before", () => {
    expect(html("What is a join?\nExplain.")).toBe('<p class="whitespace-pre-wrap">What is a join?\nExplain.</p>');
    expect(html("Why?", "mt-2")).toBe('<p class="whitespace-pre-wrap mt-2">Why?</p>');
  });

  it("shows code in a monospace block that scrolls sideways and keeps its indentation", () => {
    const out = html("What is printed?\n```js\nfor (const a of b) {\n    run(a);\n}\n```");
    expect(out).toContain("<pre");
    expect(out).toContain("overflow-x-auto");
    expect(out).toContain('<code class="font-mono whitespace-pre">for (const a of b) {\n    run(a);\n}</code>');
    expect(out).toContain('data-language="js"');
    expect(out).toContain('<p class="whitespace-pre-wrap">What is printed?</p>');
  });

  it("shows several blocks", () => {
    const out = html("A\n```\none\n```\nB\n```\ntwo\n```");
    expect(out.match(/<pre/g)).toHaveLength(2);
    expect(out.match(/<p /g)).toHaveLength(2);
  });

  it("shows an unclosed fence as plain text with the backticks", () => {
    const out = html("Look:\n```js\nlet a = 1;");
    expect(out).not.toContain("<pre");
    expect(out).toContain("```js");
  });

  it("shows text that looks like HTML as plain text, inside and outside a block", () => {
    const attack = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const outside = html(`Read: ${attack}`);
    expect(outside).not.toContain("<img");
    expect(outside).not.toContain("<script");
    expect(outside).toContain("&lt;img src=x onerror=alert(1)&gt;");
    const inside = html(`Read:\n\`\`\`html\n${attack}\n\`\`\``);
    expect(inside).not.toContain("<img");
    expect(inside).not.toContain("<script");
    expect(inside).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("does not turn markdown into formatting", () => {
    const out = html("**bold** and _italic_ and [a link](http://x.test)");
    expect(out).not.toContain("<strong");
    expect(out).not.toContain("<a ");
    expect(out).toContain("**bold**");
  });
});
