import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { isId, str } from '@/lib/finance/system';
import { parseWorksheet } from '@/lib/manufacturing/quality';
import { orgForToken } from '@/lib/hr/public';
import { publishedJobs } from '@/lib/hr/recruit';
import { ApplyForm } from '@/components/hr/public-forms';
import { Gone, PublicCard } from '@/components/hr/public-shell';

export const metadata = { title: 'Careers' };

/** The careers page: published job openings and the application form. ?source=LinkedIn counts applications by job site. */
export default function CareersPage(props: PageProps<'/hr/careers/[token]'>) {
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-3xl animate-pulse rounded-xl bg-white" />}>
      <Careers {...props} />
    </Suspense>
  );
}

const SOURCES = ['LinkedIn', 'Naukri', 'Indeed', 'Employee Referral', 'Campus', 'Other'];

async function Careers({ params, searchParams }: PageProps<'/hr/careers/[token]'>) {
  await connection();
  const { token } = await params;
  const sp = await searchParams;
  const cu = await orgForToken('careers', token);
  if (!cu) return <Gone text="This careers page isn’t open." />;
  const jobs = await publishedJobs(cu.org.id);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const raw = one(sp.source);
  const source = SOURCES.find((s) => s.toLowerCase() === raw.toLowerCase()) ?? 'Careers Page';
  const keep = source !== 'Careers Page' ? `&source=${encodeURIComponent(source)}` : '';
  const job = isId(one(sp.job)) ? jobs.find((j) => j.id === one(sp.job)) : undefined;
  if (job) {
    const qs = parseWorksheet(job.data.screeningQuestions).map((q) => ({ key: q.key, text: q.text, kind: q.kind, options: q.kind === 'yes/no' ? ['Yes', 'No'] : [] }));
    return (
      <PublicCard wide org={cu.org.name} title={job.name} subtitle={[str(job.data.location), str(job.data.workMode), str(job.data.employmentType), str(job.data.experience)].filter(Boolean).join(' · ')}>
        <p className="mb-4 text-sm">
          <Link className="text-blue-700 hover:underline" href={`/hr/careers/${token}?${keep.slice(1)}`}>
            ← All openings
          </Link>
        </p>
        {str(job.data.jobDescription) && <div className="mb-6 whitespace-pre-line text-sm leading-relaxed">{str(job.data.jobDescription)}</div>}
        <h2 className="mb-3 text-lg font-semibold">Apply</h2>
        <ApplyForm token={token} jobId={job.id} questions={qs} source={source} />
      </PublicCard>
    );
  }
  return (
    <PublicCard wide org={cu.org.name} title="Join us" subtitle={jobs.length ? `${jobs.length} open position${jobs.length === 1 ? '' : 's'}` : undefined}>
      {jobs.length ? (
        <ul className="divide-y">
          {jobs.map((j) => (
            <li key={j.id} className="py-3">
              <Link className="text-lg font-medium text-blue-700 hover:underline" href={`/hr/careers/${token}?job=${j.id}${keep}`}>
                {j.name}
              </Link>
              <p className="text-sm text-gray-600">{[str(j.data.location), str(j.data.workMode), str(j.data.employmentType)].filter(Boolean).join(' · ')}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-gray-600">No openings right now. Please check back soon.</p>
      )}
    </PublicCard>
  );
}
