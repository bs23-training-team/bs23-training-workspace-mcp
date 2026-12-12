// PM "Progress Check": every week or month the PM assesses a user on the work the user did in that time (the sprint tasks
// and the courses). AI writes the questions; the PM gets a result, the questions with the answers, a gap analysis, a lesson
// plan and a note on the probable use of AI. Nothing is saved: the page keeps the session and sends it back for the report.

export const AI_ASSESSMENT_PERIODS = ['WEEKLY', 'MONTHLY'] as const;
export type AiAssessmentPeriod = (typeof AI_ASSESSMENT_PERIODS)[number];
/** What a Progress Check covers: a week or a month of work the PM picks, or (COURSE) the one final assessment of a course. */
export type FinalAssessmentPeriod = AiAssessmentPeriod | 'COURSE';

/** What the PM fills in: who, which period, how deep, how long, which kinds of questions. The topics come from the user's work. */
export interface AiAssessmentStart {
  userId: string;
  period: AiAssessmentPeriod;
  depth: AiAssessmentDepth;
  durationMin: number;
  types: AiAssessmentType[];
  /** Optional words from the PM about what the questions should cover or how they should be (for example "focus on Git conflicts"). */
  instruction?: string;
}

export const AI_ASSESSMENT_DEPTHS = ['DEEP', 'INTERMEDIATE', 'SURFACE'] as const;
export type AiAssessmentDepth = (typeof AI_ASSESSMENT_DEPTHS)[number];

export const AI_ASSESSMENT_TYPES = ['MCQ', 'THEORY', 'PSEUDOCODE', 'HANDS_ON', 'CASE_STUDY', 'FDE', 'DEEP_DOMAIN', 'AUTO'] as const;
/**
 * MCQ (four options, one right), THEORY (explain in words), PSEUDOCODE (write the steps of a solution), HANDS_ON (a small task:
 * write the code, query or config and explain it), CASE_STUDY (a scenario to analyse and decide in), FDE (a forward deployed
 * engineer view: an unclear customer problem, integration, delivery under constraints), DEEP_DOMAIN (why it works the way it does).
 * AUTO is the "bottom line": the AI picks the mix from the nature of the topic.
 */
export type AiAssessmentType = (typeof AI_ASSESSMENT_TYPES)[number];

export const MCQ_OPTION_COUNT = 4;

export const AI_ASSESSMENT_LIMITS = {
  name: 120,
  topics: 8,
  topic: 120,
  questions: 20,
  answer: 6000,
  text: 3000,
  instruction: 1000,
} as const;

export interface AiAssessmentCandidate {
  fullName: string;
  /** Empty for someone without employment. */
  employeeId: string;
  /** Free text, e.g. "2 years". */
  totalExperience: string;
}

export interface AiAssessmentSetup {
  candidate: AiAssessmentCandidate;
  /** The stack, technologies or topics. */
  topics: string[];
  depth: AiAssessmentDepth;
  durationMin: number;
  /** The candidate's experience on these topics, free text. */
  topicExperience: string;
  types: AiAssessmentType[];
}

export interface AiAssessmentQuestion {
  id: number;
  type: Exclude<AiAssessmentType, 'AUTO'>;
  topic: string;
  text: string;
  /** MCQ only: the four options. Empty for the other types. */
  options: string[];
  /** MCQ only: the index of the right option. For the PM only. Null for the other types. */
  correctOption: number | null;
  /** What a good answer covers (THEORY, PSEUDOCODE). For the PM only. */
  expectedPoints: string[];
}

export interface AiAssessmentQuestionsResponse {
  /** Set by the server, not typed by the PM. ISO date. */
  assessmentDate: string;
  /** The days the user's work was read from, ISO dates. */
  periodStart: string;
  periodEnd: string;
  /** What was read: the user, the topics and the work (tasks and courses) the questions come from. The page sends it back for the report. */
  setup: AiAssessmentSetup;
  /** How many sprint tasks and courses the questions come from. */
  taskCount: number;
  courseCount: number;
  questions: AiAssessmentQuestion[];
}

/** The answer to POST /pm/ai-assessment/questions: the request is saved and an AI agent writes the questions. */
export interface AiAssessmentDraftStart {
  draftId: string;
  status: 'WRITING';
}

/**
 * The answer to GET /pm/ai-assessment/drafts/:id. `taskState`: WRITING (an AI task is open), WAITING_FOR_PM (the task FAILED or was
 * cancelled: retry it on the AI tasks page), DONE. When `status` is READY the questions are included, in the shape the review page uses.
 */
