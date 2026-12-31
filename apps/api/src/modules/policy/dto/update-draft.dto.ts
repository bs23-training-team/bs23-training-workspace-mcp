import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import type { PolicyContent } from '@bs23/contracts';
import { MAX_TITLE_LENGTH } from '../policy-content.js';

/**
 * Body of PATCH /policy/drafts/:id. The outer shape is checked here; the sections are checked by
 * `validatePolicyContent` in the service, which also copies only known fields.
 */
export class UpdateDraftDto {
  /** The global pipe refuses a field this DTO does not declare, instead of dropping it (see AppValidationPipe). */
  static readonly forbidUnknownFields = true;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TITLE_LENGTH * 2)
  title?: string;

  @IsOptional()
  @IsObject()
  content?: PolicyContent;
}
