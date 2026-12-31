import { ForbiddenException, HttpException, type ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GrowthError } from '../../../src/modules/growth-core/errors.js';
import { GrowthErrorFilter } from '../../../src/modules/growth-core/http/growth-error.filter.js';
import { SprintError } from '../../../src/modules/sprint/errors.js';
import { SprintErrorFilter, SprintUnexpectedErrorFilter, SprintValidationFilter } from '../../../src/modules/sprint/http/sprint-error.filter.js';
import { type ErrorReportingSdk, initErrorReporting } from '../../../src/observability/error-reporting.js';

/**
 * The sprint and growth controllers have filters of their own, which answer before the global one. Each must still report an
 * unexpected error, and only that.
 */
function setup() {
  const captured: unknown[] = [];
  const tags: Array<Record<string, string>> = [];
  const sdk: ErrorReportingSdk = {
    init: vi.fn(),
    withScope(callback) {
      const current: Record<string, string> = {};
      callback({ setTag: (key, value) => void (current[key] = value) });
      tags.push(current);
    },
    captureException: (error) => void captured.push(error),
  };
  initErrorReporting({ SENTRY_DSN: 'https://publickey@sentry.invalid/1' }, sdk);
  const response = { status: () => response, json: () => response };
  const request = { method: 'POST', url: '/sprint/tasks/BS23001', route: { path: '/sprint/tasks/:taskId' } };
  const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => request }) } as unknown as ArgumentsHost;
  return { captured, tags, host };
}

afterEach(() => void initErrorReporting({}));

describe('SprintUnexpectedErrorFilter', () => {
  it('reports what it answers with a 500', () => {
    const { captured, tags, host } = setup();
    const failure = new Error('database unreachable');
    new SprintUnexpectedErrorFilter().catch(failure, host);
    expect(captured).toEqual([failure]);
    expect(tags).toEqual([{ route: '/sprint/tasks/:taskId', method: 'POST' }]);
  });
});

describe('SprintErrorFilter', () => {
  it('reports an INTERNAL error and no other', () => {
    const { captured, host } = setup();
    new SprintErrorFilter().catch(new SprintError('FORBIDDEN', 'no'), host);
    new SprintErrorFilter().catch(new SprintError('VALIDATION_ERROR', 'no'), host);
    new SprintErrorFilter().catch(new SprintError('CELL_CONFLICT', 'no'), host);
    expect(captured).toEqual([]);
    const failure = new SprintError('INTERNAL', 'broken');
    new SprintErrorFilter().catch(failure, host);
    expect(captured).toEqual([failure]);
  });
});

describe('SprintValidationFilter', () => {
  it('reports a 5xx HttpException and not a 4xx', () => {
    const { captured, host } = setup();
    new SprintValidationFilter().catch(new ForbiddenException(), host);
    new SprintValidationFilter().catch(new HttpException('bad', 400), host);
    expect(captured).toEqual([]);
    const failure = new HttpException('down', 503);
    new SprintValidationFilter().catch(failure, host);
    expect(captured).toEqual([failure]);
  });
});

describe('GrowthErrorFilter', () => {
  it('reports a 500 code and not a rule that refused the request', () => {
    const { captured, host } = setup();
    new GrowthErrorFilter().catch(new GrowthError('NOT_FOUND', 'no'), host);
    new GrowthErrorFilter().catch(new GrowthError('REASON_REQUIRED', 'no'), host);
    expect(captured).toEqual([]);
    const failure = new GrowthError('NO_RULE', 'setup problem');
    new GrowthErrorFilter().catch(failure, host);
    expect(captured).toEqual([failure]);
  });
});
