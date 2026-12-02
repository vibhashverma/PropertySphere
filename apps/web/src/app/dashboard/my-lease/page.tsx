'use client';
import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, money } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageTitle } from '@/components/ui';
import { DataTable, useAction, useList } from '@/components/data';

function LeaseDetail({ lease }: { lease: any }) {
  const sched = useQuery({ queryKey: ['rent', lease.id], queryFn: () => api<any[]>(`/leases/${lease.id}/rent-schedule`), enabled: lease.status === 'active' });
  const dep = useQuery({ queryKey: ['deposit', lease.id], queryFn: () => api<any>(`/leases/${lease.id}/deposit`), enabled: lease.status === 'active' });
  const run = useAction(['rent', 'deposit', 'leases']);

  // Sandbox: create a payment (idempotency key per click) and let the sandbox provider settle it. No real money moves.
  const pay = (kind: 'rent' | 'deposit', amount: string, scheduleId?: string) =>
    run(async () => {
      const key = crypto.randomUUID();
      const p = await api('/payments', { body: { kind, leaseId: lease.id, scheduleId, amount: Number(amount) }, headers: { 'Idempotency-Key': key } });
      await api(`/sandbox/payments/${p.provider_ref}/settle`, { method: 'POST', body: {} });
    }, 'Sandbox payment recorded');

  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold">{lease.property_name} · Unit {lease.unit_number}</h2><p className="text-sm text-slate-600">{fmtDate(lease.start_date)} – {fmtDate(lease.end_date)} · {money(lease.monthly_rent)}/mo</p></div>
        <Badge value={lease.status} />
      </div>
      {lease.status === 'pending_signature' && (
        <div className="mt-3 rounded-md bg-amber-50 p-3 text-sm">
          <p>Your lease is ready to sign (<b>sandbox e-signature — not legally binding</b>). Signature: {lease.signature_status}.</p>
          {lease.signature_status === 'sent' && <Button className="mt-2" onClick={() => run(() => api(`/sandbox/esign/${lease.id}/sign`, { method: 'POST', body: {} }), 'Signed (sandbox)')}>Sign lease (sandbox)</Button>}
          {lease.signature_status === 'signed' && <p className="mt-1">Signed. Waiting for the property manager to activate the lease.</p>}
        </div>
      )}
      {lease.status === 'draft' && <p className="mt-3 text-sm text-slate-600">Your lease is being prepared.</p>}
      {lease.status === 'active' && (
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="mb-1 text-sm font-semibold">Security deposit</h3>
            {dep.data ? (
              <p className="flex items-center gap-3 text-sm">{money(dep.data.amount)} <Badge value={dep.data.status} />
                {dep.data.status === 'pending' && <Button onClick={() => pay('deposit', dep.data.amount)}>Pay deposit (sandbox)</Button>}</p>
            ) : <p className="text-sm text-slate-500">No deposit required.</p>}
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold">Rent schedule</h3>
            {sched.isLoading && <Loading />}
            {sched.error && <ErrorBox error={sched.error} />}
            {sched.data && <DataTable rows={sched.data} empty="No schedule." cols={[
              { header: 'Due', cell: (r: any) => fmtDate(r.due_date) },
              { header: 'Amount', cell: (r: any) => money(r.amount) },
              { header: 'Paid', cell: (r: any) => money(r.paid_amount) },
              { header: 'Status', cell: (r: any) => <Badge value={r.status} /> },
              { header: '', cell: (r: any) => r.status !== 'paid' && <Button variant="secondary" onClick={() => pay('rent', String(Number(r.amount) - Number(r.paid_amount)), r.id)}>Pay (sandbox)</Button> },
            ]} />}
          </div>
        </div>
      )}
    </Card>
  );
}

export default function MyLease() {
  const q = useList<any[]>('leases', '/leases');
  return (
    <div>
      <PageTitle>My lease & rent</PageTitle>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {q.data && q.data.length === 0 && <Empty>No lease yet. Once an application is approved, your property manager will prepare a lease.</Empty>}
      {q.data?.map((l) => <LeaseDetail key={l.id} lease={l} />)}
      <p className="text-xs text-slate-500">Payments here use a sandbox provider; no real money is processed.</p>
    </div>
  );
}
