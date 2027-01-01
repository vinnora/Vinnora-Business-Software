import { timingSafeEqual } from 'node:crypto';

/** The call carries "Authorization: Bearer <CRON_SECRET>". */
export function isCronCall(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return Boolean(secret) && got.length === want.length && timingSafeEqual(got, want);
}
