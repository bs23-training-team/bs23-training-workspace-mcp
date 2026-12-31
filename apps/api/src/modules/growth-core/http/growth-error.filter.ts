import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { reportUnexpectedError, requestOfHost } from '../../../observability/error-reporting.js';
import { GrowthError } from '../errors.js';

/** HTTP status per error code (the codes of the gamification SRS, section 7.1). */
const STATUS: Record<string, number> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  FORBIDDEN_SCOPE: 403,
  NOT_FOUND: 404,
  // 409: the thing is already in that state
  BAD_TRANSITION: 409,
  NAME_TAKEN: 409,
  ALREADY_AWARDED: 409,
  ALREADY_REVOKED: 409,
  ALREADY_RETIRED: 409,
  ALREADY_FROZEN: 409,
  BADGE_RETIRED: 409,
  // 422: the request is understood but a rule refuses it
  REASON_REQUIRED: 422,
  EVIDENCE_REQUIRED: 422,
  MESSAGE_REQUIRED: 422,
  NAME_REQUIRED: 422,
  BADGE_RULE: 422,
  NOT_SPECIAL: 422,
  RULE_VALUE: 422,
  LEVELS_EMPTY: 422,
  LEVEL_NAME: 422,
  LEVEL_NAME_DUP: 422,
  LEVEL_XP: 422,
  LEVEL_FIRST: 422,
  LEVEL_ORDER: 422,
  TARGET: 422,
  REWARD: 422,
  COUNT: 422,
  NEGATIVE_TOTAL: 422,
  AMOUNT: 422,
  SELF_KUDOS: 422,
  USER_ARCHIVED: 422,
  SEND_LIMIT: 422,
  COOLDOWN: 422,
  DATES: 422,
  NO_PROGRESS: 422,
  // 500: a setup problem, never the caller's fault
  NO_RULE: 500,
  INTERNAL: 500,
};

/**
 * Turns a GrowthError into `{ error: { code, message } }` with the right status. Any other
 * error is not caught here, so Nest answers 500 without leaking its message. (The shared error
 * format belongs to identity; this keeps the same envelope shape so it can be swapped later.)
 */
@Catch(GrowthError)
export class GrowthErrorFilter implements ExceptionFilter {
  catch(error: GrowthError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = STATUS[error.code] ?? 500;
    if (status === 500) reportUnexpectedError(error, requestOfHost(host));
    response.status(status).json({
      error: { code: STATUS[error.code] ? error.code : 'INTERNAL', message: status === 500 ? 'Something went wrong' : error.message },
    });
  }
}
