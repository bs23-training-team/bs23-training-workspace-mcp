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

  const trainee = (patch: object) => ({ ...course, ...patch }) as unknown as Course;
  const pastUnfinished = { dueDate: "2000-01-01", finalAssessment: { state: "READY", assessmentId: null, score: null } };

  it("a trainee card shows the due date, and Overdue in red for a past date on an unfinished course", () => {
    const future = renderToStaticMarkup(<CourseCard course={trainee({ dueDate: "2099-01-31" })} basePath="/trainee/roadmap" mode="user" />);
    expect(future).toContain("Due 31 Jan 2099");
    expect(future).not.toContain("Overdue");
    const late = renderToStaticMarkup(<CourseCard course={trainee(pastUnfinished)} basePath="/trainee/roadmap" mode="user" />);
    expect(late).toContain("Overdue · was due 1 Jan 2000");
    expect(late).toContain("text-red-700");
  });

  it("a past date on a submitted course is not overdue", () => {
    const done = trainee({ dueDate: "2000-01-01", finalAssessment: { state: "SUBMITTED", assessmentId: "a1", score: null } });
    const html = renderToStaticMarkup(<CourseCard course={done} basePath="/trainee/roadmap" mode="user" />);
    expect(html).toContain("Due 1 Jan 2000");
    expect(html).not.toContain("Overdue");
  });

  it("shows nothing without a due date, for a bad date, and never in the PM card", () => {
    expect(renderToStaticMarkup(<CourseCard course={trainee({ dueDate: null })} basePath="/trainee/roadmap" mode="user" />)).not.toMatch(/Due |Overdue/);
    expect(renderToStaticMarkup(<CourseCard course={trainee({ dueDate: "31/01/2099" })} basePath="/trainee/roadmap" mode="user" />)).not.toMatch(/Due |Overdue/);
    expect(renderToStaticMarkup(<CourseCard course={trainee(pastUnfinished)} basePath="/pm/courses" mode="pm" />)).not.toMatch(/Due |Overdue/);
    expect(renderToStaticMarkup(<CourseCard course={trainee(pastUnfinished)} basePath="/pm/courses" />)).not.toMatch(/Due |Overdue/);
  });
});
