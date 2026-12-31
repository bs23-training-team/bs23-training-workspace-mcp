import { Catch, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { reportUnexpectedError, requestOfHost } from './error-reporting.js';

/**
 * The global exception filter. It reports an unexpected error (see `reportUnexpectedError`: nothing when reports are off, never a 4xx)
 * and then lets Nest answer exactly as it did before: the status, the body and the log line are Nest's own.
 *
 * A controller that has its own filter answers before this one, so those filters call `reportUnexpectedError` themselves
 * (the sprint filters and the growth filter).
 */
@Catch()
export class ErrorReportingFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    reportUnexpectedError(exception, requestOfHost(host));
    super.catch(exception, host);
  }
}
