import { reusedTitle, type TitleHistory } from '../../../../src/modules/assessment/expertise-course-proposals.js';

const at = (day: number) => new Date(`2026-12-${String(day).padStart(2, '0')}T00:00:00Z`);
const history = (suggestions: TitleHistory['suggestions'] = [], courses: TitleHistory['courses'] = []): TitleHistory => ({ suggestions, courses });
const row = (userId: string, proposedTitle: string | null, proposedSkill: string | null, day = 1) => ({ userId, proposedTitle, proposedSkill, createdAt: at(day) });

describe('reusedTitle', () => {
  it('finds the title of the same skill in another case or spacing', () => {
    expect(reusedTitle('React  Hooks', history([row('U1', 'Learn react hooks well', ' react hooks ')]))).toBe('Learn react hooks well');
  });

  it('is null with no history, an empty title, or a title without the skill name', () => {
    expect(reusedTitle('SQL', history())).toBeNull();
    expect(reusedTitle('SQL', history([row('U1', '   ', 'SQL'), row('U2', null, 'SQL'), row('U3', 'Database Basics', 'SQL')]))).toBeNull();
  });

  it('keeps to 64 characters', () => {
    const ok = `SQL ${'x'.repeat(60)}`;
    expect(ok).toHaveLength(64);
    expect(reusedTitle('SQL', history([row('U1', ok, 'SQL')]))).toBe(ok);
    expect(reusedTitle('SQL', history([row('U1', `${ok}x`, 'SQL')]))).toBeNull();
  });

  it('counts each trainee once: a retake does not outvote two different trainees', () => {
    const rows = [row('U1', 'SQL Basics', 'SQL', 5), row('U1', 'SQL Basics', 'SQL', 6), row('U2', 'SQL Deep Dive', 'SQL', 2), row('U3', 'SQL deep dive', 'SQL', 3)];
    expect(reusedTitle('SQL', history(rows))).toBe('SQL deep dive');
  });

  it('breaks a tie with the newest suggestion', () => {
    expect(reusedTitle('SQL', history([row('U1', 'SQL Old', 'SQL', 1), row('U2', 'SQL New', 'SQL', 9)]))).toBe('SQL New');
  });

  it('ignores other skills, and uses a course that targets the skill only when no suggestion matches', () => {
    const courses = [{ title: 'SQL Mastery', targetSkills: ['Sql'], createdAt: at(3) }, { title: 'SQL Native', targetSkills: ['NoSQL'], createdAt: at(4) }];
    expect(reusedTitle('SQL', history([row('U1', 'Docker for SQL people', 'Docker')], courses))).toBe('SQL Mastery');
    expect(reusedTitle('SQL', history([row('U1', 'SQL Basics', 'SQL')], courses))).toBe('SQL Basics');
  });
});
