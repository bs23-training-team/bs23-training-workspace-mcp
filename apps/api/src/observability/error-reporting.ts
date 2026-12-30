import type { ArgumentsHost } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { ErrorEvent, NodeOptions } from '@sentry/node';

/**
 * Error reports for the API (Sentry). OFF unless SENTRY_DSN is set. Read apps/api/README.md ("Error reports (Sentry)") for what is
 * sent and what never is.
 *
 * Three layers keep personal data out, so a mistake in one does not leak:
 *  1. Nothing is collected in the first place: no default PII, no breadcrumbs, no traces, no request data, no host name.
 *  2. Only an unexpected error is reported (`isUnexpected`): a 4xx answer is the caller's doing and carries their input.
 *  3. `scrubEvent` rebuilds every event from an allow-list of fields before it leaves, with the route PATTERN
 *     (`/directory/users/:userId`) in place of the real address.
 */

/** The part of the Sentry SDK this file uses. Tests hand in a fake. */
export interface ErrorReportingSdk {
  init(options: NodeOptions): unknown;
  withScope(callback: (scope: { setTag(key: string, value: string): unknown }) => void): void;
  captureException(error: unknown): unknown;
}

/** What the event says about a request whose route could not be named. Never the real address. */
export const UNKNOWN_ROUTE = '(no route)';

let activeSdk: ErrorReportingSdk | undefined;

/**
 * Starts error reports when SENTRY_DSN is set (not empty). Returns whether they are on. Without a DSN nothing is started and nothing
 * is ever sent (a second call with no DSN also switches an earlier start off, which is how a test cleans up). The DSN is never logged.
 *
 * `overrides` is for tests (a transport that keeps the event in memory, so no network is used).
 */
export function initErrorReporting(
  env: { SENTRY_DSN?: string | undefined; SENTRY_ENVIRONMENT?: string | undefined; NODE_ENV?: string | undefined },
  sdk: ErrorReportingSdk = Sentry,
  overrides: Partial<NodeOptions> = {},
): boolean {
  const dsn = env.SENTRY_DSN?.trim() ?? '';
  if (dsn === '') {
    activeSdk = undefined;
    return false;
  }
  sdk.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || env.NODE_ENV || 'development',
    // Nothing but errors: no PII, no breadcrumbs, no tracing, no profiling, no logs or metrics, no host name, no client reports.
    sendDefaultPii: false,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    enableLogs: false,
    enableMetrics: false,
    includeServerName: false,
    sendClientReports: false,
    includeLocalVariables: false,
    attachStacktrace: false,
    // The SDK would otherwise set up OpenTelemetry, ESM hooks and patch fetch error messages. None of that is needed for errors, and a
    // fetch error must keep the message the code sees.
    skipOpenTelemetrySetup: true,
    registerEsmLoaderHooks: false,
    enhanceFetchErrorMessages: false,
    // No default integrations: they would add request data, console breadcrumbs, process handlers and more. Only the cause chain.
    defaultIntegrations: false,
    integrations: [Sentry.linkedErrorsIntegration()],
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: () => null,
    ...overrides,
  });
  activeSdk = sdk;
  return true;
}

/** The HTTP status an error stands for, or undefined when it is not an HTTP error. */
function httpStatusOf(error: unknown): number | undefined {
  if (error instanceof HttpException) return error.getStatus();
  // Errors raised by the Express middleware (a body that is too large, a bad charset) carry their status under these names.
  if (typeof error === 'object' && error !== null) {
    const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
    for (const value of [status, statusCode]) {
      if (typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599) return value;
    }
  }
  return undefined;
}

/** An error worth a report: anything that is not an answer to a bad request. A 4xx HttpException is never sent. */
export function isUnexpected(error: unknown): boolean {
  const status = httpStatusOf(error);
  return status === undefined || status >= 500;
}

/**
 * The route pattern Express matched (`/directory/users/:userId`), never the real address. When no route matched, a fixed text.
 * The query string is never part of a pattern.
 */
export function routePatternOf(request: unknown): string {
  const route = (request as { route?: { path?: unknown } } | null | undefined)?.route;
  return typeof route?.path === 'string' && route.path.startsWith('/') ? route.path : UNKNOWN_ROUTE;
}

function methodOf(request: unknown): string | undefined {
  const method = (request as { method?: unknown } | null | undefined)?.method;
  return typeof method === 'string' && /^[A-Z]{3,7}$/.test(method) ? method : undefined;
}

