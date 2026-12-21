import type { PlannedQuestion } from './expertise-question-plan.js';

type Criterion = { criterion: string; marks: number };
type GeneratedQuestion = {
  text: string;
} & (
  | { type: 'MCQ'; options: string[]; correctIndex: number }
  | { type: 'SHORT'; rubric: Criterion[] }
);

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected an object.');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error('Invalid question content.');
  }
  return value.trim();
}

function normalized(value: string) {
  return value.replace(/\s+/g, ' ').toLowerCase();
}

/** The form a question text is compared in to find a repeated question (also across batches). */
export function normalizedQuestionText(value: string) {
  return normalized(value.trim());
}

/**
 * `otherTexts` are the normalized texts of questions that are already staged in other batches: a text that repeats one of them is rejected too.
 */
export function validateExpertiseQuestions(
  raw: unknown,
  plan: PlannedQuestion[],
  otherTexts: Iterable<string> = [],
) {
  const { questions } = record(raw);
  if (!Array.isArray(questions) || questions.length !== plan.length) {
    throw new Error('The question set is incomplete.');
  }

  const seen = new Set<string>(otherTexts);
  return plan.map((slot, index): PlannedQuestion & GeneratedQuestion => {
    try {
      return validateOne(slot, questions[index], seen);
    } catch (error) {
      // Name the question by its position only. The messages below never repeat question, option or rubric text.
      throw new Error(`Question ${slot.position}: ${error instanceof Error ? error.message : 'Invalid question.'}`);
    }
  });
}

function validateOne(
  slot: PlannedQuestion,
  raw: unknown,
  seen: Set<string>,
): PlannedQuestion & GeneratedQuestion {
  const answer = record(raw);
  if (
    answer.position !== slot.position ||
    answer.marks !== slot.marks ||
    answer.estimatedMinutes !== slot.estimatedMinutes
  ) {
    throw new Error(
      'The question position, marks or time does not match the plan.',
    );
  }
  const prompt = text(answer.text, 3000);
  const key = normalized(prompt);
  if (seen.has(key)) throw new Error('Repeated question.');
  seen.add(key);

  if (answer.type === 'MCQ' && slot.formats.includes('MCQ')) {
    if (
      !Array.isArray(answer.options) ||
      answer.options.length !== 4 ||
      answer.rubric !== undefined
    ) {
      throw new Error('An MCQ needs four options.');
    }
    const options = answer.options.map((option: unknown) =>
      text(option, 500),
    );
    const { correctIndex } = answer;
    if (
      new Set(options.map(normalized)).size !== options.length ||
      typeof correctIndex !== 'number' ||
      !Number.isInteger(correctIndex) ||
      correctIndex < 0 ||
      correctIndex >= options.length
    ) {
      throw new Error(
        'An MCQ needs distinct options and exactly one correct index.',
      );
    }
    return { ...slot, text: prompt, type: 'MCQ', options, correctIndex };
  }

  if (
    answer.type !== 'SHORT' ||
    !slot.formats.includes('SHORT') ||
    !Array.isArray(answer.rubric) ||
    !answer.rubric.length ||
    answer.options !== undefined ||
    answer.correctIndex !== undefined
  ) {
    throw new Error('Invalid written question or rubric.');
  }
  const rubric = answer.rubric.map((value: unknown) => {
    const { criterion, marks } = record(value);
    if (
      typeof marks !== 'number' ||
      !Number.isInteger(marks) ||
      marks < 1 ||
      marks > slot.marks
    ) {
      throw new Error('Invalid written criterion marks.');
    }
    return { criterion: text(criterion, 500), marks };
  });
  if (
    rubric.reduce((sum, criterion) => sum + criterion.marks, 0) !==
      slot.marks ||
    new Set(rubric.map(({ criterion }) => normalized(criterion))).size !==
      rubric.length
  ) {
    throw new Error(
      'Written criteria must be distinct and add up to the question marks.',
    );
  }
  return { ...slot, text: prompt, type: 'SHORT', rubric };
}
