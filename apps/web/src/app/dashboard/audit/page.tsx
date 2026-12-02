'use client';
import { PageTitle } from '@/components/ui';
import { ListView, useList } from '@/components/data';

export default function AuditPage() {
  const q = useList<any[]>('audit', '/auth/admin/audit');
  return (
    <div>
      <PageTitle>Audit log</PageTitle>
      <ListView q={q} empty="No audit records yet." cols={[
        { header: 'Time', cell: (a) => new Date(a.at).toLocaleString() },
        { header: 'Action', cell: (a) => <code className="text-xs">{a.action}</code> },
        { header: 'Entity', cell: (a) => `${a.entity_type ?? ''} ${a.entity_id ? String(a.entity_id).slice(0, 8) : ''}` },
        { header: 'Actor', cell: (a) => (a.actor_id ? String(a.actor_id).slice(0, 8) : 'system') },
        { header: 'Request ID', cell: (a) => <span className="text-xs text-slate-500">{a.request_id?.slice(0, 8)}</span> },
      ]} />
    </div>
  );
}
