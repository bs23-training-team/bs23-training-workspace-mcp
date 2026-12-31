import type { AssessmentStage } from '@bs23/contracts';
import { deriveAssessmentStage, taskStateFrom, waitingTaskKind, type StageInput } from '../../../../src/modules/assessment/assessment-stage.js';

const at = new Date('2026-01-01T00:00:00Z');
const base: StageInput = { status: 'PENDING_CONFIGURATION', questionsGeneratedAt: null, marksObtained: null, recommendationsGeneratedAt: null };

describe('deriveAssessmentStage', () => {
  it('NO_ASSESSMENT without a version', () => {
    expect(deriveAssessmentStage(null)).toBe('NO_ASSESSMENT');
  });
  it('WAITING_FOR_PM_CONFIG while the PM has not set time and marks', () => {
    expect(deriveAssessmentStage(base)).toBe('WAITING_FOR_PM_CONFIG');
  });
  it('WAITING_FOR_QUESTIONS once configured and before the agent saved the questions', () => {
    expect(deriveAssessmentStage({ ...base, status: 'READY_TO_START' })).toBe('WAITING_FOR_QUESTIONS');
  });
  it('READY_TO_START when the questions are saved', () => {
    expect(deriveAssessmentStage({ ...base, status: 'READY_TO_START', questionsGeneratedAt: at })).toBe('READY_TO_START');
  });
  it('IN_PROGRESS', () => {
    expect(deriveAssessmentStage({ ...base, status: 'IN_PROGRESS', questionsGeneratedAt: at })).toBe('IN_PROGRESS');
  });
  it('SUBMITTED_WAITING_FOR_GRADING before marks exist', () => {
    expect(deriveAssessmentStage({ ...base, status: 'SUBMITTED', questionsGeneratedAt: at })).toBe('SUBMITTED_WAITING_FOR_GRADING');
  });
  it('GRADED_WAITING_FOR_SUGGESTIONS once marks exist (zero marks count as graded)', () => {
    expect(deriveAssessmentStage({ ...base, status: 'SUBMITTED', marksObtained: 0 })).toBe('GRADED_WAITING_FOR_SUGGESTIONS');
    expect(deriveAssessmentStage({ ...base, status: 'SUBMITTED', marksObtained: 16 })).toBe('GRADED_WAITING_FOR_SUGGESTIONS');
  });
  it('COMPLETE when the suggestions are done', () => {
    expect(deriveAssessmentStage({ ...base, status: 'SUBMITTED', marksObtained: 16, recommendationsGeneratedAt: at })).toBe('COMPLETE');
  });
});

describe('waitingTaskKind', () => {
  it.each([
    ['WAITING_FOR_QUESTIONS', 'QUESTION_SET'],
    ['SUBMITTED_WAITING_FOR_GRADING', 'ASSESSMENT_GRADING'],
    ['GRADED_WAITING_FOR_SUGGESTIONS', 'COURSE_SUGGESTIONS'],
  ] as const)('%s waits for %s', (stage, kind) => expect(waitingTaskKind(stage)).toBe(kind));

  it.each(['NO_ASSESSMENT', 'WAITING_FOR_PM_CONFIG', 'READY_TO_START', 'IN_PROGRESS', 'COMPLETE'] as AssessmentStage[])(
    '%s waits for no task',
    (stage) => expect(waitingTaskKind(stage)).toBeNull(),
  );
});

describe('taskStateFrom', () => {
  it('PREPARING while a task is open, even when an older one failed', () => {
    expect(taskStateFrom(['QUEUED', 'FAILED'])).toBe('PREPARING');
    expect(taskStateFrom(['CLAIMED'])).toBe('PREPARING');
  });
  it('WAITING_FOR_PM when none is open and the newest failed or was cancelled', () => {
    expect(taskStateFrom(['FAILED', 'DONE'])).toBe('WAITING_FOR_PM');
    expect(taskStateFrom(['CANCELLED'])).toBe('WAITING_FOR_PM');
  });
  it('PREPARING when there is no task yet or the newest is done (the page queues it on the next visit)', () => {
    expect(taskStateFrom([])).toBe('PREPARING');
    expect(taskStateFrom(['DONE', 'FAILED'])).toBe('PREPARING');
  });
});
