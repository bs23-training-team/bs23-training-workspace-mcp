import { describe, expect, it } from "vitest";
import { emptyIntake, toIntake } from "@/features/assessment/intake-adapter";

const base = {
  ...emptyIntake(),
  level: "Currently learning",
  workTypes: ["Web Development"],
  roles: ["Backend"],
  skills: ["SQL"],
  perSkill: { SQL: { ability: "Understand the basics", duration: "Less than 1 month", lastUsed: "Have studied it but never used it" } },
  projectKind: "Completed independent projects",
  projectDescription: "A small shop",
  contribution: "I built the API",
};

describe("toIntake", () => {
  it("sends the skills typed under Other for Q9 in their own field, not inside the q9 text", () => {
    const intake = toIntake({ ...base, contributionSkills: ["SQL", "Other"], otherProjectSkills: "  Kafka, Redis  " });
    expect(intake.q9Other).toBe("Kafka, Redis");
    expect(intake.q9).toBe("I built the API\nA small shop\nSQL");
    expect(intake.q9).not.toContain("Kafka");
  });

  it("leaves q9Other out when Other is not chosen, even if text is left in the box", () => {
    expect(toIntake({ ...base, contributionSkills: ["SQL"], otherProjectSkills: "Kafka" }).q9Other).toBeUndefined();
  });

  it("leaves q9Other out when the box is empty", () => {
    expect(toIntake({ ...base, contributionSkills: ["Other"], otherProjectSkills: "   " }).q9Other).toBeUndefined();
  });

  it("keeps the other Other answers as before", () => {
    const intake = toIntake({
      ...base,
      workTypes: ["Other"], otherWork: " Robotics ",
      roles: ["Other"], otherRole: " Platform engineer ",
      skills: ["Other"], otherSkills: " Rust, Zig ",
      perSkill: { Other: base.perSkill.SQL },
      contributionSkills: [],
    });
    expect(intake).toMatchObject({ q2Other: "Robotics", q3Other: "Platform engineer", q4Other: "Rust, Zig" });
  });
});
