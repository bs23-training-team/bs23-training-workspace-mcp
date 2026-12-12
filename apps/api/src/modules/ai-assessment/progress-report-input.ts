import type {
  AiAssessmentDepth,
  AiAssessmentQuestion,
  AiAssessmentReport,
  AiAssessmentReportRequest,
  AiAssessmentSetup,
  FinalAssessmentSavedAnswer,
} from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'finalAssessment' | 'finalAssessmentEvent'>;

export type LoadedProgressCheck = {
  id: string;
  workspaceId: string;
  status: string;
  period: string;
  /** Set for a course final, null for a weekly or monthly Progress Check. */
  courseId: string | null;
  courseTitle: string | null;
  report: AiAssessmentReport | null;
  /** Server side only: the name goes to PM notices, never to an agent. */
  userName: string;
  depth: AiAssessmentDepth;
  totalExperience: string;
  topicExperience: string;
  input: AiAssessmentReportRequest;
  awayOutsideQuestions: number;
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The input of the report: the saved answers, the events the page saw, and the setup. Always scoped by workspace.
 * Used when a hand-in has no written question (the report is built at once) and by the PROGRESS_REPORT handler.
 */
export async function loadProgressCheck(db: Db, workspaceId: string, id: string): Promise<LoadedProgressCheck | null> {
  const row = await db.finalAssessment.findFirst({
    where: { id, workspaceId },
    include: { user: { select: { name: true } }, course: { select: { title: true } } },
  });
  if (!row) return null;
  const events = await db.finalAssessmentEvent.findMany({ where: { assessmentId: row.id }, select: { rule: true, questionId: true } });
  const count = (rule: string, questionId: number) => events.filter((e) => e.rule === rule && e.questionId === questionId).length;
  const saved = new Map((row.answers as unknown as FinalAssessmentSavedAnswer[]).map((a) => [a.questionId, a]));
  const questions = row.questions as unknown as AiAssessmentQuestion[];
  const setup = row.setup as unknown as AiAssessmentSetup;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    status: row.status,
    period: row.period,
    courseId: row.courseId,
    courseTitle: row.course?.title ?? null,
    report: (row.report ?? null) as unknown as AiAssessmentReport | null,
    userName: row.user.name,
    depth: setup.depth,
    totalExperience: setup.candidate.totalExperience,
    topicExperience: setup.topicExperience,
    awayOutsideQuestions: events.filter((e) => e.rule === 'AWAY' && e.questionId === null).length,
    input: {
      setup,
      assessmentDate: iso(row.assessmentDate),
      questions,
      answers: questions.map((q) => {
        const a = saved.get(q.id);
        return {
          questionId: q.id,
          answer: a?.answer ?? '',
          selectedOption: a?.selectedOption ?? null,
          secondsTaken: a?.secondsTaken ?? 0,
          pasteCount: count('ANSWER_PASTE', q.id),
          tabLeaveCount: count('AWAY', q.id),
          questionCopyCount: count('QUESTION_COPY', q.id),
        };
      }),
    },
  };
}
