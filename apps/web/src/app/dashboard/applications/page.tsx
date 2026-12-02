'use client';
import { useState } from 'react';
import { api, fmtDate, money } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, ConfirmButton, Field, PageTitle, useToast } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';

function Reject({ onReject }: { onReject: (reason: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const toast = useToast();
  if (!open) return <Button variant="danger" onClick={() => setOpen(true)}>Reject</Button>;
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!reason.trim()) return toast('A reason is required', 'err'); onReject(reason); setOpen(false); }}>
      <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required />
      <Button type="submit" variant="danger">Confirm</Button><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Back</Button>
    </form>
  );
}

export default function ApplicationsPage() {
  const { user } = useAuth();
  const tenant = user!.role === 'tenant';
  const q = useList<any[]>('applications', '/applications');
  const run = useAction(['applications', 'leases']);
  const go = (id: string, to: string, reason?: string) => run(() => api(`/applications/${id}/transition`, { body: { to, reason } }), `Application ${to.replace('_', ' ')}`);
  return (
    <div>
      <PageTitle>Applications</PageTitle>
      <p className="mb-3 text-sm text-slate-600">Approval alone does not create a tenancy: a lease must be prepared, signed and activated (see Leases).</p>
      <ListView q={q} empty="No applications." cols={[
        { header: 'Unit', cell: (a) => <div><p className="font-medium">{a.property_name}</p><p className="text-xs text-slate-500">Unit {a.unit_number}</p></div> },
        ...(tenant ? [] : [{ header: 'Applicant', cell: (a: any) => a.applicant_name }]),
        { header: 'Requested term', cell: (a) => `${fmtDate(a.desired_start)} – ${fmtDate(a.desired_end)}` },
        { header: 'Income', cell: (a) => money(a.monthly_income) },
        { header: 'Status', cell: (a) => <div><Badge value={a.status} />{a.decision_reason && <p className="mt-1 text-xs text-slate-500">{a.decision_reason}</p>}</div> },
        { header: 'Actions', cell: (a) => (
          <div className="flex flex-wrap items-end gap-2">
            {!tenant && a.status === 'submitted' && <Button onClick={() => go(a.id, 'under_review')}>Start review</Button>}
            {!tenant && a.status === 'under_review' && <><Button onClick={() => go(a.id, 'approved')}>Approve</Button><Reject onReject={(r) => go(a.id, 'rejected', r)} /></>}
            {['submitted', 'under_review', 'approved'].includes(a.status) && tenant && <ConfirmButton variant="danger" message="Withdraw this application?" onConfirm={() => go(a.id, 'withdrawn')}>Withdraw</ConfirmButton>}
          </div>) },
      ]} />
    </div>
  );
}
