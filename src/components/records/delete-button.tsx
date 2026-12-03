'use client';

import { Trash2 } from 'lucide-react';
import { deleteRecordAction } from '@/lib/data/actions';

export function DeleteRecordButton({ app, object, id, label }: { app: string; object: string; id: string; label: string }) {
  return (
    <form
      action={deleteRecordAction}
      onSubmit={(e) => {
        if (!confirm(`Delete this ${label.toLowerCase()}? It goes to the Recycle Bin and can be restored for 15 days.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="app" value={app} />
      <input type="hidden" name="object" value={object} />
      <input type="hidden" name="id" value={id} />
      <button className="btn-danger">
        <Trash2 className="h-4 w-4" /> Delete
      </button>
    </form>
  );
}
