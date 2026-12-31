import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssigneeChips } from "@/features/course-roadmap/components/AssigneeChips";

const noop = () => undefined;
const assignees = [
  { userId: "BS1", name: "Ann Rahman", assignedAt: "2026-12-01T00:00:00.000Z", dueDate: "2026-12-22" },
  { userId: "BS2", name: "Bob Khan", assignedAt: "2026-12-01T00:00:00.000Z", dueDate: null },
];

describe("AssigneeChips", () => {
  it("shows the due date next to a trainee who has one, and nothing for one who has none", () => {
    const html = renderToStaticMarkup(<AssigneeChips assignees={assignees} busy={false} onRemove={noop} />);
    expect(html).toContain("Ann Rahman (BS1)");
    expect(html.split("Due 22 Dec 2026").length - 1).toBe(1);
    expect(html).toContain("Bob Khan (BS2)");
    expect(html.split("Due ").length - 1).toBe(1);
    expect(html).not.toContain("Overdue");
  });
});
