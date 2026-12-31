import { ASSESSMENT_MINUTES_MAX, ASSESSMENT_MINUTES_MIN, CENTRAL_RND_LIMITS } from '@bs23/contracts';
import { Transform } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsEmail,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;

/**
 * Add Trainee (PRD FR-DIR-04). Resource and legacy assessment settings are optional. workspaceId, pmId and role are NOT accepted: the trainee
 * always joins the signed-in PM's workspace and is managed by that PM (unknown
 * fields are stripped by the ValidationPipe whitelist).
 */
export class CreateTraineeDto {
    /** Trainee ID, e.g. BS23001. Stored upper case. */
    @Transform(trim)
    @IsString()
    @IsNotEmpty()
    @MaxLength(32)
    userId: string;

    @Transform(trim)
    @IsString()
    @IsNotEmpty()
    @MaxLength(120)
    name: string;

    @Transform(trim)
    @IsEmail()
    @MaxLength(254)
    email: string;

    /** Chosen by the PM; the trainee must change it at first sign-in. */
    @IsString()
    @MinLength(8)
    @MaxLength(128)
    temporaryPassword: string;

    @IsIn(['FRONTEND', 'BACKEND', 'FULLSTACK', 'QA', 'OTHER'])
    position: string;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(100)
    customPosition?: string;

    @IsIn(['PHYSICAL', 'ONLINE'])
    attendanceMode: string;

    /** YYYY-MM-DD */
    @IsString()
    @MaxLength(10)
    onboardDate: string;

    /**
     * YYYY-MM-DD, after the onboarding date. Required for every resource except CENTRAL_RND, whose users may have none
     * (empty or left out). A date that is sent is checked for every resource.
     */
    @ValidateIf(
        (object: CreateTraineeDto) =>
            object.resource !== 'CENTRAL_RND' ||
            (object.departureDate !== undefined && object.departureDate !== null && object.departureDate !== ''),
    )
    @IsString()
    @MaxLength(10)
    departureDate?: string | null;

    /** Default TRAINEE. */
    @IsOptional()
    @IsIn(['TRAINEE', 'CENTRAL_RND', 'INDUSTRIAL_ATTACHMENT', 'SBU'])
    resource?: string;

    /** Optional: any of the acting PM's own teams. A user can be added with no team and join one later. */
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(50)
    @IsString({ each: true })
    @MaxLength(64, { each: true })
    teamIds?: string[];

    @ValidateIf((_object, value) => value !== undefined)
    @IsInt()
    @Min(ASSESSMENT_MINUTES_MIN)
    @Max(ASSESSMENT_MINUTES_MAX)
    skillAssessmentMinutes?: number;

    @ValidateIf((_object, value) => value !== undefined)
    @IsInt()
    @Min(1)
    @Max(1000)
    skillAssessmentMarks?: number;

    // Central R&D details: all optional, kept as the PM writes them (the service trims, turns "" into null and checks the date).
    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.expertise)
    expertise?: string | null;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.billType)
    billType?: string | null;

    /** YYYY-MM-DD */
    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(10)
    nonBilledSince?: string | null;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.sbu)
    sbu?: string | null;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.plannedStatus)
    plannedStatus?: string | null;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.experience)
    experience?: string | null;

    @IsOptional()
    @Transform(trim)
    @IsString()
    @MaxLength(CENTRAL_RND_LIMITS.notes)
    notes?: string | null;
}
