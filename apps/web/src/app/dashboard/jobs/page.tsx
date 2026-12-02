'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Badge, Button, ErrorBox, Loading, PageTitle, Select } from '@/components/ui';
import { DataTable, useAction } from '@/components/data';
import { useQuery } from '@tanstack/react-query';

export default function JobsPage() {
  const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['jobs', status], queryFn: () => api<any>(`/admin/jobs${status ? `?status=${status}` : ''}`), refetchInterval: 10_000 });
  const run = useAction(['jobs']);
  return (
    <div>
      <PageTitle>Background jobs</PageTitle>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {q.data && (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-4">
            {Object.entries(q.data.counts).map(([k, v]) => <span key={k} className="text-sm"><Badge value={k === 'dead' ? 'failed' : k} /> {k}: <b>{String(v)}</b></span>)}
            <div className="ml-auto w-44"><Select label="Filter" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>{['queued', 'running', 'succeeded', 'dead'].map((s) => <option key={s}>{s}</option>)}</Select></div>
          </div>
          <DataTable rows={q.data.jobs} empty="No jobs." cols={[
            { header: 'ID', cell: (j: any) => j.id }, { header: 'Type', cell: (j: any) => <code className="text-xs">{j.type}</code> },
            { header: 'Status', cell: (j: any) => <Badge value={j.status === 'dead' ? 'failed' : j.status} /> },
            { header: 'Attempts', cell: (j: any) => `${j.attempts}/${j.max_attempts}` },
            { header: 'Last error', cell: (j: any) => <span className="text-xs text-red-700">{j.last_error}</span> },
            { header: '', cell: (j: any) => j.status === 'dead' && <Button variant="secondary" onClick={() => run(() => api(`/admin/jobs/${j.id}/retry`, { method: 'POST', body: {} }), 'Job requeued')}>Retry</Button> },
          ]} />
        </>
      )}
    </div>
  );
}
