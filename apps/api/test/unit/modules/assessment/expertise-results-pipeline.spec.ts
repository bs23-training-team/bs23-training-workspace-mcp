import { Prisma } from '../../../../src/generated/prisma/client.js';
import { ExpertiseResultsPipeline } from '../../../../src/modules/assessment/expertise-results-pipeline.js';

vi.mock('../../../../src/modules/assessment/expertise-skill-rule.js', () => ({ writeRuleAnalysis: vi.fn().mockResolvedValue(undefined) }));

const results = { marksObtained: 16, totalMarks: 20, skills: [] };
const questions = [{ questionId: 'q1', topic: 'SQL', marks: 10 }];
const answer = (marks: number) => [{ questionId: 'q1', marksAwarded: new Prisma.Decimal(marks) }];

function setup(awarded: number) {
  const tx = {
    expertiseVersion: {
      findFirst: vi.fn().mockResolvedValue({ recommendationsGeneratedAt: null, allocatedQuestions: questions, expertiseAnswers: answer(awarded) }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const aiTasks = { enqueue: vi.fn().mockResolvedValue({ task: { id: 'T1' }, created: true }) };
  const pipeline = new ExpertiseResultsPipeline({} as never, {} as never, aiTasks);
  return { tx, aiTasks, pipeline };
}

describe('ExpertiseResultsPipeline.afterGrading', () => {
  it('queues the course suggestions and says so, so the agent can carry on', async () => {
    const { tx, aiTasks, pipeline } = setup(5);
    expect(await pipeline.afterGrading(tx as never, 'V1', 'W1', results)).toEqual([{ kind: 'COURSE_SUGGESTIONS', targetId: 'V1' }]);
    expect(aiTasks.enqueue).toHaveBeenCalledWith('W1', 'COURSE_SUGGESTIONS', 'V1', tx);
  });

  it('returns nothing, and queues nothing, when no skill is under 80 percent', async () => {
    const { tx, aiTasks, pipeline } = setup(9);
    expect(await pipeline.afterGrading(tx as never, 'V1', 'W1', results)).toEqual([]);
    expect(aiTasks.enqueue).not.toHaveBeenCalled();
    expect(tx.expertiseVersion.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { recommendationsGeneratedAt: expect.any(Date) } }));
  });
});
