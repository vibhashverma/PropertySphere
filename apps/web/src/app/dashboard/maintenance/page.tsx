'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, Field, PageTitle, Select, TextArea, useToast } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';

function Assign({ req, onAssign }: { req: any; onAssign: (id: string) => void }) {
  const fms = useQuery({ queryKey: ['fms', req.property_id], queryFn: () => api<any[]>(`/properties/${req.property_id}/facility-managers`) });
  const [sel, setSel] = useState('');
  return (
    <div className="flex items-end gap-2">
      <Select label="Assign to" value={sel} onChange={(e) => setSel(e.target.value)}>
        <option value="">Choose…</option>{fms.data?.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
      </Select>
      <Button disabled={!sel} onClick={() => onAssign(sel)}>Assign</Button>
    </div>
  );
}

function Resolve({ onResolve }: { onResolve: (resolution: string, cost?: number) => void }) {
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState('');
  const [cost, setCost] = useState('');
  const toast = useToast();
  if (!open) return <Button onClick={() => setOpen(true)}>Resolve…</Button>;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!res.trim()) return toast('Resolution notes are required', 'err'); onResolve(res, cost ? Number(cost) : undefined); setOpen(false); }}>
      <Field label="Resolution" value={res} onChange={(e) => setRes(e.target.value)} required />
      <Field label="Cost ($)" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
      <Button type="submit">Save</Button>
    </form>
  );
}

export default function MaintenancePage() {
  const { user } = useAuth();
  const role = user!.role;
  const q = useList<any[]>('maintenance', '/maintenance');
  const run = useAction(['maintenance']);
  const [f, setF] = useState({ category: 'plumbing', priority: 'normal', description: '' });
  const status = (id: string, body: object, ok: string) => run(() => api(`/maintenance/${id}/status`, { body }), ok);

  return (
    <div>
      <PageTitle>Maintenance</PageTitle>
      {role === 'tenant' && (
        <Card className="mb-4">
          <h2 className="mb-2 font-semibold">New request</h2>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
            e.preventDefault();
            run(() => api('/maintenance', { body: f }), 'Request submitted').then(() => setF({ ...f, description: '' }));
          }}>
            <Select label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{['plumbing', 'electrical', 'hvac', 'appliance', 'structural', 'other'].map((c) => <option key={c}>{c}</option>)}</Select>
            <Select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['low', 'normal', 'high', 'urgent'].map((c) => <option key={c}>{c}</option>)}</Select>
            <div className="sm:col-span-2"><TextArea label="Describe the problem" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></div>
            <div><Button type="submit">Submit request</Button></div>
          </form>
          <p className="mt-2 text-xs text-slate-500">An active lease is required to submit requests.</p>
        </Card>
      )}
      <ListView q={q} empty="No maintenance requests." cols={[
        { header: 'Request', cell: (m) => <div><p className="font-medium capitalize">{m.category}</p><p className="max-w-xs text-xs text-slate-600">{m.description}</p><p className="text-xs text-slate-400">{m.property_name} · {m.unit_number} · {fmtDate(m.created_at)}</p></div> },
        { header: 'Priority', cell: (m) => <Badge value={m.priority} /> },
        { header: 'Status', cell: (m) => <div><Badge value={m.status} />{m.resolution && <p className="mt-1 text-xs">{m.resolution}{m.cost ? ` · ${money(m.cost)}` : ''}</p>}</div> },
        { header: 'Actions', cell: (m) => (
          <div className="space-y-2">
            {['owner', 'broker', 'admin'].includes(role) && ['open', 'assigned'].includes(m.status) && <Assign req={m} onAssign={(id) => run(() => api(`/maintenance/${m.id}/assign`, { body: { assigneeId: id } }), 'Assigned')} />}
            {['owner', 'broker', 'admin', 'facility_manager'].includes(role) && m.status === 'assigned' && <Button onClick={() => status(m.id, { to: 'in_progress' }, 'Work started')}>Start work</Button>}
            {['owner', 'broker', 'admin', 'facility_manager'].includes(role) && m.status === 'in_progress' && <Resolve onResolve={(r, c) => status(m.id, { to: 'resolved', resolution: r, cost: c }, 'Marked resolved')} />}
            {m.status === 'resolved' && <Button variant="secondary" onClick={() => status(m.id, { to: 'closed' }, 'Request closed')}>Close request</Button>}
          </div>) },
      ]} />
    </div>
  );
}
