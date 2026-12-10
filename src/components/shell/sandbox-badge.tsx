import Link from 'next/link';
import { FlaskConical } from 'lucide-react';
import { backToLive } from '@/lib/sandbox/actions';

/** Shown in the header while signed in to a sandbox, so nobody mistakes it for the live workspace. */
export function SandboxBadge({ name, canDeploy }: { name: string; canDeploy: boolean }) {
  async function leave() {
    'use server';
    await backToLive();
  }
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-300 px-1.5 py-1 text-xs font-medium text-amber-950" title="Changes here don't affect the live workspace">
      <FlaskConical className="h-4 w-4" />
      <span className="hidden sm:inline">Sandbox</span>
      <span className="font-mono font-semibold">{name}</span>
      {canDeploy && (
        <Link href="/setup/deploy" className="ml-1 hidden rounded bg-amber-950/10 px-1.5 py-0.5 hover:bg-amber-950/20 lg:inline">
          Deploy to live
        </Link>
      )}
      <form action={leave}>
        <button className="rounded bg-amber-950/10 px-1.5 py-0.5 hover:bg-amber-950/20">Back to live</button>
      </form>
    </div>
  );
}
