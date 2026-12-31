import type { AiAssessmentQuestion } from '@bs23/contracts';
import { keepFromDraft } from '../../../../src/modules/ai-assessment/draft-questions.js';

const written = (id: number, text: string): AiAssessmentQuestion => ({ id, type: 'THEORY', topic: 'Git', text, options: [], correctOption: null, expectedPoints: ['p'] });
const mcq = (id: number, correctOption = 1): AiAssessmentQuestion => ({ id, type: 'MCQ', topic: 'Git', text: 'M', options: ['a', 'b', 'c', 'd'], correctOption, expectedPoints: [] });
const draft = [written(1, 'One'), mcq(2), written(3, 'Three')];

describe('keepFromDraft', () => {
  it('keeps all, in order', () => {
    expect(keepFromDraft(draft, draft)).toEqual(draft);
  });
  it('lets the PM remove questions and renumbers from 1, storing the draft questions', () => {
    expect(keepFromDraft(draft, [written(1, 'One'), written(2, 'Three')])).toEqual([written(1, 'One'), written(2, 'Three')]);
    expect(keepFromDraft(draft, [mcq(1)])).toEqual([mcq(1)]);
  });
  it.each([
    ['an edited text', [written(1, 'One!')]],
    ['an edited right option', [mcq(1, 2)]],
    ['an edited option', [{ ...mcq(1), options: ['a', 'b', 'c', 'x'] }]],
    ['an edited expected point', [{ ...written(1, 'One'), expectedPoints: ['other'] }]],
    ['a different type', [{ ...written(1, 'One'), type: 'HANDS_ON' as const }]],
    ['another order', [written(1, 'Three'), written(2, 'One')]],
    ['a repeated question', [written(1, 'One'), written(2, 'One')]],
    ['a question that is not in the draft', [written(1, 'New')]],
    ['more than the draft', [...draft, written(4, 'Four')]],
    ['nothing kept', []],
  ])('refuses %s', (_name, posted) => {
    expect(keepFromDraft(draft, posted as AiAssessmentQuestion[])).toBeNull();
  });
});
