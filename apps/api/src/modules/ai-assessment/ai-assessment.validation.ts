import { BadRequestException } from '@nestjs/common';
import {
  AI_ASSESSMENT_DEPTHS,
  AI_ASSESSMENT_LIMITS,
  AI_ASSESSMENT_PERIODS,
  AI_ASSESSMENT_TYPES,
  FINAL_ASSESSMENT_RULES,
  MCQ_OPTION_COUNT,
  type AiAssessmentAnswer,
  type AiAssessmentQuestion,
  type AssignFinalAssessmentRequest,
  type AssignFromDraftRequest,
  type FinalAssessmentSavedAnswer,
  type RecordFinalAssessmentEventRequest,
  type AiAssessmentReportRequest,
  type AiAssessmentSetup,
  type AiAssessmentStart,
  type AiAssessmentType,
} from '@bs23/contracts';

const QUESTION_TYPE_SET = new Set<string>(AI_ASSESSMENT_TYPES.filter((t) => t !== 'AUTO'));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function text(v: unknown, field: string, max: number, required = true): string {
  if (typeof v !== 'string') {
    if (!required && (v === undefined || v === null)) return '';
    throw new BadRequestException(`${field} must be text.`);
  }
  const t = v.trim();
  if (required && t === '') throw new BadRequestException(`${field} is required.`);
  if (t.length > max) throw new BadRequestException(`${field} is too long (at most ${max} characters).`);
  return t;
}

function count(v: unknown, field: string, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) {
    throw new BadRequestException(`${field} must be a number between 0 and ${max}.`);
  }
  return Math.round(v);
}

export function validateStart(input: unknown): AiAssessmentStart {
  if (!isObject(input)) throw new BadRequestException('The assessment request is required.');
  const userId = text(input.userId, 'userId', AI_ASSESSMENT_LIMITS.name);
  if (typeof input.period !== 'string' || !(AI_ASSESSMENT_PERIODS as readonly string[]).includes(input.period)) {
    throw new BadRequestException('period must be WEEKLY or MONTHLY.');
  }
  // Depth, duration and types are checked by the same rules as a full setup.
  const checked = validateSetup({
    candidate: { fullName: 'x', employeeId: '', totalExperience: 'x' },
    topics: ['x'],
    topicExperience: 'x',
    depth: input.depth,
    durationMin: input.durationMin,
    types: input.types,
  });
  const instruction = text(input.instruction, 'instruction', AI_ASSESSMENT_LIMITS.instruction, false);
  return {
    userId,
    period: input.period as AiAssessmentStart['period'],
    depth: checked.depth,
    durationMin: checked.durationMin,
    types: checked.types,
    ...(instruction !== '' ? { instruction } : {}),
  };
}

export function validateSetup(input: unknown): AiAssessmentSetup {
  if (!isObject(input)) throw new BadRequestException('The assessment setup is required.');
  const c = input.candidate;
  if (!isObject(c)) throw new BadRequestException('candidate is required.');
  const topicsRaw = input.topics;
  if (!Array.isArray(topicsRaw) || topicsRaw.length === 0 || topicsRaw.length > AI_ASSESSMENT_LIMITS.topics) {
    throw new BadRequestException(`Give 1 to ${AI_ASSESSMENT_LIMITS.topics} topics.`);
  }
  const depth = input.depth;
  if (typeof depth !== 'string' || !(AI_ASSESSMENT_DEPTHS as readonly string[]).includes(depth)) {
    throw new BadRequestException('depth must be DEEP, INTERMEDIATE or SURFACE.');
  }
  const typesRaw = Array.isArray(input.types) && input.types.length > 0 ? input.types : ['AUTO'];
  const types = typesRaw.map((t) => {
    if (typeof t !== 'string' || !(AI_ASSESSMENT_TYPES as readonly string[]).includes(t)) {
      throw new BadRequestException('Unknown assessment type.');
    }
    return t as AiAssessmentType;
  });
  const duration = input.durationMin;
  if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 5 || duration > 240) {
    throw new BadRequestException('durationMin must be a whole number from 5 to 240.');
  }
  return {
    candidate: {
      fullName: text(c.fullName, 'Full name', AI_ASSESSMENT_LIMITS.name),
      employeeId: text(c.employeeId, 'Employee ID', AI_ASSESSMENT_LIMITS.name, false),
      totalExperience: text(c.totalExperience, 'Total experience', AI_ASSESSMENT_LIMITS.name),
    },
    topics: topicsRaw.map((t, i) => text(t, `Topic ${i + 1}`, AI_ASSESSMENT_LIMITS.topic)),
    depth: depth as AiAssessmentSetup['depth'],
    durationMin: duration,
    topicExperience: text(input.topicExperience, 'Experience on the topic', AI_ASSESSMENT_LIMITS.text),
    types: [...new Set(types)],
  };
}

