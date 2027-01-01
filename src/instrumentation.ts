import type { Instrumentation } from 'next';

/** Runs once when the server starts, before the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production') {
    const { checkEnvironment } = await import('./lib/env-start');
    checkEnvironment();
    const { startWatching } = await import('./lib/ops/watch');
    startWatching();
    const { startScheduler } = await import('./lib/ops/scheduler');
    startScheduler();
  }
}

/** Every page, action or address that failed without handling it. The route, not the address: that can hold a private link. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // A browser tab from before an update; the person only has to reload.
  if (err instanceof Error && /Failed to find Server Action/.test(err.message)) return;
  const { reportError } = await import('./lib/ops/report');
  reportError('request', err, `${request.method} ${context.routePath} (${context.routeType})`);
};
