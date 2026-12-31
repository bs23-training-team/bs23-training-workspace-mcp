import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { Transform } from 'class-transformer';

/**
 * The body of POST /courses/:id/assignments.
 *
 * Only the User id of the trainee and the day the assignment is due are taken from the client.
 * The workspace, the course and the PM who does the assignment come from the signed-in PM, never
 * from the body.
 */
export class AssignCourseDto {
  /** The global pipe refuses a field this DTO does not declare, instead of dropping it (see AppValidationPipe). */
  static readonly forbidUnknownFields = true;

  /** The User id of the trainee, e.g. "BS23001". Surrounding spaces are removed. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'userId must contain only letters, digits, dashes and underscores.',
  })
  userId: string;

  /** The day the assignment is due, as "YYYY-MM-DD". Optional: an assignment has no due date. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dueDate must be a date as YYYY-MM-DD.',
  })
  dueDate?: string;
}
