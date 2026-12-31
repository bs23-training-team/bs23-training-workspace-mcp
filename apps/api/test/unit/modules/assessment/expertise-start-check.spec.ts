import { ConflictException } from '@nestjs/common';
import { ExpertiseTimerService } from '../../../../src/modules/assessment/expertise-timer.service.js';
import { planExpertiseQuestions } from '../../../../src/modules/assessment/expertise-question-plan.js';
import { parseIntake } from '../../../../src/modules/assessment/intake-input.js';

const intake = parseIntake({
  q1: 'Currently learning',
  q2: ['Web Development'],
  q3: ['Backend'],
  q4: ['SQL', 'React'],
  skillAnswers: {
    SQL: { q5: 'Understand the basics', q6: 'Less than 1 month', q7: 'Have studied it but never used it' },
    React: { q5: 'Can work with guidance', q6: '1–6 months', q7: 'Within the past month' },
  },
  q8: ['No projects yet'],
  q10: { skills: ['SQL'] },
});
const actor = { sub: 'BS1', sid: 's1', workspaceId: 'w1', role: 'USER' } as never;

function setup(durationMin: number, totalMarks: number, mutate: (rows: { position: number; marks: number; estimatedMinutes: number }[]) => void = () => undefined) {
  const rows = planExpertiseQuestions(intake, durationMin, totalMarks).map(({ position, marks, estimatedMinutes }) => ({ position, marks, estimatedMinutes }));
  mutate(rows);
  const started = { id: 'a1', status: 'IN_PROGRESS', startedAt: new Date(), durationMin };
  const prisma = {
    expertiseVersion: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'a1', status: 'READY_TO_START', startedAt: null, durationMin, totalMarks, retakeRequestId: null, intake: {},
        questionsGeneratedAt: new Date(), allocatedQuestions: rows,
      }),
      updateManyAndReturn: vi.fn().mockResolvedValue([started]),
    },
  };
  return { prisma, service: new ExpertiseTimerService(prisma as never), rows };
}

describe('ExpertiseTimerService.start with large question sets', () => {
  it.each([[180, 100, 60], [240, 100, 80], [600, 1000, 200]])('accepts a complete set for %i minutes and %i marks (%i questions)', async (minutes, marks, count) => {
    const { service, prisma, rows } = setup(minutes, marks);
    expect(rows).toHaveLength(count);
    expect(rows.reduce((sum, row) => sum + row.marks, 0)).toBe(marks);
    expect(rows.reduce((sum, row) => sum + row.estimatedMinutes, 0)).toBeLessThanOrEqual(minutes);
    await expect(service.start(actor, 'a1')).resolves.toMatchObject({ id: 'a1', status: 'IN_PROGRESS' });
    expect(prisma.expertiseVersion.updateManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it('refuses a 60-question set whose marks do not add up, or whose positions have a gap, or whose minutes exceed the time', async () => {
    for (const mutate of [
      (rows: { marks: number }[]) => { rows[0]!.marks += 1; },
      (rows: { position: number }[]) => { rows[10]!.position = 99; },
      (rows: { estimatedMinutes: number }[]) => { rows[0]!.estimatedMinutes += 100; },
    ]) {
      const { service, prisma } = setup(180, 100, mutate as never);
      await expect(service.start(actor, 'a1')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.expertiseVersion.updateManyAndReturn).not.toHaveBeenCalled();
    }
  });
});
