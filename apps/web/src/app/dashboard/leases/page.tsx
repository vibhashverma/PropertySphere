'use client';
import { useState } from 'react';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Button, Card, ConfirmButton, Field, PageTitle } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';
import { useQuery } from '@tanstack/react-query';
import { Loading } from '@/components/ui';

function History({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['lease', id], queryFn: () => api<any>(`/leases/${id}`) });
  if (!q.data) return <Loading />;
  return (
    <ol className="mt-2 space-y-1 text-xs text-slate-600">
      {q.data.history.map((h: any) => <li key={h.id}>{new Date(h.at).toLocaleString()} — {h.from_status ?? 'new'} → <b>{h.to_status}</b>{h.reason ? ` (${h.reason})` : ''}</li>)}
    </ol>
  );
}

function Renew({ onRenew }: { onRenew: (end: string) => void }) {
  const [open, setOpen] = useState(false);
  const [end, setEnd] = useState('');
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Renew</Button>;
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); onRenew(end); setOpen(false); }}>
      <Field label="New end date" type="date" value={end} onChange={(e) => setEnd(e.target.value)} required /><Button type="submit">Create renewal</Button>
    </form>
  );
}

export default function LeasesPage() {
  const leases = useList<any[]>('leases', '/leases');
  const apps = useList<any[]>('applications', '/applications');
  const run = useAction(['leases', 'applications']);
  const [show, setShow] = useState<string | null>(null);
  const approved = (apps.data ?? []).filter((a) => a.status === 'approved' && !(leases.data ?? []).some((l) => l.application_id === a.id));
  const post = (id: string, path: string, ok: string, body?: object) => run(() => api(`/leases/${id}/${path}`, { method: 'POST', body: body ?? {} }), ok);

  return (
    <div>
      <PageTitle>Leases</PageTitle>
      {approved.length > 0 && (
        <Card className="mb-4">
          <h2 className="mb-2 font-semibold">Approved applications awaiting a lease</h2>
          <ul className="space-y-2">{approved.map((a) => (
            <li key={a.id} className="flex items-center justify-between text-sm"><span>{a.applicant_name} — {a.property_name} unit {a.unit_number}</span>
              <Button onClick={() => run(() => api('/leases', { body: { applicationId: a.id } }), 'Draft lease prepared')}>Prepare lease</Button></li>))}</ul>
        </Card>
      )}
      <p className="mb-3 text-sm text-slate-600">Flow: draft → send for signature (e-sign <b>sandbox</b>, not legally binding) → tenant signs → activate. Activation is rejected if the unit already has an overlapping active lease.</p>
      <ListView q={leases} empty="No leases yet." cols={[
        { header: 'Lease', cell: (l) => <div><p className="font-medium">{l.property_name} · {l.unit_number}</p><p className="text-xs text-slate-500">{l.tenant_name}</p></div> },
        { header: 'Term', cell: (l) => `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}` },
        { header: 'Rent', cell: (l) => money(l.monthly_rent) },
        { header: 'Status', cell: (l) => <div className="space-y-1"><Badge value={l.status} /><div className="text-xs text-slate-500">signature: {l.signature_status.replace('_', ' ')}</div></div> },
        { header: 'Actions', cell: (l) => (
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-2">
              {l.status === 'draft' && <Button onClick={() => post(l.id, 'send-for-signature', 'Sent to e-signature sandbox')}>Send for signature</Button>}
              {l.status === 'pending_signature' && l.signature_status === 'declined' && <Button onClick={() => post(l.id, 'send-for-signature', 'Signature request re-sent')}>Re-send for signature</Button>}
              {l.status === 'pending_signature' && <Button disabled={l.signature_status !== 'signed'} title={l.signature_status !== 'signed' ? 'Waiting for the tenant to sign' : ''} onClick={() => post(l.id, 'activate', 'Lease activated; rent schedule created')}>Activate</Button>}
              {l.status === 'active' && <Renew onRenew={(end) => post(l.id, 'renew', 'Renewal draft created', { newEndDate: end })} />}
              {['draft', 'pending_signature', 'active'].includes(l.status) && <ConfirmButton variant="danger" message="Terminate this lease?" onConfirm={() => post(l.id, 'terminate', 'Lease terminated', { reason: 'Terminated by manager' })}>Terminate</ConfirmButton>}
              <Button variant="ghost" onClick={() => setShow(show === l.id ? null : l.id)}>History</Button>
            </div>
            {show === l.id && <History id={l.id} />}
          </div>) },
      ]} />
    </div>
  );
}
