import type { SuggestionsReason } from '@bs23/contracts';

type CatalogCourse = { id: string; title: string; targetSkills: string[] };
export function normalized(value: string) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function proposalEvidence(
  questions: { questionId: string; topic: string; marks: number }[],
  answers: { questionId: string; marksAwarded: { toNumber(): number } | null }[],
) {
  const awarded = new Map(answers.map(({ questionId, marksAwarded }) =>
    [questionId, Math.round((marksAwarded?.toNumber() ?? 0) * 100)],
  ));
  const topics = new Map<string, { skill: string; earned: number; possible: number }>();
  for (const { topic, questionId, marks } of questions) {
    const key = normalized(topic);
    if (!key) continue;
    const result = topics.get(key) ?? { skill: topic.trim(), earned: 0, possible: 0 };
    result.earned += awarded.get(questionId) ?? 0;
    result.possible += marks;
    topics.set(key, result);
  }
  return [...topics.values()]
    .filter(({ earned, possible }) => possible > 0 && earned < possible * 80)
    .sort((a, b) => a.earned * b.possible - b.earned * a.possible || a.skill.localeCompare(b.skill))
    .map(({ skill, earned, possible }, index) => ({
      skill,
      percentage: earned / possible,
      priority: earned < possible * 60 ? 'HIGH' as const : 'MEDIUM' as const,
      reference: index + 1,
    }));
}

/**
 * Why the suggestions are what they are, from the same evidence the agent works from (so the 80 percent rule lives only in
 * proposalEvidence). No skill under 80 percent is final: either every assessed skill is fine, or no question carries a topic.
 */
export function suggestionsReason(
  questions: { topic: string; marks: number }[],
  evidence: ReturnType<typeof proposalEvidence>,
  saved: boolean,
  waiting: 'PREPARING' | 'WAITING_FOR_PM' = 'PREPARING',
): SuggestionsReason {
  if (evidence.length === 0) {
    return questions.some(({ topic, marks }) => normalized(topic) !== '' && marks > 0)
      ? 'NONE_NEEDED_ALL_SKILLS_AT_OR_ABOVE_80'
      : 'NO_TOPIC_ON_QUESTIONS';
  }
  if (saved) return 'READY';
  return waiting === 'WAITING_FOR_PM' ? 'WAITING_FOR_PM' : 'WAITING_FOR_AGENT';
}

/** A course title is at most 64 characters (under 65) and names the skill exactly. */
const MAX_TITLE = 64;
const MAX_REASON = 400;

/**
 * Strict check of the suggestions an agent saved: one entry for every evidence reference, no more, no repeats.
 * Messages name a reference number and a rule, never the submitted title or reason.
 */
export function validateCourseSuggestions(
  raw: unknown,
  evidence: ReturnType<typeof proposalEvidence>,
) {
  if (!record(raw) || !Array.isArray(raw.recommendations))
    throw new Error('Provide recommendations as an array.');
  if (raw.recommendations.length !== evidence.length)
    throw new Error(`Provide exactly ${evidence.length} recommendations, one for each skill reference.`);
  const choices = new Map<number, { title: string; reason: string }>();
  for (const entry of raw.recommendations) {
    if (!record(entry)) throw new Error('Each recommendation must be an object.');
    const { title, skillReference, reason } = entry;
    const skill =
      typeof skillReference === 'number' && Number.isInteger(skillReference)
        ? evidence[skillReference - 1]
        : undefined;
    if (!skill) throw new Error('A recommendation has an unknown skillReference.');
    if (choices.has(skill.reference))
      throw new Error(`skillReference ${skill.reference} appears more than once.`);
    if (typeof title !== 'string' || !title.trim() || title.trim().length > MAX_TITLE)
      throw new Error(`The title for skillReference ${skill.reference} must be 1 to ${MAX_TITLE} characters.`);
    if (!normalized(title).includes(normalized(skill.skill)))
      throw new Error(`The title for skillReference ${skill.reference} must contain the exact skill name.`);
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > MAX_REASON)
      throw new Error(`The reason for skillReference ${skill.reference} must be 1 to ${MAX_REASON} characters.`);
    choices.set(skill.reference, { title: title.trim(), reason: reason.trim() });
  }
  return evidence.map(({ reference, skill, priority }) => {
    const choice = choices.get(reference)!;
    return { proposedTitle: choice.title, proposedSkill: skill, reason: choice.reason, priority };
  });
}

export function matchCatalogCourse(
  title: string,
  skill: string,
  approved: CatalogCourse[],
) {
  const titleKey = normalized(title);
  const skillKey = normalized(skill);
  const matches = approved.filter(
    (course) =>
      normalized(course.title) === titleKey &&
      course.targetSkills.some((target) => normalized(target) === skillKey),
  );
  const exact = matches.find((course) => course.title === title);
  return exact?.id ?? (matches.length === 1 ? matches[0].id : null);
}

/** What the workspace already knows about a skill: the titles of earlier suggestions, and the courses that target it. */
export type TitleHistory = {
  suggestions: { userId: string; proposedTitle: string | null; proposedSkill: string | null; createdAt: Date }[];
  courses: { title: string; targetSkills: string[]; createdAt: Date }[];
};

/**
 * The title this workspace already uses for a skill, so trainees with the same weak skill land in one board row. The most common title
 * among earlier suggestions of that skill wins (each trainee counts once, so a retake does not vote twice), then the newest. With no
 * suggestion, the newest course that targets the skill. A title is reused only when it is non-empty, at most 64 characters and still
 * contains the skill name (the rule an agent's title has to meet); otherwise null, and the agent's own title stays.
 */
export function reusedTitle(skill: string, history: TitleHistory): string | null {
  const skillKey = normalized(skill);
  if (!skillKey) return null;
  const usable = (title: string | null): title is string =>
    title !== null && title.trim() !== '' && title.trim().length <= MAX_TITLE && normalized(title).includes(skillKey);

  const votes = new Map<string, { title: string; users: Set<string>; newest: number }>();
  for (const row of history.suggestions) {
    if (row.proposedSkill === null || normalized(row.proposedSkill) !== skillKey || !usable(row.proposedTitle)) continue;
    const key = normalized(row.proposedTitle);
    const entry = votes.get(key) ?? { title: row.proposedTitle.trim(), users: new Set<string>(), newest: 0 };
    entry.users.add(row.userId);
    if (row.createdAt.getTime() >= entry.newest) {
      entry.newest = row.createdAt.getTime();
      entry.title = row.proposedTitle.trim();
    }
    votes.set(key, entry);
  }
  const best = [...votes.values()].sort((a, b) => b.users.size - a.users.size || b.newest - a.newest)[0];
  if (best) return best.title;

  const course = history.courses
    .filter((candidate) => candidate.targetSkills.some((target) => normalized(target) === skillKey) && usable(candidate.title))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return course ? course.title.trim() : null;
}
