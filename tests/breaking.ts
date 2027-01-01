import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { RecordError } from '@/lib/data/records';
import type { workspace } from './helpers';

const TABLES = ['records', 'record_history', 'automation_runs', 'outbox', 'audit_events', 'objects', 'request_keys'];

/** A database that can be told to fail at any write, to see what is left of a change that breaks there. */
export async function breaking(db: Awaited<ReturnType<typeof workspace>>['db']) {
  await db.execute(sql`create sequence test_writes`);
  await db.execute(sql`create table test_fail (at int not null)`);
  await db.execute(sql`insert into test_fail values (0)`);
  await db.execute(sql`create function test_fail_write() returns trigger language plpgsql as $$ begin
    if (select at from test_fail) > 0 and nextval('test_writes') = (select at from test_fail) then raise exception 'the disk is full'; end if;
    return coalesce(new, old); end $$`);
  for (const t of TABLES) await db.execute(sql.raw(`create trigger test_fail_${t} before insert or update or delete on ${t} for each row execute function test_fail_write()`));

  /** Everything the workspace holds, as one fingerprint. */
  const snapshot = async () => {
    const out: Record<string, unknown> = {};
    for (const t of TABLES) out[t] = (await db.execute(sql.raw(`select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x`)) as unknown as { rows: unknown[] }).rows[0];
    return out;
  };
  /** From now on the n-th write to the database fails; 0 turns that off. */
  const failAt = async (n: number) => {
    await db.execute(sql`select setval('test_writes', 1, false)`);
    await db.execute(sql`update test_fail set at = ${n}`);
  };
  const writes = async () => Number((await db.execute(sql`select case when is_called then last_value else 0 end n from test_writes`) as unknown as { rows: { n: number }[] }).rows[0].n);

  /**
   * Makes each write of the change fail in turn and checks that nothing is left of it, until it gets
   * through. An action tells of it in its answer, a save by throwing.
   */
  async function everyStep(prepare: () => Promise<() => Promise<unknown>>, complete: () => Promise<void>) {
    let failed = 0;
    for (let n = 1; n < 400; n++) {
      const change = await prepare();
      const before = await snapshot();
      await failAt(n);
      const error = await change().then(
        (r) => ((r as { ok?: boolean } | undefined)?.ok === false ? new RecordError((r as { error: string }).error) : null),
        (e) => e as Error,
      );
      const count = await writes();
      await failAt(0);
      if (error) {
        failed++;
        expect(error).toBeInstanceOf(RecordError);
        expect(error.message).toMatch(/nothing was saved/);
        expect(await snapshot()).toEqual(before);
      } else await complete();
      if (count < n) return { steps: n - 1, failed };
    }
    throw new Error('Never got through');
  }
  return { snapshot, failAt, everyStep };
}
