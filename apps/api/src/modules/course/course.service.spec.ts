import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CourseService, type CreateCourseInput } from './course.service.js';

function setup(storage?: unknown) {
  const prisma = {
    course: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    courseAssignment: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
      groupBy: vi.fn(),
    },
    user: { findFirst: vi.fn() },
    courseModule: { findFirst: vi.fn() },
    lessonContent: { findUnique: vi.fn(), findFirst: vi.fn() },
    // The fake runs the transaction body against itself, so a thrown error still rejects the call.
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((body: (tx: typeof prisma) => unknown) => body(prisma));
  const youtube = { getByUrls: vi.fn().mockResolvedValue([]) };
  const notifications = { notifyUser: vi.fn().mockResolvedValue(undefined) };
  const service = new CourseService(prisma as never, youtube as never, notifications as never, storage as never);
  return { prisma, service, youtube, notifications };
}

/** A fake of the storage service, which holds the lesson markdown. */
function storageFake() {
  return { downloadLessonMarkdown: vi.fn().mockResolvedValue('# The lesson') };
}

describe('CourseService', () => {
  it('findAll returns the courses of the workspace, newest first', async () => {
    const { prisma, service } = setup();
    prisma.course.findMany.mockResolvedValue([{ id: 'c1' }]);
    prisma.courseAssignment.groupBy.mockResolvedValue([]);

    const result = await service.findAll('w1');

    expect(result).toEqual([{ id: 'c1', assigneeCount: 0 }]);
    expect(prisma.course.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'w1' },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('findOne looks the course up by id AND workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(service.findOne('w1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.course.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'missing', workspaceId: 'w1' } }),
    );
  });

  it('findOne does not call YouTube for a course of another workspace', async () => {
    const { prisma, service, youtube } = setup();
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(service.findOne('w2', 'c1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(youtube.getByUrls).not.toHaveBeenCalled();
  });

  it('findBySlug returns NotFoundException when the course does not exist', async () => {
    const { prisma, service } = setup();
    prisma.course.findUnique.mockResolvedValue(null);

    await expect(service.findBySlug('w1', 'no-slug')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('findLesson looks the lesson up by id AND workspace', async () => {
    const { prisma, service } = setup();
    prisma.lessonContent.findFirst.mockResolvedValue(null);

    await expect(service.findLesson('w1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.lessonContent.findFirst).toHaveBeenCalledWith({
      where: { id: 'missing', workspaceId: 'w1' },
    });
  });

  it('createCourse saves isApproved false', async () => {
    const { prisma, service } = setup();
    prisma.course.create.mockResolvedValue({ id: 'c1', modules: [] });

    await service.createCourse('w1', {
      title: 'T',
      slug: 't-1',
      description: 'd',
      targetSkills: ['React'],
      modules: [],
    });

    const arg = prisma.course.create.mock.calls[0]?.[0];
    expect(arg.data.isApproved).toBe(false);
  });

  it('createCourse builds the course id, the lesson ids and the file paths on the server', async () => {
    const { prisma, service } = setup();
    prisma.course.create.mockResolvedValue({ id: 'c1', modules: [] });

    const input: CreateCourseInput = {
      title: 'T',
      slug: 't-1',
      description: 'd',
      targetSkills: ['React'],
      modules: [
        {
          title: 'M1',
          order: 1,
          lessons: [{ title: 'L1', order: 1 }],
        },
      ],
    };

    await service.createCourse('w1', input);

    const arg = prisma.course.create.mock.calls[0]?.[0];
    const courseId = arg.data.id;
    const lesson = arg.data.modules.create[0].lessons.create[0];

    expect(courseId).toMatch(/^[0-9a-f-]{36}$/);
    expect(lesson.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(lesson.filePath).toBe(`w1/${courseId}/${lesson.id}.md`);
    expect(lesson.workspaceId).toBe('w1');
  });

  it('createCourse keeps the lesson ids and the file paths it is given', async () => {
    const { prisma, service } = setup();
    prisma.course.create.mockResolvedValue({ id: 'c1', modules: [] });

    await service.createCourse('w1', {
      courseId: 'course-1',
      title: 'T',
      slug: 't-1',
      description: 'd',
      targetSkills: [],
      modules: [
        {
          title: 'M1',
          order: 1,
          lessons: [{ id: 'lesson-1', title: 'L1', order: 1 }],
        },
      ],
    });

    const arg = prisma.course.create.mock.calls[0]?.[0];
    const lesson = arg.data.modules.create[0].lessons.create[0];

    expect(arg.data.id).toBe('course-1');
    expect(lesson.id).toBe('lesson-1');
    expect(lesson.filePath).toBe('w1/course-1/lesson-1.md');
  });

  it('createCourse stores the creator of the course', async () => {
    const { prisma, service } = setup();
    prisma.course.create.mockResolvedValue({ id: 'c1', modules: [] });

    await service.createCourse('w1', {
      title: 'T',
      slug: 't-1',
      description: 'd',
      targetSkills: [],
      createdById: 'PM001',
      modules: [],
    });

    const arg = prisma.course.create.mock.calls[0]?.[0];
    expect(arg.data.createdById).toBe('PM001');
  });

  it('createCourse throws the Prisma error (duplicate title)', async () => {
    const { prisma, service } = setup();
    prisma.course.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.createCourse('w1', {
        title: 'T',
        slug: 't-1',
        description: 'd',
        targetSkills: [],
        modules: [],
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('CourseService.findAll assignee counts', () => {
  it('counts the assignees of every course with one grouped query', async () => {
    const { prisma, service } = setup();
    prisma.course.findMany.mockResolvedValue([
      { id: 'c1' },
      { id: 'c2' },
      { id: 'c3' },
    ]);
    prisma.courseAssignment.groupBy.mockResolvedValue([
      { courseId: 'c1', _count: { _all: 2 } },
      { courseId: 'c2', _count: { _all: 1 } },
    ]);

    const result = await service.findAll('w1');

    expect(result).toEqual([
      { id: 'c1', assigneeCount: 2 },
      { id: 'c2', assigneeCount: 1 },
      { id: 'c3', assigneeCount: 0 },
    ]);
    // One grouped query for all the courses, not one query per course.
    expect(prisma.courseAssignment.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.courseAssignment.groupBy).toHaveBeenCalledWith({
      by: ['courseId'],
      where: { workspaceId: 'w1' },
      _count: { _all: true },
    });
  });

  it('counts only the assignments of the workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findMany.mockResolvedValue([{ id: 'c1' }]);
    prisma.courseAssignment.groupBy.mockResolvedValue([]);

    await service.findAll('w1');

    expect(prisma.courseAssignment.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'w1' } }),
    );
  });
});

describe('CourseService.assignCourse', () => {
  /** A course of the workspace and an active user of the workspace. */
  function ready(prisma: ReturnType<typeof setup>['prisma']) {
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', title: 'Handling Browser Events', finalAssessmentDurationMin: 48 });
    prisma.user.findFirst.mockResolvedValue({
      userId: 'BS23001',
      archivedAt: null,
    });
    prisma.courseAssignment.findUnique.mockResolvedValue(null);
  }

  /** The assignment row the API answers with. */
  const row = {
    id: 'a1',
    userId: 'BS23001',
    courseId: 'c1',
    dueDate: null,
    assignedAt: new Date('2026-06-15T12:00:00Z'),
  };

  it('assigns a course of the workspace to a user of the workspace', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockResolvedValue(row);

    const result = await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(result).toEqual(row);
    expect(prisma.courseAssignment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: 'w1',
          courseId: 'c1',
          userId: 'BS23001',
          assignedById: 'PM001',
          source: 'DIRECT',
        }),
      }),
    );
  });

  it('tells the user in the bell, inside the same transaction as the assignment', async () => {
    const { prisma, service, notifications } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockResolvedValue(row);

    await service.assignCourse('w1', 'c1', 'BS23001', 'PM001', '2099-01-31');

    expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        workspaceId: 'w1',
        userId: 'BS23001',
        category: 'Course assigned',
        message: expect.stringContaining('Handling Browser Events'),
        link: '/trainee/roadmap/c1',
      }),
    );
    expect(notifications.notifyUser.mock.calls[0]![1].message).toContain('2099-01-31');
  });

  it('sends no notice when the pair was already assigned', async () => {
    const { prisma, service, notifications } = setup();
    ready(prisma);
    prisma.courseAssignment.findUnique.mockResolvedValue(row);

    await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends no second notice to the PM who lost a race (P2002)', async () => {
    const { prisma, service, notifications } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockRejectedValue({ code: 'P2002' });
    prisma.courseAssignment.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row);

    await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('fails the assignment when the notice cannot be saved, so nothing is half done', async () => {
    const { prisma, service, notifications } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockResolvedValue(row);
    notifications.notifyUser.mockRejectedValue(new Error('notice failed'));

    await expect(service.assignCourse('w1', 'c1', 'BS23001', 'PM001')).rejects.toThrow('notice failed');
  });

  it('sends no notice when the course or the user is not found', async () => {
    const { prisma, service, notifications } = setup();
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(service.assignCourse('w2', 'c1', 'BS23001', 'PM001')).rejects.toBeInstanceOf(NotFoundException);
    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('throws a NotFoundException for a course of another workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(
      service.assignCourse('w2', 'c1', 'BS23001', 'PM001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('throws a NotFoundException for a user of another workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', finalAssessmentDurationMin: 48 });
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('throws a BadRequestException for an archived user', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', finalAssessmentDurationMin: 48 });
    prisma.user.findFirst.mockResolvedValue({
      userId: 'BS23001',
      archivedAt: new Date('2026-06-01T00:00:00Z'),
    });

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('does not create a duplicate when the same pair is assigned twice', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.findUnique.mockResolvedValue(row);

    const result = await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(result).toEqual(row);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('answers with the same shape for an existing assignment and for a new one', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.findUnique.mockResolvedValue(row);
    prisma.courseAssignment.create.mockResolvedValue(row);

    const existing = await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    prisma.courseAssignment.findUnique.mockResolvedValue(null);
    const created = await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(Object.keys(existing).sort()).toEqual(Object.keys(created).sort());
    expect(existing).toEqual(created);
  });

  it('returns the existing row when the unique index caught a race (P2002)', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockRejectedValue({ code: 'P2002' });
    // The second read finds the row the other PM created a moment ago.
    prisma.courseAssignment.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(row);

    const result = await service.assignCourse('w1', 'c1', 'BS23001', 'PM001');

    expect(result).toEqual(row);
  });

  it('throws the Prisma error when the race leaves no row behind', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001'),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('accepts a due date in the format YYYY-MM-DD', async () => {
    const { prisma, service } = setup();
    ready(prisma);
    prisma.courseAssignment.create.mockResolvedValue(row);

    await service.assignCourse('w1', 'c1', 'BS23001', 'PM001', '2099-01-31');

    const arg = prisma.courseAssignment.create.mock.calls[0]?.[0];
    expect(arg.data.dueDate).toEqual(new Date('2099-01-31T00:00:00.000Z'));
  });

  it('rejects a due date that is not a date as YYYY-MM-DD', async () => {
    const { prisma, service } = setup();
    ready(prisma);

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001', '31/01/2099'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('rejects a due date that is not a real calendar day', async () => {
    const { prisma, service } = setup();
    ready(prisma);

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001', '2099-02-30'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });

  it('rejects a due date in the past', async () => {
    const { prisma, service } = setup();
    ready(prisma);

    await expect(
      service.assignCourse('w1', 'c1', 'BS23001', 'PM001', '2000-01-01'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });
});

describe('CourseService.assignCourse without a final assessment', () => {
  const setupAssign = (finalAssessmentDurationMin: number | null, existing: unknown = null) => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', title: 'Git', finalAssessmentDurationMin });
    prisma.user.findFirst.mockResolvedValue({ userId: 'u1', archivedAt: null });
    prisma.courseAssignment.findUnique.mockResolvedValue(existing);
    return { prisma, service };
  };

  it('refuses a course whose final assessment is not written yet (409) and creates nothing', async () => {
    const { prisma, service } = setupAssign(null);
    await expect(service.assignCourse('w1', 'c1', 'u1', 'pm1')).rejects.toMatchObject({
      status: 409,
      message: "This course's final assessment is not written yet.",
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('leaves an existing assignment alone: it is returned as it is, even before the set exists', async () => {
    const existing = { id: 'a1', userId: 'u1', courseId: 'c1' };
    const { service } = setupAssign(null, existing);
    await expect(service.assignCourse('w1', 'c1', 'u1', 'pm1')).resolves.toBe(existing);
  });
});

describe('CourseService.unassignCourse', () => {
  it('removes the assignment of the course to the trainee', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.courseAssignment.deleteMany.mockResolvedValue({ count: 1 });

    await service.unassignCourse('w1', 'c1', 'BS23001');

    expect(prisma.courseAssignment.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'w1', courseId: 'c1', userId: 'BS23001' },
    });
  });

  it('throws a NotFoundException when the pair is not assigned', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1' });
    prisma.courseAssignment.deleteMany.mockResolvedValue({ count: 0 });

    await expect(
      service.unassignCourse('w1', 'c1', 'BS23001'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws a NotFoundException for a course of another workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue(null);

    await expect(
      service.unassignCourse('w2', 'c1', 'BS23001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.courseAssignment.deleteMany).not.toHaveBeenCalled();
  });
});

describe('CourseService.getLessonContent', () => {
  /** The lesson row the query answers with. */
  const lessonRow = {
    id: 'lesson-1',
    title: 'What is React?',
    filePath: 'w1/c1/lesson-1.md',
    module: { id: 'module-1', courseId: 'course-1' },
  };

  it('returns the lesson content of the workspace', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);
    storage.downloadLessonMarkdown.mockResolvedValue('# What is React?\n\nText.');

    const result = await service.getLessonContent('w1', 'lesson-1');

    expect(result).toEqual({
      workspaceId: 'w1',
      courseId: 'course-1',
      moduleId: 'module-1',
      lessonId: 'lesson-1',
      title: 'What is React?',
      markdown: '# What is React?\n\nText.',
    });
  });

  it('takes the courseId from the module of the lesson', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue({
      ...lessonRow,
      module: { id: 'module-9', courseId: 'course-9' },
    });

    const result = await service.getLessonContent('w1', 'lesson-1');

    expect(result?.courseId).toBe('course-9');
    expect(result?.moduleId).toBe('module-9');
  });

  it('does not expose the file path', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);

    const result = await service.getLessonContent('w1', 'lesson-1');

    expect(result).not.toHaveProperty('filePath');
  });

  it('reads the lesson inside the workspace of the caller', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);

    await service.getLessonContent('w1', 'lesson-1');

    expect(prisma.lessonContent.findFirst).toHaveBeenCalledWith({
      where: { id: 'lesson-1', workspaceId: 'w1' },
      select: {
        id: true,
        title: true,
        filePath: true,
        module: { select: { id: true, courseId: true } },
      },
    });
  });

  it('returns null for a lesson that does not exist, and does not read the storage', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(null);

    const result = await service.getLessonContent('w1', 'missing');

    expect(result).toBeNull();
    expect(storage.downloadLessonMarkdown).not.toHaveBeenCalled();
  });

  it('returns null for a lesson of another workspace, and does not read the storage', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    // The query is scoped by the workspace, so a lesson of another workspace is not found.
    prisma.lessonContent.findFirst.mockResolvedValue(null);

    const result = await service.getLessonContent('w2', 'lesson-1');

    expect(result).toBeNull();
    expect(storage.downloadLessonMarkdown).not.toHaveBeenCalled();
  });

  it('returns null for a lesson with no file path, and does not read the storage', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue({ ...lessonRow, filePath: '' });

    const result = await service.getLessonContent('w1', 'lesson-1');

    expect(result).toBeNull();
    expect(storage.downloadLessonMarkdown).not.toHaveBeenCalled();
  });

  it('returns null when the file is not in the bucket', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);
    storage.downloadLessonMarkdown.mockResolvedValue(null);

    const result = await service.getLessonContent('w1', 'lesson-1');

    expect(result).toBeNull();
    expect(storage.downloadLessonMarkdown).toHaveBeenCalledWith('w1/c1/lesson-1.md');
  });

  it('does not swallow a storage failure into a null', async () => {
    const storage = storageFake();
    const { prisma, service } = setup(storage);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);
    storage.downloadLessonMarkdown.mockRejectedValue(
      new Error('Supabase download failed: network down'),
    );

    await expect(service.getLessonContent('w1', 'lesson-1')).rejects.toThrow(
      'Supabase download failed: network down',
    );
  });

  it('throws a ServiceUnavailableException when there is no storage service', async () => {
    // The third argument is left out on purpose: the service can be built without storage.
    const { prisma, service } = setup(undefined);
    prisma.lessonContent.findFirst.mockResolvedValue(lessonRow);

    await expect(
      service.getLessonContent('w1', 'lesson-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('CourseService suggested-course helpers', () => {
  it('finds courses by normalized title, the newest one winning, only in the workspace', async () => {
    const { prisma, service } = setup();
    prisma.course.findMany.mockResolvedValue([
      { id: 'new', title: 'React  Basics', finalAssessmentDurationMin: 20 },
      { id: 'old', title: 'react basics', finalAssessmentDurationMin: null },
      { id: 'other', title: 'Docker', finalAssessmentDurationMin: 10 },
    ]);
    const found = await service.findByNormalizedTitles('w1', ['react basics']);
    expect([...found.keys()]).toEqual(['react basics']);
    expect(found.get('react basics')?.id).toBe('new');
    expect(prisma.course.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'w1' } }));
  });

  it('lists the assigned user ids per course with one query, and none for an empty list', async () => {
    const { prisma, service } = setup();
    prisma.courseAssignment.findMany.mockResolvedValue([
      { courseId: 'c1', userId: 'U1' },
      { courseId: 'c1', userId: 'U2' },
    ]);
    const byCourse = await service.assignedUserIds('w1', ['c1', 'c2']);
    expect([...(byCourse.get('c1') ?? [])]).toEqual(['U1', 'U2']);
    expect(byCourse.get('c2')?.size).toBe(0);
    expect(prisma.courseAssignment.findMany).toHaveBeenCalledTimes(1);
    expect((await service.assignedUserIds('w1', [])).size).toBe(0);
    expect(prisma.courseAssignment.findMany).toHaveBeenCalledTimes(1);
  });

  it('assigns inside the transaction it is given and opens no transaction of its own', async () => {
    const { prisma, service } = setup();
    prisma.course.findFirst.mockResolvedValue({ id: 'c1', title: 'T', finalAssessmentDurationMin: 20 });
    const tx = {
      course: { findFirst: vi.fn().mockResolvedValue({ finalAssessmentDurationMin: 20 }) },
      user: { findFirst: vi.fn().mockResolvedValue({ userId: 'U1', archivedAt: null }) },
      courseAssignment: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'a1', userId: 'U1', courseId: 'c1', dueDate: null, assignedAt: new Date() }),
      },
    };
    await service.assignCourse('w1', 'c1', 'U1', 'PM001', undefined, tx as never);
    expect(tx.courseAssignment.create).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.courseAssignment.create).not.toHaveBeenCalled();
  });
});

