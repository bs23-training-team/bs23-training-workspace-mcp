/** A valid question set for the final assessment of a course (6 MCQ, 3 THEORY, 2 PSEUDOCODE, 1 HANDS_ON). Used by tests. */
type Question = { type: string; topic: string; text: string; minutes: number; options?: string[]; correctOption?: number; expectedPoints?: string[] };

export function validAssessmentResult(topics: string[]): { questions: Question[] } {
  const topic = (i: number) => topics[i % topics.length]!;
  const mcq = (i: number): Question => ({
    type: 'MCQ',
    topic: topic(i),
    text: `Multiple choice question ${i}?`,
    options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
    correctOption: i % 4,
    minutes: 2,
  });
  const written = (type: string, i: number): Question => ({
    type,
    topic: topic(i),
    text: `Written question ${i}?`,
    expectedPoints: ['First point', 'Second point'],
    minutes: 6,
  });
  return {
    questions: [
      ...[0, 1, 2, 3, 4, 5].map(mcq),
      ...[6, 7, 8].map((i) => written('THEORY', i)),
      written('PSEUDOCODE', 9),
      written('PSEUDOCODE', 10),
      written('HANDS_ON', 11),
    ],
  };
}
