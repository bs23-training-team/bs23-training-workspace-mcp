import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SuggestedCourse } from "@bs23/contracts";
import { SuggestedRowView, type SuggestedRowProps } from "@/features/course-roadmap/components/SuggestedRowView";

const noop = () => undefined;
const trainees = [
  { userId: "U1", name: "Ann Rahman", assigned: false },
  { userId: "U2", name: "Bob Khan", assigned: false },
  { userId: "U3", name: "Cara Das", assigned: true },
];
const item = (patch: Partial<SuggestedCourse>): SuggestedCourse => ({
  key: "react basics", title: "React Basics", skill: "React", priority: "HIGH", trainees, state: "PROPOSAL", canAssign: false, ...patch,
});
const render = (course: SuggestedCourse, patch: Partial<SuggestedRowProps> = {}) =>
  renderToStaticMarkup(
    <table>
      <tbody>
        <SuggestedRowView
          item={course} expanded={false} selected={["U1", "U2"]} dueDate="" assigning={false} starting={false}
          onGenerate={noop} onToggle={noop} onToggleTrainee={noop} onDueDate={noop} onAssign={noop} onDismiss={noop} {...patch}
        />
      </tbody>
    </table>,
  );

describe("SuggestedRowView", () => {
  it("shows the course, the trainee count with the skill, and the priority", () => {
    const html = render(item({}));
    expect(html).toContain("React Basics");
    expect(html).toContain("3 trainees · React");
    expect(html).toContain("High");
  });

  it("a proposal has a Generate button and no Assign button", () => {
    const html = render(item({}));
    expect(html).toContain("Proposal");
    expect(html).toContain("Generate");
    expect(html).not.toContain("Assign to");
  });

  it("a course being written shows the lessons written, and no button", () => {
    const html = render(item({ state: "WRITING", progress: { lessonsReady: 12, lessonsTotal: 20, draftStatus: "WRITING" } }));
    expect(html).toContain("Writing");
    expect(html).toContain("12 of 20 lessons");
    expect(html).not.toContain("Generate");
    expect(html).not.toContain("Assign to");
  });

  it("a ready course shows Assign to the trainees who do not have it, and a link to open it", () => {
    const html = render(item({ state: "READY", canAssign: true, courseId: "c1" }));
    expect(html).toContain("Ready");
    expect(html).toContain("Assign to 2 trainees");
    expect(html).toContain('href="/pm/courses/c1"');
    expect(html).toContain("Open course");
  });

  it("a course without a written final assessment is In catalog: a note, a link, and no Assign button", () => {
    const html = render(item({ state: "READY", canAssign: false, courseId: "c1" }), { expanded: true });
    expect(html).toContain("In catalog");
    expect(html).toContain("final assessment is not written yet");
    expect(html).toContain("Open course");
    expect(html).not.toContain("Assign to");
    expect(html).not.toContain("Due date");
  });

  it("an assigned course shows Assigned and a link to open it, with no Assign button", () => {
    const html = render(item({ state: "ASSIGNED", courseId: "c1", trainees: trainees.map((t) => ({ ...t, assigned: true })) }));
    expect(html).toContain("Assigned");
    expect(html).toContain("Open course");
    expect(html).not.toContain("Assign to");
  });

  it("the open panel shows a chip per trainee, the selected ones pressed, assigned ones disabled, and the count on the button", () => {
    const html = render(item({ state: "READY", canAssign: true, courseId: "c1" }), { expanded: true, selected: ["U1"] });
    expect(html).toContain("Ann Rahman");
    expect(html).toContain("Cara Das (assigned)");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(1);
    expect(html).toContain("Due date (optional)");
    expect(html).toContain("Assign to 1 trainee");
  });

  it("disables the panel button when nobody is selected", () => {
    const html = render(item({ state: "READY", canAssign: true, courseId: "c1" }), { expanded: true, selected: [] });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Assign to 0 trainees/);
  });

  it("shows the inline result message and no toast markup", () => {
    const html = render(item({ state: "ASSIGNED", courseId: "c1" }), { message: "Assigned to 2 trainees." });
    expect(html).toContain("Assigned to 2 trainees.");
    expect(html).toContain('role="status"');
  });

  it("a proposal and a ready course can be dismissed; one being written or already assigned cannot", () => {
    expect(render(item({}))).toContain("Dismiss");
    expect(render(item({ state: "READY", canAssign: true, courseId: "c1" }))).toContain("Dismiss");
    expect(render(item({ state: "WRITING", draftId: "d1", progress: { lessonsReady: 1, lessonsTotal: 4, draftStatus: "WRITING" } }))).not.toContain("Dismiss");
    expect(render(item({ state: "ASSIGNED", courseId: "c1" }))).not.toContain("Dismiss");
  });

  it("shows the error of a failed action in the Action cell of a proposal, and nothing without one", () => {
    expect(render(item({}), { error: "Could not dismiss the course." })).toContain("Could not dismiss the course.");
    expect(render(item({}), { error: "Could not dismiss the course." })).toContain('role="alert"');
    expect(render(item({}))).not.toContain('role="alert"');
    expect(render(item({}), { error: "" })).not.toContain('role="alert"');
  });

  it("shows the error once when the assign panel is open", () => {
    const html = render(item({ state: "READY", canAssign: true, courseId: "c1" }), { expanded: true, error: "Could not assign." });
    expect(html.split("Could not assign.").length - 1).toBe(1);
  });
});
