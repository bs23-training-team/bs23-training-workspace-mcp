import { BadRequestException } from '@nestjs/common';
import { MAX_INTAKE_TEXT_LENGTH } from './intake-text.js';

const unsure = 'Not sure yet';
const noSkills = 'I have not learned any of these yet';
const noProjects = 'No projects yet';
const experiences = [
  'Complete beginner',
  'Currently learning',
  'Have completed personal projects',
  'Have internship experience',
  'Have professional work experience',
];
const interests = [
  'Web Development',
  'Mobile App Development',
  'Data and AI',
  'Infrastructure and Cloud',
  'Cybersecurity',
  'Design',
  'Other',
];
const roles = [
  'Frontend',
  'Backend',
  'Full Stack',
  'Software Engineer',
  'QA',
  'DevOps',
  'Other',
  unsure,
];
const skills = [
  'HTML & CSS',
  'JavaScript',
  'TypeScript',
  'React',
  'Next.js',
  'Node.js',
  'NestJS',
  'SQL',
  'PostgreSQL',
  'Git',
  'Docker',
  'Testing',
  'Other',
  noSkills,
];

export const abilities = [
  'Understand the basics',
  'Can work with guidance',
  'Can complete common tasks independently',
  'Have used it for complex tasks',
];
export const durations = [
  'Less than 1 month',
  '1–6 months',
  'More than 6 months up to 1 year',
  'More than 1 year',
];
export const recencies = [
  'Within the past month',
  'More than 1 month ago but within the past 6 months',
  'More than 6 months ago',
  'Have studied it but never used it',
];
const projects = [
  noProjects,
  'Followed tutorials',
  'Completed independent projects',
  'Worked on team projects',
];

export const intakeFormOptions = {
  q1: experiences,
  q2: interests,
  q3: roles,
  q4: skills,
  q5: abilities,
  q6: durations,
  q7: recencies,
  q8: projects,
  noSkills,
  noProjects,
  unsure,
};

function invalid(field: string, message: string): never {
  throw new BadRequestException({
    message: 'Invalid assessment intake.',
    errors: [{ field, message }],
  });
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(field, 'Provide an object.');
  }
  return value as Record<string, unknown>;
}

function choice(value: unknown, options: string[], field: string): string {
  if (typeof value !== 'string' || !options.includes(value)) {
    invalid(field, 'Choose one of the listed options.');
  }
  return value;
}

function choices(
  value: unknown,
  options: string[],
  field: string,
  {
    max = options.length,
    exclusive,
  }: { max?: number; exclusive?: string } = {},
): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > max ||
    new Set(value).size !== value.length
  ) {
    invalid(field, `Choose 1 to ${max} distinct options.`);
  }
  const selected = value.map((item: unknown) => choice(item, options, field));
  if (exclusive && selected.includes(exclusive) && selected.length > 1) {
    invalid(field, `Choose "${exclusive}" on its own.`);
  }
  return options.filter((option) => selected.includes(option));
}

/** `strict` is for a new answer (it also has a length limit). A stored record is read leniently: an old, longer text still reads. */
function text(value: unknown, field: string, strict = true): string {
  if (typeof value !== 'string' || !value.trim()) {
    invalid(field, 'Provide a non-empty answer.');
  }
  const trimmed = value.trim();
  if (strict && trimmed.length > MAX_INTAKE_TEXT_LENGTH) {
    invalid(field, `Use at most ${MAX_INTAKE_TEXT_LENGTH} characters.`);
  }
  return trimmed;
}

export function parseIntakeContext(raw: unknown) {
  const body = object(raw, 'body');
  const q1 = choice(body.q1, experiences, 'q1');
  const q2 = choices(body.q2, interests, 'q2');
  const q3 = choices(body.q3, roles, 'q3', { max: 3, exclusive: unsure });
  const q4 = choices(body.q4, skills, 'q4', { exclusive: noSkills });
  const selectedSkills = q4.filter((skill) => skill !== noSkills);
  return { q1, q2, q3, q4, selectedSkills };
}

/**
 * `mode` is 'submit' for a new answer (free text is limited to 500 characters) and 'stored' for a record that is read back
 * (no length limit, so a record saved before the limit existed still reads).
 */
export function parseIntake(raw: unknown, mode: 'submit' | 'stored' = 'submit') {
  const strict = mode === 'submit';
  const { q1, q2, q3, q4, selectedSkills } = parseIntakeContext(raw);
  const body = object(raw, 'body');
  const skillAnswers =
    selectedSkills.length > 0 ? object(body.skillAnswers, 'skillAnswers') : {};
  const otherDetails = Object.fromEntries(
    ([['q2Other', q2], ['q3Other', q3], ['q4Other', selectedSkills]] as const)
      .filter(([field, selected]) => selected.includes('Other') && body[field] !== undefined)
      .map(([field]) => [field, text(body[field], field, strict)]),
  ) as Partial<Record<'q2Other' | 'q3Other' | 'q4Other', string>>;
  for (const skill of Object.keys(skillAnswers)) {
    if (!selectedSkills.includes(skill)) {
      invalid(
        `skillAnswers.${skill}`,
        'Choose this skill in Q4 before answering Q5–Q7.',
      );
    }
  }
  const perSkill = Object.fromEntries(
    selectedSkills.map((skill) => {
      const field = `skillAnswers.${skill}`;
      const answers = object(skillAnswers[skill], field);
      return [
        skill,
        {
          q5: choice(answers.q5, abilities, `${field}.q5`),
          q6: choice(answers.q6, durations, `${field}.q6`),
          q7: choice(answers.q7, recencies, `${field}.q7`),
        },
      ];
    }),
  );

  // The form spec leaves Q8 cardinality open. Normalize either input shape to a list.
  const projectInput = typeof body.q8 === 'string' ? [body.q8] : body.q8;
  const q8 = choices(projectInput, projects, 'q8', { exclusive: noProjects });
  // q9Other holds the skills typed under "Other" for Q9, apart from the q9 text. Old records do not have it.
  const q9 = q8.includes(noProjects)
    ? {}
    : {
        q9: text(body.q9, 'q9', strict),
        ...(body.q9Other === undefined ? {} : { q9Other: text(body.q9Other, 'q9Other', strict) }),
      };
  let q10: typeof unsure | { skills: string[]; details?: string } = unsure;
  if (body.q10 !== unsure) {
    const answer = object(body.q10, 'q10');
    const details = answer.details === undefined
      ? undefined
      : text(answer.details, 'q10.details', strict);
    q10 = {
      skills: details && Array.isArray(answer.skills) && answer.skills.length === 0
        ? []
        : choices(answer.skills, selectedSkills, 'q10.skills'),
      ...(details === undefined ? {} : { details }),
    };
  }

  return { q1, q2, q3, q4, ...otherDetails, skillAnswers: perSkill, q8, ...q9, q10 };
}

export function needsRetakeIntake(attempt: {
  retakeRequestId: string | null;
  status: string;
  questionsGeneratedAt: Date | null;
  intake: unknown;
}) {
  if (!attempt.retakeRequestId || attempt.questionsGeneratedAt ||
    (attempt.status !== 'READY_TO_START' && attempt.status !== 'PENDING_CONFIGURATION')) return false;
  const intake = attempt.intake;
  return !(intake && typeof intake === 'object' &&
    'retakeIntakeSubmitted' in intake && intake.retakeIntakeSubmitted === true);
}