export type AiAssessmentDraftResponse =
  | { draftId: string; status: 'WRITING'; taskState: 'WRITING' | 'WAITING_FOR_PM' }
  | { draftId: string; status: 'USED'; taskState: 'DONE' }
  | ({
      draftId: string;
      status: 'READY';
      taskState: 'DONE';
      /** For the PM page: who the questions are for. The assignment takes the user and the period from the draft, not from the form. */
      userId: string;
      userName: string;
      period: AiAssessmentPeriod;
    } & AiAssessmentQuestionsResponse);

/**
 * POST /pm/ai-assessment/assessments with a draft. The server takes the user, the period, the dates and the setup from the draft.
 * The client sends only the questions it kept (the PM can only remove questions) and the time. `userId` and `period` are optional;
 * when sent they must match the draft (409 otherwise).
 */
export interface AssignFromDraftRequest {
  draftId: string;
  questions: AiAssessmentQuestion[];
  durationMin: number;
  userId?: string;
  period?: AiAssessmentPeriod;
}

/** One answer with what the page saw while it was typed (used only for the AI-use signals). */
export interface AiAssessmentAnswer {
  questionId: number;
  /** The written answer (THEORY, PSEUDOCODE). Empty for an MCQ. */
  answer: string;
  /** MCQ only: the index of the option chosen; null when none was chosen. */
  selectedOption: number | null;
  secondsTaken: number;
  /** How many times text was pasted into the answer box. */
  pasteCount: number;
  /** How many times the candidate left the page while answering. */
  tabLeaveCount: number;
  /** How many times the question text was copied. A copied question may have been pasted into an AI tool. */
  questionCopyCount?: number;
}

export interface AiAssessmentReportRequest {
  setup: AiAssessmentSetup;
  assessmentDate: string;
  questions: AiAssessmentQuestion[];
  answers: AiAssessmentAnswer[];
}

export type AiAssessmentVerdict = 'READY_FOR_INDUSTRY' | 'NEED_IMPROVEMENT';
export type AiUseLikelihood = 'LOW' | 'MEDIUM' | 'HIGH';

export interface AiAssessmentTranscriptItem {
  questionId: number;
  type: AiAssessmentQuestion['type'];
  topic: string;
  question: string;
  /** MCQ: the chosen option's text; otherwise the written answer. */
  answer: string;
  /** MCQ only: the options and the right one, so the report shows what was right. */
  options: string[];
  correctOption: number | null;
  /** 0 to 100, for this answer. */
  score: number;
  comment: string;
}

