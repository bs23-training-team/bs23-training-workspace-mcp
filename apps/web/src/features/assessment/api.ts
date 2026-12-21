import { ApiError, request } from "@/lib/api-client";

export { ApiError };

export function assessmentError(error: unknown) {
  if (error instanceof ApiError && error.status === 401) {
    return "Your current session cannot access the assessment API.";
  }
  return error instanceof Error ? error.message : "The assessment request failed.";
}

export type Intake = {
  q1: string;
  q2: string[];
  q2Other?: string;
  q3: string[];
  q3Other?: string;
  q4: string[];
  q4Other?: string;
  skillAnswers: Record<string, Record<'q5' | 'q6' | 'q7', string>>;
  q8: string[];
  q9?: string;
  q9Other?: string;
  q10: string | { skills: string[]; details?: string };
};
export type Assessment = {
  id: string;
  version: number;
  status: 'PENDING_CONFIGURATION' | 'READY_TO_START' | 'IN_PROGRESS' | 'SUBMITTED';
  durationMin: number | null;
  totalMarks: number | null;
  startedAt: string | null;
  questionsGeneratedAt: string | null;
  intake: Intake | null;
  user?: { name: string; userId: string; resource: string };
};
export type Question = {
  position: number;
  marks: number;
  question: { id: string; type: 'MCQ' | 'SHORT'; text: string; questionOptions: { id: string; text: string }[] };
};
export type Answer = { selectedOptionId: string | null; text: string | null } | null;
export type Timer = { remainingMs: number; startedAt: string; expiresAt: string };
type Skill = { skillId: string; name: string; percentage: number | null; comment: string };
export type Report = { marksObtained: number; totalMarks: number; strengths: Skill[]; practice: Skill[]; notAssessed: Skill[] };
export type Recommendation = { id: string; title: string | null; skill: string | null; reason: string; courseId: string | null };
export type Retake = { id: string; status: string; user: { name: string }; expertiseVersion: { id: string } | null };
export type AssessmentNotice = { id: string; title: string; message: string; link: string; createdAt: string; awaitsDecision?: boolean };
export type ProctorReport = {
  counts: Record<string, number>;
  events: { rule: string; occurredAt: string; questionId: string | null; question: { text: string } | null }[];
};

export function api<T>(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", data?: unknown) {
  return request<T>("/" + path, { method, body: data });
}

export async function currentAssessment(): Promise<Assessment | null> {
  return (await api<Assessment | null | undefined>("assessment/current")) ?? null;
}

export const intakePath = (id: string) => `assessment/intakes/${encodeURIComponent(id)}`;
export const pmIntakeUrl = (id: string) => `/pm/${intakePath(id)}`;
export const assessmentNotices = () => api<AssessmentNotice[]>("assessment/notifications");
