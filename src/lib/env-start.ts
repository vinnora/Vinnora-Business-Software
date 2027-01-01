/** Stops a production server that is missing settings, naming them. Server-only. */
import { envProblems } from './env';

export function checkEnvironment() {
  const problems = envProblems(process.env);
  if (!problems.length) return;
  console.error(`\nVinnora can't start: fix these server settings (see .env.example).\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  process.exit(1);
}
