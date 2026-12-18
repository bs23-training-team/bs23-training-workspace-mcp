import { deriveAssessmentStage, type StageInput } from './assessment-stage.js';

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
