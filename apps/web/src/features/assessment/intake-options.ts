// Option lists and answer types of the skill-assessment intake form (step 1).

export const JOINING_ROLES = ["Frontend", "Backend", "Full Stack", "Software Engineer", "QA", "DevOps", "Other"];

export const TECHNOLOGIES = [
  "HTML & CSS",
  "JavaScript",
  "TypeScript",
  "React",
  "Next.js",
  "Node.js",
  "NestJS",
  "SQL",
  "PostgreSQL",
  "Git",
  "Docker",
  "Testing",
  "Other",
];

// Intake questions (step 1 of the skill assessment).
export const INTAKE_LEVELS = ["Complete beginner", "Currently learning", "Have completed personal projects", "Have internship experience", "Have professional work experience"];
export const INTAKE_WORK_TYPES = ["Web Development", "Mobile App Development", "Data and AI", "Infrastructure and Cloud", "Cybersecurity", "Design", "Other"];
export const INTAKE_ABILITY = ["Understand the basics", "Can work with guidance", "Can complete common tasks independently", "Have used it for complex tasks"];
export const INTAKE_DURATION = ["Less than 1 month", "1–6 months", "More than 6 months, up to 1 year", "More than 1 year"];
export const INTAKE_LAST_USED = ["Within the past month", "More than 1 month ago, but within the past 6 months", "More than 6 months ago", "Have studied it but never used it"];
export const INTAKE_PROJECT_KINDS = ["No projects yet", "Followed tutorials", "Completed independent projects", "Worked on team projects"];
export const INTAKE_NO_PROJECTS = "No projects yet";
export const INTAKE_DESCRIPTION_MAX = 500;

export interface IntakeSkillAnswer {
  ability: string;
  duration: string;
  lastUsed: string;
}

export interface IntakeAnswers {
  level: string; // Q1
  workTypes: string[]; // Q2
  roles: string[]; // Q3 (up to three)
  rolesNotSure: boolean; // Q3
  skills: string[]; // Q4
  noSkills: boolean; // Q4
  perSkill: Record<string, IntakeSkillAnswer>; // Q5-Q7, one entry per skill in Q4
  projectKind: string; // Q8
  projectDescription: string; // Q8
  contribution: string; // Q9
  contributionSkills: string[]; // Q9
  contributionNA: boolean; // Q9
  lessConfident: string[]; // Q10
  lessConfidentNotSure: boolean; // Q10
  lessConfidentNotes: string; // Q10
}
