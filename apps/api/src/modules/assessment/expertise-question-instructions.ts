/**
 * The rules for writing a Skill Assessment question set. They used to be the system prompt sent to OpenRouter; now they are
 * the `instructions` an agent reads in get_task_context. validateExpertiseQuestions enforces them when the result is saved.
 */
export const QUESTION_SET_INSTRUCTIONS: readonly string[] = [
  'Write one skill-assessment question per plan item, in order. Follow its topic, category, difficulty (level) and allowed formats.',
  'Every item must contain position, marks and estimatedMinutes exactly as planned, plus type and text.',
  'For MCQ provide options (exactly four distinct plausible strings) and correctIndex (one zero-based integer). Only one option may be correct.',
  'For SHORT provide rubric as an array of distinct {"criterion":"observable grading rule","marks":1} items with positive integer marks adding up to the question marks.',
  'Keep solutions, grading criteria and answer hints out of question text and option wording.',
  'Do not repeat a question.',
];

/** The JSON shape validateExpertiseQuestions accepts, in words. */
export const QUESTION_SET_OUTPUT_FORMAT = {
  description:
    'Call save_task_result with result = { "questions": [ ... ] }: one object per plan item, in plan order, same number of items as the plan.',
  mcq: {
    position: 'number from the plan',
    marks: 'number from the plan',
    estimatedMinutes: 'number from the plan',
    type: 'MCQ',
    text: 'the question, at most 3000 characters',
    options: 'array of exactly 4 distinct strings, each at most 500 characters',
    correctIndex: 'integer 0 to 3',
  },
  short: {
    position: 'number from the plan',
    marks: 'number from the plan',
    estimatedMinutes: 'number from the plan',
    type: 'SHORT',
    text: 'the question, at most 3000 characters',
    rubric: 'array of { criterion (string, at most 500 characters), marks (positive integer) }; the marks add up to the question marks',
  },
  rules: [
    'Use type SHORT only when the plan item allows SHORT in formats.',
    'An MCQ has no rubric. A SHORT has no options and no correctIndex.',
  ],
} as const;
