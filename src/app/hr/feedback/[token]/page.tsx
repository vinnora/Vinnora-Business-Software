import { connection } from 'next/server';
import { Suspense } from 'react';
import { openHrToken } from '@/lib/hr/common';
import { adminForRecord } from '@/lib/hr/public';
import { feedbackQuestions } from '@/lib/hr/appraisal';
import { FeedbackForm } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Feedback' };

/** 360° feedback on a colleague, from a private link. */
export default function FeedbackPage(props: PageProps<'/hr/feedback/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-xl animate-pulse rounded-xl bg-white" />}>
      <Feedback {...props} />
    </Suspense>
  );
}

async function Feedback({ params }: PageProps<'/hr/feedback/[token]'>) {
  await connection();
  const { token } = await params;
  const id = openHrToken('feedback', token);
  const o = id ? await adminForRecord('AppraisalFeedback', id) : null;
  if (!o) return <Gone />;
  if (o.record.data.status !== 'Requested') return <Gone text="Thank you, your answer is already in." />;
  const { emp, questions } = await feedbackQuestions(o.cu.org.id, o.record);
  return (
    <PublicCard org={o.cu.org.name} title={`Feedback on ${emp?.name ?? 'a colleague'}`} subtitle="Your answers go to their manager and HR for the appraisal.">
      <FeedbackForm token={token} questions={questions} />
    </PublicCard>
  );
}
