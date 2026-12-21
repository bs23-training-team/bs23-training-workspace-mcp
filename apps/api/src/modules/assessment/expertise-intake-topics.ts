import { skillProfile, overallProfile, type Profile } from './expertise-levels.js';
import { intakeFormOptions, type parseIntake } from './intake-input.js';
import { cleanIntakeList, itemKey } from './intake-text.js';

export type Intake = ReturnType<typeof parseIntake>;

export type IntakeSkill = {
  name: string;
  profile: Profile;
  /** The person said they are less confident about this skill (Q10): its first question is an easy diagnostic one. */
  diagnostic: boolean;
};

/** The areas of the predefined roles. A custom role has none: its cleaned text is the area. */
const roleTopics: Record<string, string[]> = {
  Frontend: ['Web accessibility', 'Browser events'],
  Backend: ['HTTP APIs', 'Data validation'],
  'Full Stack': ['HTTP APIs', 'Browser events'],
  'Software Engineer': ['Algorithms', 'Debugging'],
  QA: ['Test design', 'Boundary cases'],
  DevOps: ['CI/CD', 'Deployment troubleshooting'],
};

const other = 'Other';

/** The predefined skills of Q4, by the form their names are compared in. */
const predefinedSpelling = new Map(
  intakeFormOptions.q4
    .filter((skill) => skill !== other && skill !== intakeFormOptions.noSkills)
    .map((skill) => [itemKey(skill), skill]),
);

/** Names without repeats (case-insensitive, first spelling kept), none of them in `taken`. */
function distinct(names: string[], taken: Iterable<string>): string[] {
  const seen = new Set<string>(Array.from(taken, itemKey));
  const result: string[] = [];
  for (const name of names) {
    const key = itemKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

/** a1, b1, a2, b2, ...; when one list is empty the other goes on. */
function interleave<T>(first: T[], second: T[]): T[] {
  const result: T[] = [];
  for (let index = 0; index < Math.max(first.length, second.length); index++) {
    if (index < first.length) result.push(first[index]);
    if (index < second.length) result.push(second[index]);
  }
  return result;
}

/**
 * Everything the plan and the agent need to know from the intake, cleaned once. All free text goes through cleanIntakeList.
 * `skills` are the person's own skills (Q4: the predefined ones and the ones typed under "Other"), `related` the areas around them.
 */
export function intakeTopics(intake: Intake) {
  const { q1, q8 } = intake;
  const answered = intake.q4.filter((skill) => skill !== other && intake.skillAnswers[skill]);
  // A typed name that equals a predefined skill (ignoring case, width and extra spaces) takes the predefined spelling, so its questions
  // find the Skill row of that name. When that skill is ticked as well, the typed name is a repeat and cleanIntakeList has dropped it.
  const typed = intake.q4.includes(other) && intake.skillAnswers[other]
    ? cleanIntakeList(intake.q4Other, answered).map((name) => predefinedSpelling.get(itemKey(name)) ?? name)
    : [];
  const lessConfident = typeof intake.q10 === 'string' ? [] : intake.q10.skills;

  const toSkill = ({ name, answers, diagnostic }: { name: string; answers: Intake['skillAnswers'][string]; diagnostic: boolean }): IntakeSkill =>
    ({ name, profile: skillProfile(answers, q1, q8), diagnostic });
  const predefined = answered.map((name) => toSkill({ name, answers: intake.skillAnswers[name], diagnostic: lessConfident.includes(name) }));
  const custom = typed.map((name) => toSkill({ name, answers: intake.skillAnswers[other], diagnostic: lessConfident.includes(other) }));
  // The order decides which skills get a question when there are few: the less confident ones first, then the other predefined and
  // typed skills one by one in turn, so a typed skill is not always the first to be left out.
  const skills = [
    ...predefined.filter(({ diagnostic }) => diagnostic),
    ...custom.filter(({ diagnostic }) => diagnostic),
    ...interleave(predefined.filter(({ diagnostic }) => !diagnostic), custom.filter(({ diagnostic }) => !diagnostic)),
  ];

  const interests = distinct(
    intake.q2.flatMap((interest) => (interest === other ? cleanIntakeList(intake.q2Other) : [interest])),
    [],
  );
  const roles = distinct(
    intake.q3.flatMap((role) => {
      if (role === other) return cleanIntakeList(intake.q3Other);
      return role === intakeFormOptions.unsure ? [] : [role];
    }),
    [],
  );
  const customRoles = new Set(roles.filter((role) => !roleTopics[role]).map(itemKey));
  const projectSkills = cleanIntakeList('q9Other' in intake ? intake.q9Other : undefined);

  const roleAreas = roles.flatMap((role) => (customRoles.has(itemKey(role)) ? [role] : roleTopics[role] ?? []));
  const related = distinct([...roleAreas, ...interests, ...projectSkills], skills.map(({ name }) => name));

  return {
    skills,
    related,
    interests,
    roles,
    projectSkills,
    overall: overallProfile(skills.map(({ profile }) => profile), q1, q8),
  };
}

/**
 * The only facts about the person that reach the agent. Cleaned lists of names, nothing else: no free text answers,
 * no names, ids or e-mail addresses. The agent treats all of it as data.
 */
export function candidateContextFor(intake: Intake) {
  const { skills, interests, roles, projectSkills } = intakeTopics(intake);
  return { skills: skills.map(({ name }) => name), interests, roles, projectSkills };
}
