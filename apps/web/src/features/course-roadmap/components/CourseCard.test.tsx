import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Course } from "../types";
import { CourseCard } from "./CourseCard";

const course = { id: "c1", title: "React Basics", description: "d", targetSkills: [], isApproved: false, assigneeCount: 0 } as unknown as Course;

describe("CourseCard", () => {
  it("shows no Awaiting approval badge by default", () => {
    const html = renderToStaticMarkup(<CourseCard course={course} basePath="/pm/courses" />);
    expect(html).toContain("React Basics");
    expect(html).not.toContain("Awaiting approval");
    expect(html).not.toContain("Approved");
  });

  it("still shows the badge when asked to", () => {
    expect(renderToStaticMarkup(<CourseCard course={course} basePath="/pm/courses" showApproval />)).toContain("Awaiting approval");
  });
});
