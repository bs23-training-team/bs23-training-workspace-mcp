// Owner: E02. What the Skills and Learning parts of a user's profile (PM side) read from the routes of E03 and E05.
// The routes belong to those modules; these types describe their answers for the web.

/** One skill result of the first-login Skill Assessment. */
export interface SkillResultItem {
  skillId: string;
  name: string;
  status: "STRONG" | "DEVELOPING" | "NEEDS_REVISION" | "NOT_ASSESSED";
  total: number;
  correct: number;
  skipped: number;
  marksAwarded: number;
  marksPossible: number;
  percentage: number | null;
}

/** One line of the saved skill analysis: a skill result and the comment written for it. */
export type SkillAnalysisItem = SkillResultItem & { comment: string };

/** A course suggested to the user after the Skill Assessment. */
export interface CourseSuggestion {
  id: string;
  courseId: string | null;
  title: string;
  skill: string | null;
  reason: string;
  priority: "HIGH" | "MEDIUM" | "LOW" | string;
  status: string;
}

/** Answer of GET /assessment/users/:userId/skill-profile. */
export interface UserSkillProfile {
  user: { userId: string; name: string };
  /** The courses suggested to the user (also when the assessment is not finished). */
  recommendations: CourseSuggestion[];
  /** null when the user has not started the first-login Skill Assessment. */
  assessment: {
    id: string;
    version: number;
    status: string;
    level: string | null;
    submittedAt: string | null;
    /** What the user filled in: q1 experience, q2 interests, q3 roles, q4 skills. */
    intake: { q1?: string; q2?: string[]; q3?: string[]; q4?: string[] } | null;
    selectedSkills: string[];
    results: { marksObtained: number; totalMarks: number; skills: SkillResultItem[] } | null;
    analysis: { strengths: SkillAnalysisItem[]; practice: SkillAnalysisItem[]; notAssessed: SkillAnalysisItem[] } | null;
    analysedAt: string | null;
  } | null;
}

