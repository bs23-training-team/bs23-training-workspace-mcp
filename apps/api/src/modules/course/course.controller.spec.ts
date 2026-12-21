import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CourseController } from './course.controller.js';
import { ROLES_KEY } from '../identity/decorators/access.decorators.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';

const req = {
  user: { sub: 'PM001', sid: 's1', workspaceId: 'w1', role: 'PM' },
} as never;
const userReq = {
  user: { sub: 'BS23001', sid: 's2', workspaceId: 'w1', role: 'USER' },
} as never;

function setup() {
  const courseService = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    findLesson: vi.fn(),
    createCourse: vi.fn(),
    findBySlug: vi.fn(),
    assertAssignedTo: vi.fn().mockResolvedValue({ dueDate: null }),
    courseIdOfModule: vi.fn().mockResolvedValue('c1'),
    assertModuleUnlockedFor: vi.fn().mockResolvedValue(undefined),
    withLocks: vi.fn(async (_w: string, _u: string, course: object) => course),
  };
  const aiCourseService = { start: vi.fn(), listOpenDrafts: vi.fn() };
  const storageService = { downloadLessonMarkdown: vi.fn() };
  const assessments = { requestForNewCourse: vi.fn().mockResolvedValue(undefined), stateForPm: vi.fn(), viewsFor: vi.fn().mockResolvedValue(new Map([['c1', { state: 'LOCKED' }]])) };
  const deletion = { impact: vi.fn(), delete: vi.fn() };
  const controller = new CourseController(
    courseService as never,
    aiCourseService as never,
    storageService as never,
    assessments as never,
    deletion as never,
  );
  return { courseService, aiCourseService, storageService, assessments, deletion, controller };
}