describe('CourseService.assertAssignedTo', () => {
  it('lets a trainee through when the course is assigned to them', async () => {
    const { prisma, service } = setup();
    prisma.courseAssignment.findFirst.mockResolvedValue({ dueDate: null });
    await expect(service.assertAssignedTo('w1', 'U1', 'c1')).resolves.toEqual({ dueDate: null });
    expect(prisma.courseAssignment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'w1', userId: 'U1', courseId: 'c1' } }));
  });

  it('answers the due date of the assignment as YYYY-MM-DD, from the same read', async () => {
    const { prisma, service } = setup();
    prisma.courseAssignment.findFirst.mockResolvedValue({ dueDate: new Date('2026-12-22T00:00:00.000Z') });
    await expect(service.assertAssignedTo('w1', 'U1', 'c1')).resolves.toEqual({ dueDate: '2026-12-22' });
    expect(prisma.courseAssignment.findFirst).toHaveBeenCalledTimes(1);
  });

  it('answers 404 without an assignment, and for a user of another workspace (the query carries the workspace)', async () => {
    const { prisma, service } = setup();
    prisma.courseAssignment.findFirst.mockResolvedValue(null);
    await expect(service.assertAssignedTo('w1', 'U1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.assertAssignedTo('w2', 'U1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.courseAssignment.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: { workspaceId: 'w2', userId: 'U1', courseId: 'c1' } }));
  });

  it('finds the course of a module in the workspace, or null', async () => {
    const { prisma, service } = setup();
    prisma.courseModule.findFirst.mockResolvedValueOnce({ courseId: 'c1' }).mockResolvedValueOnce(null);
    expect(await service.courseIdOfModule('w1', 'm1')).toBe('c1');
    expect(await service.courseIdOfModule('w1', 'm2')).toBeNull();
    expect(prisma.courseModule.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'm1', workspaceId: 'w1' } }));
  });
});
