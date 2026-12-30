import type { UserImportSaveRequest, UserImportSaveRow } from '@bs23/contracts';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsOptional, IsString, Min, ValidateNested } from 'class-validator';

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

/** Body of POST /auth/accounts/imports: at least one row. */
export class SaveImportDto implements UserImportSaveRequest {
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => ImportRowDto)
    rows: ImportRowDto[];
}
