import { USER_RESOURCES, type ArchiveReason, type UserImportArchive, type UserImportSaveRequest, type UserImportSaveRow, type UserResource } from '@bs23/contracts';
import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

/** An empty text field (a form sends "" for a field left blank) is the same as no field. */
const emptyIsMissing = ({ value }: { value: unknown }): unknown => (value === '' ? undefined : value);

/** Body (the text fields next to the file) of POST /auth/accounts/imports/preview. */
export class PreviewImportDto {
    @IsOptional()
    @Transform(emptyIsMissing)
    @IsIn(USER_RESOURCES, { message: `userType must be one of: ${USER_RESOURCES.join(', ')}.` })
    userType?: UserResource;
}

/**
 * One row of the save body. Only the SHAPE is checked here (text is text, a number is a whole number): every rule about the
 * values, with its message for the PM, lives in the row checker, so a row with a long name gets the same answer as in the preview.
 * A field this class does not declare is stripped by the ValidationPipe whitelist.
 */
export class ImportRowDto implements UserImportSaveRow {
    @IsInt()
    @Min(1)
    rowNumber: number;

    @IsString()
    userId: string;

    /** "skip" on a new row: not checked and not saved. Default "add". */
    @IsOptional()
    @IsIn(['add', 'skip'], { message: 'decision must be add or skip.' })
    decision?: 'add' | 'skip';

    @IsOptional() @IsString() name?: string | null;
    @IsOptional() @IsString() email?: string | null;
    @IsOptional() @IsString() position?: string | null;
    @IsOptional() @IsString() customPosition?: string | null;
    @IsOptional() @IsString() attendanceMode?: string | null;
    @IsOptional() @IsString() resource?: string | null;
    @IsOptional() @IsString() onboardDate?: string | null;
    @IsOptional() @IsString() departureDate?: string | null;

    @IsOptional()
    @IsArray()
    @IsString({ each: true })
    teamIds?: string[] | null;

    @IsOptional() @IsString() expertise?: string | null;
    @IsOptional() @IsString() billType?: string | null;
    @IsOptional() @IsString() nonBilledSince?: string | null;
    @IsOptional() @IsString() sbu?: string | null;
    @IsOptional() @IsString() plannedStatus?: string | null;
    @IsOptional() @IsString() experience?: string | null;
    @IsOptional() @IsString() notes?: string | null;
}

/**
 * The users to archive in the same save. Only the SHAPE is checked here; the reason and the note are checked by `checkArchiveInput`
 * (the same messages as Archive user), and the users by the service.
 */
export class ImportArchiveDto implements UserImportArchive {
    @IsArray()
    @IsString({ each: true })
    userIds: string[];

    @IsOptional() @IsString() reason: ArchiveReason;
    @IsOptional() @IsString() note: string;
}

/** Body of POST /auth/accounts/imports: at least one row, and optionally the user type of the file and the users to archive. */
export class SaveImportDto implements UserImportSaveRequest {
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => ImportRowDto)
    rows: ImportRowDto[];

    @IsOptional()
    @IsIn(USER_RESOURCES, { message: `userType must be one of: ${USER_RESOURCES.join(', ')}.` })
    userType?: UserResource;

    @IsOptional()
    @ValidateNested()
    @Type(() => ImportArchiveDto)
    archive?: ImportArchiveDto;
}
