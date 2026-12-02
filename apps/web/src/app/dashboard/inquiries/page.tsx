'use client';
import { fmtDate } from '@/lib/api';
import { Badge, PageTitle } from '@/components/ui';
import { DataTable, useList } from '@/components/data';
import { ErrorBox, Loading } from '@/components/ui';

export default function InquiriesPage() {
  const q = useList<any>('inquiries', '/inquiries?pageSize=100');
  return (
    <div>
      <PageTitle>Inquiries</PageTitle>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {q.data && <DataTable rows={q.data.data} empty="No inquiries yet." cols={[
        { header: 'From', cell: (i: any) => <div><p className="font-medium">{i.name}</p><p className="text-xs text-slate-500">{i.email}</p></div> },
        { header: 'Message', cell: (i: any) => <p className="max-w-md whitespace-pre-line">{i.message}</p> },
        { header: 'Received', cell: (i: any) => fmtDate(i.created_at) },
        { header: 'Status', cell: (i: any) => <Badge value={i.status} /> },
      ]} />}
    </div>
  );
}