/** The questions of a request: 1 to 20, each readable. A multiple choice must have its four options and a right one inside them. */
export function parseQuestions(raw: unknown): AiAssessmentQuestion[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > AI_ASSESSMENT_LIMITS.questions) {
    throw new BadRequestException('questions are required.');
  }
  const seen = new Set<number>();
  return raw.map((q, i) => {
    if (!isObject(q)) throw new BadRequestException(`Question ${i + 1} is not valid.`);
    const id = count(q.id, `Question ${i + 1} id`, 1000);
    if (seen.has(id)) throw new BadRequestException(`Question ${i + 1} repeats an id.`);
    seen.add(id);
    const rawType = text(q.type, 'type', 20);
    if (!QUESTION_TYPE_SET.has(rawType)) throw new BadRequestException(`Question ${i + 1} has an unknown type.`);
    const type = rawType as AiAssessmentQuestion['type'];
    const options = Array.isArray(q.options) ? q.options.slice(0, MCQ_OPTION_COUNT).map((o) => text(o, 'option', 300)) : [];
    const correctOption = typeof q.correctOption === 'number' && Number.isInteger(q.correctOption) ? q.correctOption : null;
    if (type === 'MCQ' && (options.length !== MCQ_OPTION_COUNT || correctOption === null || correctOption < 0 || correctOption >= MCQ_OPTION_COUNT)) {
      throw new BadRequestException(`Question ${i + 1} needs four options and a right one.`);
    }
    return {
      id,
      type,
      topic: text(q.topic, 'topic', AI_ASSESSMENT_LIMITS.topic),
      text: text(q.text, 'question', AI_ASSESSMENT_LIMITS.text),
      options: type === 'MCQ' ? options : [],
      correctOption: type === 'MCQ' ? correctOption : null,
      expectedPoints: Array.isArray(q.expectedPoints) ? q.expectedPoints.slice(0, 10).map((p) => text(p, 'expected point', 400)) : [],
    };
  });
}

