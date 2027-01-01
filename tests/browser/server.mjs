/** Starts the built app on a new, empty database called browser_test. Settings are made up; nothing leaves the machine. */
import { spawn } from 'node:child_process';
import pg from 'pg';

const server = process.env.TEST_DATABASE_URL;
if (!server) {
  console.error('Set TEST_DATABASE_URL to a Postgres server for tests');
  process.exit(1);
}
const admin = new pg.Client({ connectionString: server });
await admin.connect();
await admin.query('drop database if exists browser_test with (force)');
await admin.query('create database browser_test');
await admin.end();
const url = new URL(server);
url.pathname = '/browser_test';

const port = process.argv[2];
const off = Object.fromEntries(['RESEND_API_KEY', 'EMAIL_FROM', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'ANTHROPIC_API_KEY', 'ALERT_WEBHOOK_URL', 'ALERT_EMAIL', 'SIGNUP_INVITE_CODES', 'VINNORA_DEVELOPER_ORG_ID'].map((k) => [k, '']));
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', port], {
  stdio: 'inherit',
  env: { ...process.env, ...off, DATABASE_URL: url.href, APP_URL: `http://localhost:${port}`, AUTH_SECRET: 'browser-test-secret-'.repeat(3), FIELD_ENCRYPTION_KEY: 'browser-test-key-'.repeat(3), CRON_SECRET: 'browser-test' },
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => app.kill());
app.on('exit', (code) => process.exit(code ?? 0));
