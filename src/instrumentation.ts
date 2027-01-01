/** Runs once when the server starts, before the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production') {
    const { checkEnvironment } = await import('./lib/env-start');
    checkEnvironment();
  }
}
