import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

/** The body of POST /courses/generate: only the title of the course to write. */
export class GenerateCourseDto {
  /** The global pipe refuses a field this DTO does not declare, instead of dropping it (see AppValidationPipe). */
  static readonly forbidUnknownFields = true;

  /** The title the AI writes the outline from. Surrounding spaces are removed. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title: string;
}
