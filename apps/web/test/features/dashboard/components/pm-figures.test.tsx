import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PmDashboardResponse } from "@bs23/contracts";
import { PmFigures } from "@/features/dashboard/components/pm-figures";

const dashboard: PmDashboardResponse = {
  today: "2026-12-07",
  isHoliday: false,
  users: { total: 12, active: 9, inactive: 3 },
  sectors: [{ sector: "backend", count: 9 }],
  attendance: { present: 5, late: 1, wfh: 2, absent: 1, leave: 0, notSynced: 0, workdays: 9, rate: 89 },
  topPerformers: [],
  courses: { active: 4, completed: 2 },
  sprint: { done: 6, notDone: 3, eligible: 9 },
};

describe("PmFigures", () => {
  const html = renderToStaticMarkup(<PmFigures d={dashboard} />);
  const operations = html.slice(html.indexOf("Operations Summary"));

  it("shows the Users row inside Operations Summary, above today's attendance, with the same numbers", () => {
    const users = operations.indexOf(">Users<");
    expect(users).toBeGreaterThan(-1);
    expect(users).toBeLessThan(operations.indexOf(">Today&#x27;s attendance<"));
    expect(operations).toMatch(/>12<\/p><p[^>]*>Total users/);
    expect(operations).toMatch(/>9<\/p><p[^>]*>Active users/);
    expect(operations).toMatch(/>3<\/p><p[^>]*>Inactive users/);
  });

  it("no longer shows exam figures, the separate user cards, Pending Requested Courses or Sector Growth Analytics", () => {
    for (const gone of ["Total Users", "Active Users", "Inactive Users", "Pending Requested Courses", "Sector Growth Analytics"]) {
      expect(html).not.toContain(gone);
    }
    expect(html).toContain("Skill Analysis Summary");
  });

  it("shows no exam figures in Course Analysis Summary", () => {
    const course = html.slice(html.indexOf("Course Analysis Summary"));
    expect(course).toContain("Course completion");
    expect(course).toContain("Daily sprint progress");
    expect(course).not.toContain("Exam");
    expect(course).not.toContain("Overdue");
  });
});
