import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AssignCourseDto } from '../../../../../src/modules/course/dto/assign-course.dto.js';
import { GenerateCourseDto } from '../../../../../src/modules/course/dto/generate-course.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

describe('GenerateCourseDto', () => {
  it('accepts a title', async () => {
    const result = await pipe.transform(
      { title: 'React' },
      {
        type: 'body',
        metatype: GenerateCourseDto,
      },
    );

    expect(result).toEqual({ title: 'React' });
  });

  it('trims the title', async () => {
    const result = await pipe.transform(
      { title: '  React  ' },
      {
        type: 'body',
        metatype: GenerateCourseDto,
      },
    );

    expect(result).toEqual({ title: 'React' });
  });

  it('rejects an empty title', async () => {
    await expect(
      pipe.transform(
        { title: '   ' },
        { type: 'body', metatype: GenerateCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects a title longer than 100 characters', async () => {
    await expect(
      pipe.transform(
        { title: 'a'.repeat(101) },
        {
          type: 'body',
          metatype: GenerateCourseDto,
        },
      ),
    ).rejects.toThrow();
  });

  it('rejects an unknown field', async () => {
    await expect(
      pipe.transform(
        { title: 'React', workspaceId: 'w1' },
        {
          type: 'body',
          metatype: GenerateCourseDto,
        },
      ),
    ).rejects.toThrow();
  });
});

describe('AssignCourseDto', () => {
  /** A body that passes the validation. */
  const validBody = { userId: 'BS23001' };

  it('accepts a body with a user id', async () => {
    const result = await pipe.transform(validBody, {
      type: 'body',
      metatype: AssignCourseDto,
    });

    expect(result).toEqual({ userId: 'BS23001' });
  });

  it('accepts a body with a user id and a due date', async () => {
    const result = await pipe.transform(
      { ...validBody, dueDate: '2099-01-31' },
      { type: 'body', metatype: AssignCourseDto },
    );

    expect(result).toEqual({ userId: 'BS23001', dueDate: '2099-01-31' });
  });

  it('trims the user id', async () => {
    const result = await pipe.transform(
      { userId: '  BS23001  ' },
      { type: 'body', metatype: AssignCourseDto },
    );

    expect(result).toEqual({ userId: 'BS23001' });
  });

  it('rejects a body without a user id', async () => {
    await expect(
      pipe.transform({}, { type: 'body', metatype: AssignCourseDto }),
    ).rejects.toThrow();
  });

  it('rejects an empty user id', async () => {
    await expect(
      pipe.transform(
        { userId: '   ' },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects a user id that is not an id', async () => {
    await expect(
      pipe.transform(
        { userId: 'BS 23001!' },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects a user id that is not a string', async () => {
    await expect(
      pipe.transform(
        { userId: 42 },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects a due date that is not a date as YYYY-MM-DD', async () => {
    await expect(
      pipe.transform(
        { ...validBody, dueDate: '31/01/2099' },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects an unknown field', async () => {
    await expect(
      pipe.transform(
        { ...validBody, workspaceId: 'w1' },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });

  it('rejects a body that chooses the course or the workspace', async () => {
    await expect(
      pipe.transform(
        {
          ...validBody,
          courseId: 'c1',
          workspaceId: 'w1',
          assignedById: 'PM001',
        },
        { type: 'body', metatype: AssignCourseDto },
      ),
    ).rejects.toThrow();
  });
});
