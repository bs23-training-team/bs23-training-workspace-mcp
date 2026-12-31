import { IsBoolean, IsOptional } from 'class-validator';

/**
 * Mark one lesson as done.
 *
 * `videoCompletedAt` is optional: a lesson can be finished by reading it, by watching the video,
 * or by both.
 */
export class CompleteLessonDto {
    /** True when the video of the lesson was watched to the end. */
    @IsOptional()
    @IsBoolean()
    videoCompleted?: boolean;
}
