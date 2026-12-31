import { deriveSuggestionState, groupSuggestions, withoutAssigned, type CourseFact, type DraftFact, type SuggestionRow } from '../../../../src/modules/assessment/suggested-courses.js';

const row = (userId: string, proposedTitle: string, priority: SuggestionRow['priority'] = 'MEDIUM', skill = 'React'): SuggestionRow => ({
  userId,
  name: `Name ${userId}`,
  proposedTitle,
  proposedSkill: skill,
  priority,
});
const course = (id: string, written = true): CourseFact => ({ id, finalAssessmentDurationMin: written ? 30 : null });
const draft: DraftFact = { draftId: 'd1', status: 'WRITING_LESSONS' as DraftFact['status'], lessonsReady: 3, lessonsTotal: 10 };

const group = (rows: SuggestionRow[], extra: Partial<Parameters<typeof groupSuggestions>[0]> = {}) =>
  groupSuggestions({ rows, courses: new Map(), drafts: new Map(), assigned: new Map(), ...extra });

describe('groupSuggestions', () => {
  it('groups trainees by the normalized title and counts each trainee once', () => {
    const items = group([row('U1', 'React  Basics'), row('U2', ' react basics '), row('U2', 'REACT BASICS'), row('U3', 'Docker')]);
    expect(items).toHaveLength(2);
    const react = items.find((item) => item.key === 'react basics');
    expect(react?.trainees.map((trainee) => trainee.userId).sort()).toEqual(['U1', 'U2']);
  });

  it('takes the highest priority of the group', () => {
    expect(group([row('U1', 'A', 'LOW'), row('U2', 'A', 'HIGH'), row('U3', 'A', 'MEDIUM')])[0]?.priority).toBe('HIGH');
    expect(group([row('U1', 'A', 'LOW'), row('U2', 'A', 'MEDIUM')])[0]?.priority).toBe('MEDIUM');
  });

  it('is a PROPOSAL when there is no course and no open draft', () => {
    expect(group([row('U1', 'A')])[0]).toMatchObject({ state: 'PROPOSAL', canAssign: false });
  });

  it('is WRITING with progress when a draft is open', () => {
    const [item] = group([row('U1', 'A')], { drafts: new Map([['a', draft]]) });
    expect(item).toMatchObject({ state: 'WRITING', draftId: 'd1', progress: { lessonsReady: 3, lessonsTotal: 10 } });
  });

  it('is READY when a course exists and a trainee is not assigned', () => {
    const [item] = group([row('U1', 'A'), row('U2', 'A')], {
      courses: new Map([['a', course('c1')]]),
      assigned: new Map([['c1', new Set(['U1'])]]),
    });
    expect(item).toMatchObject({ state: 'READY', canAssign: true, courseId: 'c1' });
    expect(item?.trainees).toEqual([
      { userId: 'U1', name: 'Name U1', assigned: true },
      { userId: 'U2', name: 'Name U2', assigned: false },
    ]);
  });

  it('is ASSIGNED when every trainee has the course', () => {
    const [item] = group([row('U1', 'A')], { courses: new Map([['a', course('c1')]]), assigned: new Map([['c1', new Set(['U1'])]]) });
    expect(item).toMatchObject({ state: 'ASSIGNED', canAssign: false });
  });

  it('cannot assign a course whose final assessment is not written (it would answer 409)', () => {
    const [item] = group([row('U1', 'A')], { courses: new Map([['a', course('c1', false)]]) });
    expect(item).toMatchObject({ state: 'READY', canAssign: false, courseId: 'c1' });
  });

  it('sorts the highest priority first, then the most trainees', () => {
    const items = group([row('U1', 'Low one', 'LOW'), row('U1', 'High one', 'HIGH'), row('U2', 'Mid two', 'MEDIUM'), row('U3', 'Mid two', 'MEDIUM'), row('U4', 'Mid one', 'MEDIUM')]);
    expect(items.map((item) => item.title)).toEqual(['High one', 'Mid two', 'Mid one', 'Low one']);
  });
});

describe('deriveSuggestionState', () => {
  it('prefers an open draft over an existing course', () => {
    expect(deriveSuggestionState({ course: course('c1'), draft, assignedCount: 0, traineeCount: 1 }).state).toBe('WRITING');
  });
});

describe('withoutAssigned', () => {
  const courses = new Map([['a', course('c1')]]);

  it('leaves out the trainees who already have the matching course, and keeps the rest', () => {
    const rows = [row('U1', 'A'), row('U2', 'A'), row('U3', 'B')];
    const shown = withoutAssigned(rows, courses, new Map([['c1', new Set(['U1'])]]));
    expect(shown.map((r) => r.userId)).toEqual(['U2', 'U3']);
  });

  it('matches the title in another case or spacing', () => {
    expect(withoutAssigned([row('U1', ' a ')], courses, new Map([['c1', new Set(['U1'])]]))).toEqual([]);
  });

  it('keeps everyone when the course is not assigned to them, or there is no course', () => {
    expect(withoutAssigned([row('U1', 'A')], courses, new Map([['c1', new Set()]]))).toHaveLength(1);
    expect(withoutAssigned([row('U1', 'Z')], courses, new Map())).toHaveLength(1);
  });

  it('a board item built from the rest keeps only the unassigned trainees, so a retake never lists a trainee twice', () => {
    const rows = [row('U1', 'A'), row('U1', 'a'), row('U2', 'A')];
    const [item] = groupSuggestions({ rows: withoutAssigned(rows, courses, new Map([['c1', new Set(['U2'])]])), courses, drafts: new Map(), assigned: new Map() });
    expect(item?.trainees.map((t) => t.userId)).toEqual(['U1']);
    expect(group(rows)[0]?.trainees).toHaveLength(2);
  });
});