/** The request of an HTTP host, or undefined for a host that has none (a test double, another transport). */
export function requestOfHost(host: ArgumentsHost): unknown {
  try {
    const http = host.switchToHttp();
    return typeof http.getRequest === 'function' ? http.getRequest() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reports an unexpected error. Does nothing when reports are off or when the error is an answer to a bad request (a 4xx). It never
 * throws: a broken report must not change the answer the caller gets.
 */
export function reportUnexpectedError(error: unknown, request?: unknown): void {
  const sdk = activeSdk;
  if (!sdk || !isUnexpected(error)) return;
  try {
    sdk.withScope((scope) => {
      scope.setTag('route', routePatternOf(request));
      const method = methodOf(request);
      if (method) scope.setTag('method', method);
      sdk.captureException(error);
    });
  } catch {
    // Reporting is best effort.
  }
}

/** Text that looks like personal data or a secret, masked. Every pattern here is a made-up-data friendly shape, not a promise to find all. */
const MASKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/\S+/gi, '[connection string]'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@\S+/gi, '[url with a login]'],
  [/\bBearer\s+\S+/gi, 'Bearer [token]'],
  [/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g, '[token]'],
  [/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g, '[email]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]'],
  [/\b(?:BS|PM)\d{3,}\b/gi, '[user id]'],
  [/\b[\w-]{32,}\b/g, '[token]'],
];

const MAX_MESSAGE_LENGTH = 300;

/** The first line of an error message, with the shapes above masked. Later lines are dropped: they are where a query's values land. */
export function maskMessage(message: string): string {
  const firstLine = message.split(/\r?\n/, 1)[0] ?? '';
  let text = firstLine.slice(0, MAX_MESSAGE_LENGTH * 2);
  for (const [pattern, replacement] of MASKS) text = text.replace(pattern, replacement);
  return text.slice(0, MAX_MESSAGE_LENGTH);
}

type Frame = NonNullable<NonNullable<NonNullable<ErrorEvent['exception']>['values']>[number]['stacktrace']>['frames'];

/** The part of a file path that is the same on every machine: from `apps/api/` or from the last `node_modules/`. Never a home folder. */
export function shortFilename(filename: string | undefined): string | undefined {
  if (filename === undefined || filename.startsWith('node:')) return filename;
  const normal = filename.replaceAll('\\', '/');
  const app = normal.indexOf('/apps/api/');
  if (app >= 0) return normal.slice(app + 1);
  const modules = normal.lastIndexOf('/node_modules/');
  if (modules >= 0) return normal.slice(modules + 1);
  return /^(?:\/|[A-Za-z]:\/)/.test(normal) ? `…/${normal.slice(normal.lastIndexOf('/') + 1)}` : normal;
}

/** Only where in the code it happened. Not the variables, not the surrounding source, not the folders of the machine. */
function scrubFrames(frames: Frame): Frame {
  return frames?.map((frame) => ({
    filename: shortFilename(frame.filename),
    function: frame.function,
    module: frame.module,
    lineno: frame.lineno,
    colno: frame.colno,
    in_app: frame.in_app,
  }));
}

/**
 * The event as it leaves the server: rebuilt from an allow-list, so a field a later SDK version adds is NOT sent until it is added
 * here on purpose. Kept: the error type and a masked first line of its message, the code position, the level, the time, the SDK name,
 * the environment and release, the route pattern and the method. Everything else (request body, cookies, headers, query string, user,
 * breadcrumbs, extra data, server name, contexts) is dropped, and the real address is replaced by the route pattern.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const route = typeof event.tags?.route === 'string' ? event.tags.route : UNKNOWN_ROUTE;
  const method = typeof event.tags?.method === 'string' ? event.tags.method : undefined;
  const clean: ErrorEvent = {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    sdk: event.sdk ? { name: event.sdk.name, version: event.sdk.version } : undefined,
    transaction: method ? `${method} ${route}` : route,
    tags: method ? { route, method } : { route },
    request: method ? { method, url: route } : { url: route },
    exception: event.exception && {
      values: event.exception.values?.map((value) => ({
        type: value.type,
        value: value.value === undefined ? undefined : maskMessage(value.value),
        mechanism: value.mechanism && { type: value.mechanism.type, handled: value.mechanism.handled },
        stacktrace: value.stacktrace && { frames: scrubFrames(value.stacktrace.frames) },
      })),
    },
  };
  // A message-only event (no exception) keeps the masked text and nothing else.
  if (event.message !== undefined) clean.message = maskMessage(event.message);
  return clean;
}