export interface AiAssessmentGap {
  topic: string;
  gap: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface AiAssessmentLessonStep {
  step: number;
  focus: string;
  activities: string[];
  /** e.g. "1 week". */
  duration: string;
}

export interface AiUseSignal {
  signal: string;
  /** "measured" came from the page (speed, paste, leaving the page); "ai" is the model's reading of the text. */
  source: 'measured' | 'ai';
}

/**
 * Probable use of AI in the answers. It is an indication, never proof: a fluent person can also write fluent answers.
 * `protections` tells how to make the next assessment harder to answer with AI.
 */
export interface AiUseReport {
  likelihood: AiUseLikelihood;
  signals: AiUseSignal[];
  protections: string[];
  disclaimer: string;
}

export interface AiAssessmentReport {
  assessmentDate: string;
  candidate: AiAssessmentCandidate;
  topics: string[];
  depth: AiAssessmentDepth;
  verdict: AiAssessmentVerdict;
  /** 0 to 100, overall. */
  score: number;
  summary: string;
  transcript: AiAssessmentTranscriptItem[];
  gaps: AiAssessmentGap[];
  lessonPlan: AiAssessmentLessonStep[];
  aiUse: AiUseReport;
}

// ---------------------------------------------------------------------------------------------------------------------
// Progress Check: the PM assigns the reviewed questions to a user, the user takes it with a timer and proctoring, and the
// report (result, questions with answers, gaps, lesson plan, what the user did to cheat) goes to the PM.
// ---------------------------------------------------------------------------------------------------------------------

export type FinalAssessmentStatus = 'ASSIGNED' | 'IN_PROGRESS' | 'SUBMITTED';
export type FinalAssessmentSubmitReason = 'MANUAL' | 'TIME_UP';

export const FINAL_ASSESSMENT_RULES = ['AWAY', 'QUESTION_COPY', 'ANSWER_PASTE'] as const;
/** AWAY: left the page or the window. QUESTION_COPY: copied a question. ANSWER_PASTE: pasted into an answer. Same rules as the Skill Assessment. */
export type FinalAssessmentRule = (typeof FINAL_ASSESSMENT_RULES)[number];

export const FINAL_ASSESSMENT_MAX_EVENTS = 200;

/** What the PM sends to give the reviewed questions to the user. The questions are the PM's choice after the AI suggested them. */
export interface AssignFinalAssessmentRequest {
  userId: string;
  period: AiAssessmentPeriod;
  periodStart: string;
  periodEnd: string;
  assessmentDate: string;
  setup: AiAssessmentSetup;
  questions: AiAssessmentQuestion[];
}

/** One saved answer while the user takes the assessment. */
export interface FinalAssessmentSavedAnswer {
  questionId: number;
  answer: string;
  selectedOption: number | null;
  secondsTaken: number;
}

export interface SaveFinalAssessmentAnswersRequest {
  answers: FinalAssessmentSavedAnswer[];
}

export interface RecordFinalAssessmentEventRequest {
  /** Made by the page; the same id twice is one event. */
  eventId: string;
  rule: FinalAssessmentRule;
  /** The question the user was on, when known. */
  questionId?: number;
}

export interface FinalAssessmentEventView {
  rule: FinalAssessmentRule;
  questionId: number | null;
  occurredAt: string;
}

export interface FinalAssessmentEventSummary {
  away: number;
  questionCopy: number;
  answerPaste: number;
}

/** A row of the PM's list. */
/**
 * Where the Progress Check report stands. READY: written. WRITING: an AI task is open (a Claude agent has not saved it yet).
 * WAITING_FOR_PM: the latest AI task FAILED or was cancelled, so a PM must retry it. NONE: nothing to write (not handed in yet).
 */
/**
 * READY: the report is final. WRITING: an agent is writing it. WAITING_FOR_PM: the AI task failed or was cancelled. WAITING_FOR_REVIEW: a
 * course final's agent draft is written and a PM has not confirmed it yet. NONE: nothing to show.
 */
export type ProgressCheckReportState = 'READY' | 'WRITING' | 'WAITING_FOR_PM' | 'WAITING_FOR_REVIEW' | 'NONE';

export interface PmFinalAssessmentItem {
  id: string;
  userId: string;
  userName: string;
  period: FinalAssessmentPeriod;
  /** Set when this is the final assessment of a course (period COURSE). */
  courseId: string | null;
  courseTitle: string | null;
  periodStart: string;
  periodEnd: string;
  status: FinalAssessmentStatus;
  durationMin: number;
  questionCount: number;
  assignedAt: string;
  startedAt: string | null;
  submittedAt: string | null;
  /** Null until the report is written. */
  score: number | null;
  /** Null for a course final assessment: it is a score only, the PM decides. */
  verdict: AiAssessmentVerdict | null;
  aiUseLikelihood: AiUseLikelihood | null;
  reportState: ProgressCheckReportState;
  eventSummary: FinalAssessmentEventSummary;
  /** Still in progress but the time is over: nobody handed it in yet. The PM can close it to get the report. */
  timeOver: boolean;
}

/** The PM's marks for the theory and code questions of a course final. A mark is a whole number from 0 to 100. */
export interface ConfirmFinalGradesRequest {
  marks: { questionId: number; score: number; comment: string }[];
}

export interface PmFinalAssessmentDetail extends PmFinalAssessmentItem {
  /** A course final whose agent draft a PM can still change and confirm. */
  reviewable: boolean;
  /** When a PM confirmed the grades, and who. Null before. */
  confirmedAt: string | null;
  confirmedByName: string | null;
  assessmentDate: string;
  submitReason: FinalAssessmentSubmitReason | null;
  /** Null while it is not submitted, or when the AI could not grade it yet (the PM can ask again). */
  report: AiAssessmentReport | null;
  /** Every thing the page saw while the user took it, in time order. */
  events: FinalAssessmentEventView[];
}

export interface UserFinalAssessmentItem {
  id: string;
  period: FinalAssessmentPeriod;
  /** Set when this is the final assessment of a course (period COURSE). */
  courseId: string | null;
  courseTitle: string | null;
  periodStart: string;
  periodEnd: string;
  status: FinalAssessmentStatus;
  durationMin: number;
  questionCount: number;
  assignedAt: string;
  /** A course final: the score once a PM confirmed it. Null before, and always null for a weekly or monthly Progress Check. */
  score: number | null;
}

/** A question as the user sees it: never the right option or the expected points. */
export interface UserFinalAssessmentQuestion {
  id: number;
  type: AiAssessmentQuestion['type'];
  topic: string;
  text: string;
  options: string[];
}

/** The confirmed result of a course final, for the trainee: the score and the confirmed comments. Never the agent's draft. */
export interface UserFinalAssessmentResult {
  score: number;
  items: { questionId: number; type: AiAssessmentQuestion['type']; topic: string; question: string; score: number; comment: string }[];
}

export interface UserFinalAssessmentView extends UserFinalAssessmentItem {
  /** Only for a course final a PM has confirmed. */
  result: UserFinalAssessmentResult | null;
  /** Milliseconds left; null before it starts and after it is submitted. */
  remainingMs: number | null;
  /** Only while it is in progress. */
  questions: UserFinalAssessmentQuestion[];
  answers: FinalAssessmentSavedAnswer[];
}
