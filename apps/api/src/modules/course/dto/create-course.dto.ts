import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * A YouTube watch URL: https://www.youtube.com/watch?v=<11 characters> or
 * https://youtu.be/<11 characters>. Nothing else is accepted as a video.
 */
export const YOUTUBE_URL_PATTERN =
  /^https:\/\/(?:www\.)?youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$|^https:\/\/youtu\.be\/[A-Za-z0-9_-]{11}$/;

/** One lesson of a module. The file path is not accepted from the client: the server builds it. */
export class CreateLessonDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsArray()
  codeExamples?: unknown; // JSON data

  @IsInt()
  order: number;

  @IsOptional()
  @IsArray()
  references?: unknown; // JSON data
}

/** One module of a course. */
export class CreateModuleDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsInt()
  order: number;

  @IsOptional()
  @IsArray()
  @Matches(YOUTUBE_URL_PATTERN, { each: true })
  videos?: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateLessonDto)
  lessons: CreateLessonDto[];
}

/**
 * The body of POST /courses. The workspace is never taken from the body: the
 * controller always uses the workspace of the signed-in PM.
 */
export class CreateCourseDto {
  /** The global pipe refuses a field this DTO does not declare, instead of dropping it (see AppValidationPipe). */
  static readonly forbidUnknownFields = true;

  @IsString()
  title: string;

  @IsString()
  slug: string;

  @IsString()
  description: string;

  @IsArray()
  @IsString({ each: true })
  targetSkills: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateModuleDto)
  modules: CreateModuleDto[];
}
