import * as Sentry from "@sentry/react";

/**
 * Optional, opt-in client-side error monitoring via Sentry.
 *
 * This app is self-hosted and single-user, so it must never "phone home"
 * unless the user explicitly opts in by setting `VITE_SENTRY_DSN`. When the
 * DSN is unset, every export here is a no-op.
 *
 * PII scrubbing: only error messages, stack traces, and minimal protocol
 * metadata are sent. The allowlist below reconstructs events so integrations
 * cannot accidentally add inventory data through another event field.
 */

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

export const isSentryEnabled = Boolean(dsn);

const sanitizeFilename = (filename: string | undefined): string | undefined =>
  filename?.replace(/[?#].*$/, "");

export const sanitizeSentryEvent = (event: Sentry.ErrorEvent): Sentry.ErrorEvent => {
  const sanitized = {} as Sentry.ErrorEvent;

  if (event.event_id !== undefined) sanitized.event_id = event.event_id;
  if (event.timestamp !== undefined) sanitized.timestamp = event.timestamp;
  if (event.platform !== undefined) sanitized.platform = event.platform;
  if (event.level !== undefined) sanitized.level = event.level;
  if (event.message !== undefined) sanitized.message = event.message;

  const values = event.exception?.values;
  if (values) {
    sanitized.exception = {
      values: values.map((exception) => ({
        ...(exception.type !== undefined ? { type: exception.type } : {}),
        ...(exception.value !== undefined ? { value: exception.value } : {}),
        ...(exception.stacktrace
          ? {
              stacktrace: {
                frames: exception.stacktrace.frames?.map((frame) => ({
                  ...(sanitizeFilename(frame.filename) !== undefined
                    ? { filename: sanitizeFilename(frame.filename) }
                    : {}),
                  ...(frame.function !== undefined ? { function: frame.function } : {}),
                  ...(frame.module !== undefined ? { module: frame.module } : {}),
                  ...(frame.lineno !== undefined ? { lineno: frame.lineno } : {}),
                  ...(frame.colno !== undefined ? { colno: frame.colno } : {}),
                  ...(frame.in_app !== undefined ? { in_app: frame.in_app } : {}),
                })),
              },
            }
          : {}),
      })),
    };
  }

  return sanitized;
};

export const createSentryOptions = (dsn: string): Parameters<typeof Sentry.init>[0] => ({
  dsn,
  environment: import.meta.env.MODE,
  // No tracing/replay or collection of sensitive context; the SDK's v11
  // defaults are more permissive. Fail typecheck on newly added categories.
  tracesSampleRate: 0,
  // SDK v11 defaults to one session per page; retain v10 route sessions
  // if a release is configured. All other default integrations stay enabled.
  integrations: [Sentry.browserSessionIntegration({ lifecycle: "route" })],
  dataCollection: {
    userInfo: false,
    hostName: false,
    cookies: false,
    httpHeaders: { request: false, response: false },
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
    frameContextLines: 0,
  } satisfies Sentry.ExhaustiveDataCollection,
  maxBreadcrumbs: 0,
  beforeBreadcrumb: () => null,
  beforeSend: sanitizeSentryEvent,
});

export const initSentry = (): void => {
  if (!dsn) return;
  Sentry.init(createSentryOptions(dsn));
};

export const reportError = (error: Error): void => {
  if (!dsn || !(error instanceof Error)) return;
  Sentry.captureException(error);
};
