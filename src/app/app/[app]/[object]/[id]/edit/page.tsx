import { redirect } from 'next/navigation';

/** Records are edited in place on their own page (the Edit button there); old links to this address go to it. */
export default async function EditRecordPage({ params }: { params: Promise<{ app: string; object: string; id: string }> }) {
  const { app, object, id } = await params;
  redirect(`/app/${app}/${object}/${id}?edit=record`);
}
