'use client';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, ConfirmButton, PageTitle } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';

export default function VisitsPage() {
  const { user } = useAuth();
  const tenant = user!.role === 'tenant';
  const q = useList<any[]>('visits', '/visits');
  const run = useAction(['visits']);
  const set = (id: string, to: string) => run(() => api(`/visits/${id}/status`, { body: { to } }), `Visit ${to}`);
  return (
    <div>
      <PageTitle>Site visits</PageTitle>
      <ListView q={q} empty={tenant ? 'No visits yet. Open a listing to book one.' : 'No visit requests.'} cols={[
        { header: 'Listing', cell: (v) => v.listing_title },
        ...(tenant ? [] : [{ header: 'Visitor', cell: (v: any) => v.tenant_name }]),
        { header: 'When', cell: (v) => new Date(v.scheduled_at).toLocaleString() },
        { header: 'Status', cell: (v) => <Badge value={v.status} /> },
        { header: 'Actions', cell: (v) => (
          <div className="flex gap-2">
            {!tenant && v.status === 'requested' && <Button onClick={() => set(v.id, 'confirmed')}>Confirm</Button>}
            {!tenant && v.status === 'confirmed' && <Button onClick={() => set(v.id, 'completed')}>Mark completed</Button>}
            {['requested', 'confirmed'].includes(v.status) && <ConfirmButton variant="danger" message="Cancel this visit?" onConfirm={() => set(v.id, 'cancelled')}>Cancel</ConfirmButton>}
          </div>) },
      ]} />
    </div>
  );
}
