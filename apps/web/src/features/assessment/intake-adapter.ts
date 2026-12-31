import type { IntakeAnswers } from "./intake-options";
import type { Intake } from "./api";

export type IntakeFormAnswers = IntakeAnswers & {
  otherWork: string;
  otherRole: string;
  otherSkills: string;
  otherProjectSkills: string;
};

export function emptyIntake(): IntakeFormAnswers {
  return {
    level: "", workTypes: [], roles: [], rolesNotSure: false, skills: [], noSkills: false,
    perSkill: {}, otherSkills: "", projectKind: "", projectDescription: "", contribution: "", contributionSkills: [],
    contributionNA: false, lessConfident: [], lessConfidentNotSure: false, lessConfidentNotes: "",
    otherWork: "", otherRole: "", otherProjectSkills: "",
  };
}

export function toIntake(value: IntakeFormAnswers): Intake {
  return {
    q1: value.level,
    q2: value.workTypes,
    q2Other: value.workTypes.includes("Other") ? value.otherWork.trim() : undefined,
    q3: value.rolesNotSure ? ["Not sure yet"] : value.roles,
    q3Other: !value.rolesNotSure && value.roles.includes("Other") ? value.otherRole.trim() : undefined,
    q4: value.noSkills ? ["I have not learned any of these yet"] : value.skills,
    q4Other: !value.noSkills && value.skills.includes("Other") ? value.otherSkills.trim() : undefined,
    // Display labels include commas that the API's Q6 and Q7 enum strings omit.
    skillAnswers: Object.fromEntries(Object.entries(value.perSkill).map(([skill, answer]) => [
      skill, { q5: answer.ability, q6: answer.duration.replace(",", ""), q7: answer.lastUsed.replace(",", "") },
    ])),
    q8: value.projectKind ? [value.projectKind] : [],
    // The form collects project details separately but the API stores Q9 as one text answer.
    // The skills typed under "Other" go in their own field, so the server can use them as names.
    q9: [value.contribution.trim(), value.projectDescription.trim(), value.contributionSkills
      .filter((skill) => skill !== "Other").join(", ")].filter(Boolean).join("\n"),
    q9Other: value.contributionSkills.includes("Other") ? value.otherProjectSkills.trim() || undefined : undefined,
    q10: value.lessConfidentNotSure ? "Not sure yet" : {
      skills: value.lessConfident,
      details: value.lessConfidentNotes.trim() || undefined,
    },
  };
}