export function validateAssignRequest(input: unknown): AssignFinalAssessmentRequest {
  if (!isObject(input)) throw new BadRequestException('The request is required.');
  const userId = text(input.userId, 'userId', AI_ASSESSMENT_LIMITS.name);
  if (typeof input.period !== 'string' || !(AI_ASSESSMENT_PERIODS as readonly string[]).includes(input.period)) {
    throw new BadRequestException('period must be WEEKLY or MONTHLY.');
  }
  const day = (v: unknown, field: string) => {
    const d = text(v, field, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new BadRequestException(`${field} must be YYYY-MM-DD.`);
    return d;
  };
  return {
    userId,
    period: input.period as AssignFinalAssessmentRequest['period'],
    periodStart: day(input.periodStart, 'periodStart'),
    periodEnd: day(input.periodEnd, 'periodEnd'),
    assessmentDate: day(input.assessmentDate, 'assessmentDate'),
    setup: validateSetup(input.setup),
    questions: parseQuestions(input.questions),
  };
}

/** True when the body assigns from a draft (it names a draftId). */
export const isDraftAssign = (input: unknown): boolean => isObject(input) && input.draftId !== undefined && input.draftId !== null;

/** A request that names a draft: the draft, the questions kept and the time. User and period are optional and checked against the draft. */
export function validateAssignFromDraft(input: unknown): AssignFromDraftRequest {
  if (!isObject(input)) throw new BadRequestException('The request is required.');
  const durationMin = input.durationMin;
  if (typeof durationMin !== 'number' || !Number.isInteger(durationMin) || durationMin < 5 || durationMin > 240) {
    throw new BadRequestException('durationMin must be a whole number from 5 to 240.');
  }
  if (input.period !== undefined && (typeof input.period !== 'string' || !(AI_ASSESSMENT_PERIODS as readonly string[]).includes(input.period))) {
    throw new BadRequestException('period must be WEEKLY or MONTHLY.');
  }
  return {
    draftId: text(input.draftId, 'draftId', 64),
    questions: parseQuestions(input.questions),
    durationMin,
    ...(input.userId === undefined ? {} : { userId: text(input.userId, 'userId', AI_ASSESSMENT_LIMITS.name) }),
    ...(input.period === undefined ? {} : { period: input.period as AssignFromDraftRequest['period'] }),
  };
}

export function validateSavedAnswers(input: unknown, questions: AiAssessmentQuestion[]): FinalAssessmentSavedAnswer[] {
  if (!isObject(input) || !Array.isArray(input.answers) || input.answers.length > AI_ASSESSMENT_LIMITS.questions) {
    throw new BadRequestException('answers are required.');
  }
  const byId = new Map(questions.map((q) => [q.id, q]));
  return input.answers.map((a, i) => {
    if (!isObject(a)) throw new BadRequestException(`Answer ${i + 1} is not valid.`);
    const questionId = count(a.questionId, 'questionId', 1000);
    const q = byId.get(questionId);
    if (!q) throw new BadRequestException(`Answer ${i + 1} is for an unknown question.`);
    let selectedOption: number | null = null;
    if (a.selectedOption !== null && a.selectedOption !== undefined) {
      selectedOption = count(a.selectedOption, 'selectedOption', MCQ_OPTION_COUNT - 1);
      if (q.type !== 'MCQ') throw new BadRequestException(`Answer ${i + 1}: only a multiple choice has an option.`);
    }
    return {
      questionId,
      answer: q.type === 'MCQ' ? '' : text(a.answer, 'answer', AI_ASSESSMENT_LIMITS.answer, false),
      selectedOption,
      secondsTaken: count(a.secondsTaken, 'secondsTaken', 24 * 3600),
    };
  });
}

export function validateEvent(input: unknown): RecordFinalAssessmentEventRequest {
  if (!isObject(input)) throw new BadRequestException('Provide a proctoring event.');
  const eventId = input.eventId;
  if (typeof eventId !== 'string' || !/^[\w-]{1,128}$/.test(eventId)) throw new BadRequestException('Invalid event ID.');
  const rule = (FINAL_ASSESSMENT_RULES as readonly unknown[]).find((r) => r === input.rule);
  if (!rule) throw new BadRequestException('Unsupported proctoring rule.');
  const questionId = input.questionId === undefined || input.questionId === null ? undefined : count(input.questionId, 'questionId', 1000);
  return { eventId, rule: rule as RecordFinalAssessmentEventRequest['rule'], ...(questionId === undefined ? {} : { questionId }) };
}

export function validateReportRequest(input: unknown): AiAssessmentReportRequest {
  if (!isObject(input)) throw new BadRequestException('The report request is required.');
  const setup = validateSetup(input.setup);
  const assessmentDate = text(input.assessmentDate, 'assessmentDate', 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(assessmentDate)) throw new BadRequestException('assessmentDate must be YYYY-MM-DD.');
  const questions = parseQuestions(input.questions);
  if (!Array.isArray(input.answers)) throw new BadRequestException('answers are required.');
  const ids = new Set(questions.map((q) => q.id));
  const answers: AiAssessmentAnswer[] = input.answers.map((a, i) => {
    if (!isObject(a)) throw new BadRequestException(`Answer ${i + 1} is not valid.`);
    const questionId = count(a.questionId, 'questionId', 1000);
    if (!ids.has(questionId)) throw new BadRequestException(`Answer ${i + 1} is for an unknown question.`);
    return {
      questionId,
      answer: text(a.answer, 'answer', AI_ASSESSMENT_LIMITS.answer, false),
      selectedOption: typeof a.selectedOption === 'number' && Number.isInteger(a.selectedOption) ? a.selectedOption : null,
      secondsTaken: count(a.secondsTaken, 'secondsTaken', 24 * 3600),
      pasteCount: count(a.pasteCount, 'pasteCount', 1000),
      tabLeaveCount: count(a.tabLeaveCount, 'tabLeaveCount', 1000),
    };
  });
  return { setup, assessmentDate, questions, answers };
}
