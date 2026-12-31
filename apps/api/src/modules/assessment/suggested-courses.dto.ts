import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** The body of POST /assessment/suggestions/assign. The workspace and the PM come from the signed-in PM, never from the body. */
export class AssignSuggestedCourseDto {
  static readonly forbidUnknownFields = true;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  courseId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_-]+$/, { each: true, message: 'userIds must contain only letters, digits, dashes and underscores.' })
  userIds: string[];

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate must be a date as YYYY-MM-DD.' })
  dueDate?: string;
}

/** The body of POST /assessment/suggestions/dismiss: the normalized title (`key`) of a card of the board. */
export class DismissSuggestedCourseDto {
  static readonly forbidUnknownFields = true;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  key: string;
}
