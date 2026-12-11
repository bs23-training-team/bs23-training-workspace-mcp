import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { planExpertiseQuestions } from './expertise-question-plan.js';
import { parseIntake } from './intake-input.js';
import { QuestionSetTaskHandler } from './expertise-question-set.handler.js';

const rawIntake = {
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['SQL'],
  skillAnswers: { SQL: { q5: 'Understand the basics', q6: 'Less than 1 month', q7: 'Have studied it but never used it' } },
  q8: ['No projects yet'],
  q10: { skills: ['SQL'] },
};
const plan = planExpertiseQuestions(parseIntake(rawIntake), 1, 2);

const task = { id: 'T1', workspaceId: 'W1', kind: 'QUESTION_SET', targetId: 'V1' } as unknown as AiTaskRecord;

function version(changes: Record<string, unknown> = {}) {
  return {
    id: 'V1',
    userId: 'U-secret',
    status: 'READY_TO_START',
    retakeRequestId: null,
    questionsGeneratedAt: null,
    intake: rawIntake,
    durationMin: 1,
    totalMarks: 2,
    startedAt: null,
    _count: { allocatedQuestions: 0 },
    ...changes,
  };
}

function setup(row: unknown, claimed = 1) {
  const db = {
    expertiseVersion: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: claimed }),
    },
    skill: { findMany: vi.fn().mockResolvedValue([{ id: 'S1', name: 'SQL' }]) },
    question: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    questionOption: { createMany: vi.fn().mockResolvedValue({ count: 4 }) },
    expertiseQuestion: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  return { db, tx: db as unknown as AiTaskTx, handler: new QuestionSetTaskHandler(new AiTaskHandlerRegistry()) };
}

const validSet = () => ({
  questions: plan.map((slot) => ({
    position: slot.position,
    marks: slot.marks,
    estimatedMinutes: slot.estimatedMinutes,
    type: 'MCQ',
    text: 'SECRET-QUESTION-TEXT',
    options: ['SECRET-A', 'SECRET-B', 'SECRET-C', 'SECRET-D'],
    correctIndex: 0,
  })),
});

describe('QuestionSetTaskHandler', () => {
  it('registers itself for QUESTION_SET on module init', () => {
    const registry = new AiTaskHandlerRegistry();
    const handler = new QuestionSetTaskHandler(registry);
    handler.onModuleInit();
    expect(registry.get('QUESTION_SET')).toBe(handler);
  });

  it('summarises without any personal data', () => {
    expect(setup(null).handler.summary()).toBe('Skill Assessment question set');
  });

  describe('getContext', () => {
    it('returns instructions, plan and output format for a ready assessment, scoped by workspace', async () => {
      const { db, handler, tx } = setup(version());
      const context = await handler.getContext(task, tx);
      expect(context.plan).toEqual(plan);
      expect(context.instructions.length).toBeGreaterThan(0);
      expect(context.outputFormat).toBeDefined();
      expect(db.expertiseVersion.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'V1', workspaceId: 'W1' });
    });

    it('carries no user id, name, email or intake text', async () => {
      const { handler, tx } = setup(version());
      const text = JSON.stringify(await handler.getContext(task, tx));
      expect(text).not.toContain('U-secret');
      expect(text).not.toContain('Currently learning');
      expect(text).not.toContain('No projects yet');
      expect(text).not.toMatch(/@|userId|email/i);
    });

    it.each([
      ['missing', null],
      ['not READY_TO_START', version({ status: 'IN_PROGRESS' })],
      ['already started', version({ startedAt: new Date() })],
      ['already has questions', version({ _count: { allocatedQuestions: 3 } })],
      ['questions already generated', version({ questionsGeneratedAt: new Date() })],
    ])('refuses a %s assessment with a fatal target_not_ready', async (_name, row) => {
      const { handler, tx } = setup(row);
      await expect(handler.getContext(task, tx)).rejects.toMatchObject({ code: 'target_not_ready', fatal: true });
    });
  });

  describe('save', () => {
    it('stores a valid set and returns the question count', async () => {
      const { db, handler, tx } = setup(version());
      db.expertiseVersion.findFirst
        .mockResolvedValueOnce(version())
        .mockResolvedValueOnce({ _count: { allocatedQuestions: plan.length } });
      await expect(handler.save(task, validSet(), tx)).resolves.toEqual({ questionCount: plan.length });
      expect(db.question.createMany).toHaveBeenCalledTimes(1);
      expect(db.expertiseQuestion.createMany).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid set as validation_failed without echoing question text, and writes nothing', async () => {
      const { db, handler, tx } = setup(version());
      const bad = validSet();
      bad.questions[0].options = ['SECRET-A', 'SECRET-A', 'SECRET-C', 'SECRET-D'];
      const error = await handler.save(task, bad, tx).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(AiTaskRejection);
      expect(error).toMatchObject({ code: 'validation_failed', fatal: false });
      expect((error as Error).message).toContain('Question 1');
      expect((error as Error).message).not.toContain('SECRET');
      expect(db.expertiseVersion.updateMany).not.toHaveBeenCalled();
      expect(db.question.createMany).not.toHaveBeenCalled();
    });

    it('fails fatally when the assessment is no longer ready', async () => {
      const { db, handler, tx } = setup(null);
      await expect(handler.save(task, validSet(), tx)).rejects.toMatchObject({ code: 'target_not_ready', fatal: true });
      expect(db.question.createMany).not.toHaveBeenCalled();
    });

    it('fails fatally when the assessment changes between the check and the write', async () => {
      const { db, handler, tx } = setup(version(), 0);
      await expect(handler.save(task, validSet(), tx)).rejects.toMatchObject({ code: 'target_not_ready', fatal: true });
      expect(db.question.createMany).not.toHaveBeenCalled();
    });
  });
});
