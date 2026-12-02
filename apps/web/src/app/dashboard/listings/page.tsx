'use client';
import { api, money } from '@/lib/api';
import { Badge, Button, ConfirmButton, PageTitle } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';

export default function ListingsPage() {
  const q = useList<any[]>('manage-listings', '/manage/listings');
  const run = useAction(['manage-listings']);
  return (
    <div>
      <PageTitle>Listings</PageTitle>
      <ListView q={q} empty="No listings yet. Create a draft from a unit under Properties & units." cols={[
        { header: 'Listing', cell: (l) => <div><p className="font-medium">{l.title}</p><p className="text-xs text-slate-500">{l.property_name} · Unit {l.unit_number}</p></div> },
        { header: 'Rent', cell: (l) => money(l.monthly_rent) },
        { header: 'Available', cell: (l) => l.available_from },
        { header: 'Status', cell: (l) => <Badge value={l.status} /> },
        { header: 'Actions', cell: (l) => (
          <div className="flex gap-2">
            {l.status === 'draft' && <Button onClick={() => run(() => api(`/listings/${l.id}/status`, { body: { to: 'published' } }), 'Listing published')}>Publish</Button>}
            {l.status !== 'closed' && <ConfirmButton variant="danger" message="Close this listing? It will no longer appear in search." onConfirm={() => run(() => api(`/listings/${l.id}/status`, { body: { to: 'closed' } }), 'Listing closed')}>Close</ConfirmButton>}
          </div>) },
      ]} />
    </div>
  );
}
