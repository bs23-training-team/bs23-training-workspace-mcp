import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LessonMarkdown } from "@/features/course-roadmap/components/LessonMarkdown";

const render = (markdown: string) => renderToStaticMarkup(<LessonMarkdown markdown={markdown} />);

describe("LessonMarkdown headings", () => {
  it.each([1, 2, 3, 4])("an h%i keeps its text inside the heading", (level) => {
    const html = render(`${"#".repeat(level)} Hooks and state`);
    expect(html).toMatch(new RegExp(`<h${level}[^>]*>Hooks and state</h${level}>`));
  });

  it("keeps inline formatting inside a heading", () => {
    expect(render("## Use `useState` **well**")).toMatch(/<h2[^>]*>Use <code[^>]*>useState<\/code> <strong[^>]*>well<\/strong><\/h2>/);
  });

  it("keeps the heading look (classes)", () => {
    expect(render("# Title")).toContain("border-b border-line pb-2 text-xl font-semibold");
  });

  it("never renders an empty heading for a heading with text", () => {
    expect(render("# A\n\n## B\n\n### C\n\n#### D")).not.toMatch(/<h[1-4][^>]*><\/h[1-4]>/);
  });
});
