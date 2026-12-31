import type { SuggestedCourse, SuggestedCoursePriority, SuggestedCourseState } from '@bs23/contracts';
import { titleKey } from '../course/course-title.js';

export type SuggestionRow = {
  userId: string;
  name: string;
  proposedTitle: string;
  proposedSkill: string | null;
  priority: SuggestedCoursePriority;
};

export type CourseFact = { id: string; finalAssessmentDurationMin: number | null };
export type DraftFact = { draftId: string; status: NonNullable<SuggestedCourse['progress']>['draftStatus']; lessonsReady: number; lessonsTotal: number };

/**
 * Leaves out the suggestions of trainees who already have the matching course (however they got it, for example from the course
 * card). Nothing is written: the suggestion stays SUGGESTED, it is just not worth showing.
 */
export function withoutAssigned(rows: SuggestionRow[], courses: Map<string, CourseFact>, assigned: Map<string, Set<string>>): SuggestionRow[] {
  return rows.filter((row) => {
    const course = courses.get(titleKey(row.proposedTitle));
    return !(course && assigned.get(course.id)?.has(row.userId));
  });
}

const RANK: Record<SuggestedCoursePriority, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

/** The most frequent value, the first one seen winning a tie. */
function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = values[0] ?? '';
  for (const [value, count] of counts) if (count > (counts.get(best) ?? 0)) best = value;
  return best;
}

/**
 * The state of one suggested course. An open draft always means WRITING (even when the course row exists, its final assessment is
 * still being written). Otherwise a course that every trainee has is ASSIGNED; one without a final assessment cannot be assigned yet.
 */
export function deriveSuggestionState(input: {
  course: CourseFact | undefined;
  draft: DraftFact | undefined;
  assignedCount: number;
  traineeCount: number;
}): { state: SuggestedCourseState; canAssign: boolean } {
  const { course, draft, assignedCount, traineeCount } = input;
  if (draft) return { state: 'WRITING', canAssign: false };
  if (!course) return { state: 'PROPOSAL', canAssign: false };
  if (traineeCount > 0 && assignedCount >= traineeCount) return { state: 'ASSIGNED', canAssign: false };
  return { state: 'READY', canAssign: course.finalAssessmentDurationMin !== null };
}

/**
 * One item per normalized title. A trainee counts once per item. The priority is the highest among the trainees; the title and the
 * skill are the most common ones. Highest priority first, then the most trainees, then the title.
 */
export function groupSuggestions(input: {
  rows: SuggestionRow[];
  courses: Map<string, CourseFact>;
  drafts: Map<string, DraftFact>;
  assigned: Map<string, Set<string>>;
}): SuggestedCourse[] {
  const groups = new Map<string, SuggestionRow[]>();
  for (const row of input.rows) {
    const key = titleKey(row.proposedTitle);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const items = [...groups].map(([key, rows]): SuggestedCourse => {
    const course = input.courses.get(key);
    const draft = input.drafts.get(key);
    const have = course ? input.assigned.get(course.id) ?? new Set<string>() : new Set<string>();
    const byUser = new Map(rows.map((row) => [row.userId, row.name]));
    const trainees = [...byUser].map(([userId, name]) => ({ userId, name, assigned: have.has(userId) }));
    const { state, canAssign } = deriveSuggestionState({
      course,
      draft,
      assignedCount: trainees.filter((trainee) => trainee.assigned).length,
      traineeCount: trainees.length,
    });
    return {
      key,
      title: mostCommon(rows.map((row) => row.proposedTitle.trim())),
      skill: mostCommon(rows.map((row) => row.proposedSkill ?? '').filter(Boolean)),
      priority: rows.reduce<SuggestedCoursePriority>((top, row) => (RANK[row.priority] > RANK[top] ? row.priority : top), 'LOW'),
      trainees,
      state,
      canAssign,
      ...(course ? { courseId: course.id } : {}),
      ...(draft ? { draftId: draft.draftId, progress: { lessonsReady: draft.lessonsReady, lessonsTotal: draft.lessonsTotal, draftStatus: draft.status } } : {}),
    };
  });
  return items.sort((a, b) => RANK[b.priority] - RANK[a.priority] || b.trainees.length - a.trainees.length || a.title.localeCompare(b.title));
}
