import { connection } from 'next/server';
import { Suspense } from 'react';
import { rawRecord, str } from '@/lib/finance/system';
import { openHrToken } from '@/lib/hr/common';
import { adminForRecord } from '@/lib/hr/public';
import { interviewSlots } from '@/lib/hr/recruit';
import { BookInterview } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Book your interview' };

/** A candidate picks a free interview time; it goes on the interviewer's calendar. */
export default function InterviewPage(props: PageProps<'/hr/interview/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-white" />}>
      <Interview {...props} />
    </Suspense>
  );
}

async function Interview({ params }: PageProps<'/hr/interview/[token]'>) {
  await connection();
  const { token } = await params;
  const id = openHrToken('interview', token);
  const o = id ? await adminForRecord('Applicant', id) : null;
  if (!o || ['Hired', 'Rejected', 'Withdrawn'].includes(str(o.record.data.stage))) return <Gone />;
  const job = await rawRecord(o.cu.org.id, 'JobOpening', o.record.data.jobOpening);
  if (!job) return <Gone />;
  const tz = o.cu.org.timezone || 'Asia/Kolkata';
  const booked = str(o.record.data.interviewAt);
  const upcoming = booked > new Date().toISOString();
  const slots = (await interviewSlots(o.cu, job, o.record.id)).map((s) => ({ ...s, label: new Date(s.iso).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }) }));
  return (
    <PublicCard
      org={o.cu.org.name}
      title={`Interview for ${job.name}`}
      subtitle={
        <>
          Hello {o.record.name}. Choose a time that suits you ({tz.replace('_', ' ')}).
          {upcoming && <span className="mt-1 block font-medium">Booked: {new Date(booked).toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: tz })}. Pick another time to move it.</span>}
        </>
      }
    >
      <BookInterview token={token} slots={slots} />
    </PublicCard>
  );
}