describe('CourseController', () => {
  it('findAll passes the workspace of the caller', async () => {
    const { controller, courseService } = setup();
    courseService.findAll.mockResolvedValue([]);

    await controller.findAll(req);

    expect(courseService.findAll).toHaveBeenCalledWith('w1');
  });

  it('listDrafts asks for the open drafts of the caller\'s workspace only', async () => {
    const { controller, aiCourseService } = setup();
    aiCourseService.listOpenDrafts.mockResolvedValue([]);

    await expect(controller.listDrafts(req)).resolves.toEqual([]);

    expect(aiCourseService.listOpenDrafts).toHaveBeenCalledWith('w1');
  });

  it('generateCourse throws a ConflictException on a duplicate (P2002)', async () => {
    const { controller, aiCourseService } = setup();
    aiCourseService.start.mockRejectedValue({
      code: 'P2002',
      message: 'dup',
    });

    await expect(
      controller.generateCourse(req, { title: 'T' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('getLesson throws a NotFoundException when the lesson has no content file', async () => {
    const { controller, courseService } = setup();
    courseService.findLesson.mockResolvedValue({
      id: 'l1',
      workspaceId: 'w1',
      filePath: '',
    });

    await expect(controller.getLesson(req, 'l1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('getLesson returns the lesson with its markdown', async () => {
    const { controller, courseService, storageService } = setup();
    courseService.findLesson.mockResolvedValue({
      id: 'l1',
      workspaceId: 'w1',
      filePath: 'a/b.md',
    });
    storageService.downloadLessonMarkdown.mockResolvedValue('# Hi');

    const result = await controller.getLesson(req, 'l1');

    expect(result).toMatchObject({ id: 'l1', markdown: '# Hi' });
  });

  it('getLesson does not expose the workspace or the file path', async () => {
    const { controller, courseService, storageService } = setup();
    courseService.findLesson.mockResolvedValue({
      id: 'l1',
      moduleId: 'm1',
      title: 'Lesson 1',
      order: 1,
      workspaceId: 'w1',
      filePath: 'a/b.md',
      codeExamples: [],
      references: [],
    });
    storageService.downloadLessonMarkdown.mockResolvedValue('# Hi');

    const result = await controller.getLesson(req, 'l1');

    expect(result).not.toHaveProperty('workspaceId');
    expect(result).not.toHaveProperty('filePath');
    expect(result).toMatchObject({
      id: 'l1',
      title: 'Lesson 1',
      markdown: '# Hi',
    });
  });

  it('getLesson throws a NotFoundException when the lesson file is not there', async () => {
    const { controller, courseService, storageService } = setup();
    courseService.findLesson.mockResolvedValue({
      id: 'l1',
      workspaceId: 'w1',
      filePath: 'w1/c1/l1.md',
    });
    storageService.downloadLessonMarkdown.mockResolvedValue(null);

    await expect(controller.getLesson(req, 'l1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('getLesson looks the lesson up in the workspace of the caller', async () => {
    const { controller, courseService } = setup();
    courseService.findLesson.mockResolvedValue({
      id: 'l1',
      workspaceId: 'w1',
      filePath: '',
    });

    await expect(controller.getLesson(req, 'l1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(courseService.findLesson).toHaveBeenCalledWith('w1', 'l1');
  });

  it('findOne looks the course up in the workspace of the caller', async () => {
    const { controller, courseService } = setup();
    courseService.findOne.mockResolvedValue({ id: 'c1', workspaceId: 'w1' });

    await controller.findOne(req, 'c1');

    expect(courseService.findOne).toHaveBeenCalledWith('w1', 'c1');
  });

  it('create takes the workspace and the creator from the caller', async () => {
    const { controller, courseService, assessments } = setup();
    courseService.createCourse.mockResolvedValue({ id: 'c1' });

    await controller.create(req, {
      title: 'React',
      slug: 'react',
      description: 'd',
      targetSkills: [],
      modules: [
        {
          title: 'Basics',
          order: 1,
          lessons: [{ title: 'Introduction', order: 1 }],
        },
      ],
    });

    const [workspaceId, input] = courseService.createCourse.mock.calls[0] as [
      string,
      { createdById?: string; modules: { lessons: { filePath?: string }[] }[] },
    ];
    expect(workspaceId).toBe('w1');
    // A course made by hand asks for its final assessment at once.
    expect(assessments.requestForNewCourse).toHaveBeenCalledWith('w1', 'c1', 'PM001');
    expect(input.createdById).toBe('PM001');
    expect(input.modules[0]?.lessons[0]?.filePath).toBeUndefined();
  });
});

describe('CourseController create when the final assessment cannot be queued', () => {
  it('logs the failure and still returns the created course', async () => {
    const { controller, courseService, assessments } = setup();
    courseService.createCourse.mockResolvedValue({ id: 'c1' });
    assessments.requestForNewCourse.mockRejectedValue(new Error('queue down'));
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const dto = { title: 'React', slug: 'react', description: 'd', targetSkills: [], modules: [{ title: 'Basics', order: 1, lessons: [{ title: 'Introduction', order: 1 }] }] };
    await expect(controller.create({ user: { sub: 'PM001', workspaceId: 'w1' } } as never, dto as never)).resolves.toEqual({ id: 'c1' });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('queue down'));
    error.mockRestore();
  });
});

describe('CourseController roles', () => {
  /** The handler of a route, taken from the prototype. */
  const handlerOf = (name: string): object =>
    (CourseController.prototype as unknown as Record<string, object>)[name];

  /** Runs the real RolesGuard against the handler of the controller. */
  function guardFor(handler: unknown) {
    const reflector = {
      getAllAndOverride: (key: string, targets: unknown[]) =>
        key === ROLES_KEY && targets[0] === handler ? ['PM'] : undefined,
    };
    const guard = new RolesGuard(reflector as never);
    return (request: unknown) =>
      guard.canActivate({
        getHandler: () => handler,
        getClass: () => undefined,
        switchToHttp: () => ({ getRequest: () => request }),
      } as never);
  }

  it('the create and generate routes are PM only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handlerOf('create'))).toEqual(['PM']);
    expect(Reflect.getMetadata(ROLES_KEY, handlerOf('generateCourse'))).toEqual(
      ['PM'],
    );
  });

  it('the drafts list is PM only, and a USER is refused', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handlerOf('listDrafts'))).toEqual(['PM']);
    expect(() => guardFor(handlerOf('listDrafts'))(userReq)).toThrow();
    expect(guardFor(handlerOf('listDrafts'))(req)).toBe(true);
  });

  it('the course list is PM only, and a USER is refused', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handlerOf('findAll'))).toEqual(['PM']);
    expect(() => guardFor(handlerOf('findAll'))(userReq)).toThrow();
    expect(guardFor(handlerOf('findAll'))(req)).toBe(true);
  });

  it('the controller is behind the login guard', () => {
    expect(Reflect.getMetadata('__guards__', CourseController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
  });

  it('a USER is refused on POST /courses', () => {
    const canActivate = guardFor(handlerOf('create'));

    expect(() => canActivate(userReq)).toThrow();
  });

  it('a USER is refused on POST /courses/generate', () => {
    const canActivate = guardFor(handlerOf('generateCourse'));

    expect(() => canActivate(userReq)).toThrow();
  });

  it('a PM is allowed on POST /courses and on POST /courses/generate', () => {
    expect(guardFor(handlerOf('create'))(req)).toBe(true);
    expect(guardFor(handlerOf('generateCourse'))(req)).toBe(true);
  });

  it('final-assessment answers the PM with the state, and 404 for a course of another workspace', async () => {
    const { controller, assessments } = setup();
    assessments.stateForPm.mockResolvedValueOnce({ state: 'READY', questionCount: 12, durationMin: 48 }).mockResolvedValueOnce(null);
    await expect(controller.finalAssessment(req, 'c1')).resolves.toEqual({ state: 'READY', questionCount: 12, durationMin: 48 });
    expect(assessments.stateForPm).toHaveBeenCalledWith('w1', 'c1');
    await expect(controller.finalAssessment(req, 'other')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('CourseController: a trainee reads only the courses assigned to them', () => {
  const course = { id: 'c1', modules: [], slug: 'react' };

  it('GET /courses/:id: a USER without an assignment gets 404 and the course is never read', async () => {
    const { controller, courseService } = setup();
    courseService.assertAssignedTo.mockRejectedValue(new NotFoundException('Course not found'));
    await expect(controller.findOne(userReq, 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(courseService.assertAssignedTo).toHaveBeenCalledWith('w1', 'BS23001', 'c1');
    expect(courseService.findOne).not.toHaveBeenCalled();
  });

  it('GET /courses/:id: a USER with an assignment reads the course; a PM is not checked', async () => {
    const { controller, courseService } = setup();
    courseService.findOne.mockResolvedValue(course);
    await expect(controller.findOne(userReq, 'c1')).resolves.toMatchObject({ id: 'c1' });
    await controller.findOne(req, 'c1');
    expect(courseService.assertAssignedTo).toHaveBeenCalledTimes(1);
  });

  it('GET /courses/:id: the learner answer has the due date of their assignment (or null); the PM answer has none', async () => {
    const { controller, courseService } = setup();
    courseService.findOne.mockResolvedValue(course);
    courseService.assertAssignedTo.mockResolvedValueOnce({ dueDate: '2026-12-22' });
    await expect(controller.findOne(userReq, 'c1')).resolves.toMatchObject({ id: 'c1', dueDate: '2026-12-22' });
    courseService.assertAssignedTo.mockResolvedValueOnce({ dueDate: null });
    await expect(controller.findOne(userReq, 'c1')).resolves.toMatchObject({ dueDate: null });
    expect(await controller.findOne(req, 'c1')).not.toHaveProperty('dueDate');
  });

  it('GET /courses/slug/:slug: a USER without an assignment gets 404; a PM is not checked', async () => {
    const { controller, courseService } = setup();
    courseService.findBySlug.mockResolvedValue(course);
    courseService.assertAssignedTo.mockRejectedValue(new NotFoundException('Course not found'));
    await expect(controller.findBySlug(userReq, 'react')).rejects.toBeInstanceOf(NotFoundException);
    expect(courseService.assertAssignedTo).toHaveBeenCalledWith('w1', 'BS23001', 'c1');
    await expect(controller.findBySlug(req, 'react')).resolves.toMatchObject({ id: 'c1' });
  });

  it('GET /courses/lessons/:id: a USER without an assignment gets 404 before any unlock check or file read', async () => {
    const { controller, courseService, storageService } = setup();
    courseService.findLesson.mockResolvedValue({ id: 'l1', moduleId: 'm1', filePath: 'p', workspaceId: 'w1' });
    courseService.assertAssignedTo.mockRejectedValue(new NotFoundException('Course not found'));
    await expect(controller.getLesson(userReq, 'l1')).rejects.toBeInstanceOf(NotFoundException);
    expect(courseService.courseIdOfModule).toHaveBeenCalledWith('w1', 'm1');
    expect(courseService.assertModuleUnlockedFor).not.toHaveBeenCalled();
    expect(storageService.downloadLessonMarkdown).not.toHaveBeenCalled();
  });

  it('GET /courses/lessons/:id: a USER with an assignment reads it; a PM is not checked', async () => {
    const { controller, courseService, storageService } = setup();
    courseService.findLesson.mockResolvedValue({ id: 'l1', moduleId: 'm1', filePath: 'p', workspaceId: 'w1' });
    storageService.downloadLessonMarkdown.mockResolvedValue('# x');
    await expect(controller.getLesson(userReq, 'l1')).resolves.toMatchObject({ markdown: '# x' });
    await controller.getLesson(req, 'l1');
    expect(courseService.assertAssignedTo).toHaveBeenCalledTimes(1);
    expect(courseService.courseIdOfModule).toHaveBeenCalledTimes(1);
  });

  it('GET /courses/lessons/:id: an unassigned real lesson and a made-up id give the same 404 message', async () => {
    const { controller, courseService } = setup();
    courseService.findLesson.mockResolvedValueOnce({ id: 'l1', moduleId: 'm1', filePath: 'p', workspaceId: 'w1' });
    courseService.assertAssignedTo.mockRejectedValue(new NotFoundException('Course not found'));
    const unassigned = await controller.getLesson(userReq, 'l1').catch((e: unknown) => e);
    courseService.findLesson.mockRejectedValueOnce(new NotFoundException('Lesson not found'));
    const madeUp = await controller.getLesson(userReq, 'nope').catch((e: unknown) => e);
    expect(unassigned).toBeInstanceOf(NotFoundException);
    expect(madeUp).toBeInstanceOf(NotFoundException);
    expect((unassigned as NotFoundException).message).toBe((madeUp as NotFoundException).message);
    expect((unassigned as NotFoundException).getResponse()).toEqual((madeUp as NotFoundException).getResponse());
  });

  it('GET /courses/lessons/:id: a module with no course gives the same 404, and a locked module is still refused after the assignment check', async () => {
    const { controller, courseService } = setup();
    courseService.findLesson.mockResolvedValue({ id: 'l1', moduleId: 'm1', filePath: 'p', workspaceId: 'w1' });
    courseService.courseIdOfModule.mockResolvedValueOnce(null);
    await expect(controller.getLesson(userReq, 'l1')).rejects.toMatchObject({ message: 'Lesson not found' });
    courseService.assertModuleUnlockedFor.mockRejectedValue(new Error('locked'));
    await expect(controller.getLesson(userReq, 'l1')).rejects.toThrow('locked');
    expect(courseService.assertAssignedTo).toHaveBeenCalled();
  });
  it('DELETE /courses/:id and GET /courses/:id/delete-impact are PM only and use the workspace of the caller', async () => {
    const { controller, deletion } = setup();
    deletion.impact.mockResolvedValue({ assignees: 1, traineesStarted: 0, finalAssessmentAttempts: 0 });
    await expect(controller.deleteImpact(req, 'c1')).resolves.toEqual({ assignees: 1, traineesStarted: 0, finalAssessmentAttempts: 0 });
    await controller.deleteCourse(req, 'c1');
    expect(deletion.impact).toHaveBeenCalledWith('w1', 'c1');
    expect(deletion.delete).toHaveBeenCalledWith('w1', 'c1');
    for (const name of ['deleteImpact', 'deleteCourse'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, CourseController.prototype[name])).toEqual(['PM']);
    }
  });
});
