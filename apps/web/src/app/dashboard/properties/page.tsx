'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageTitle, Select } from '@/components/ui';
import { useAction, useList } from '@/components/data';

function Units({ propertyId, canManage }: { propertyId: string; canManage: boolean }) {
  const q = useQuery({ queryKey: ['units', propertyId], queryFn: () => api<any[]>(`/properties/${propertyId}/units`) });
  const run = useAction(['units', 'listings']);
  const [u, setU] = useState({ unitNumber: '', bedrooms: '1', bathrooms: '1', rent: '' });
  const [listingFor, setListingFor] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="mt-3 space-y-2">
      {q.data!.length === 0 && <Empty>No units yet.</Empty>}
      <ul className="divide-y divide-slate-100">
        {q.data!.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>Unit {x.unit_number} · {x.bedrooms} bd / {Number(x.bathrooms)} ba {x.amenities?.length ? `· ${x.amenities.join(', ')}` : ''}</span>
            {canManage && <Button variant="ghost" onClick={() => setListingFor(listingFor === x.id ? null : x.id)}>Create listing</Button>}
            {listingFor === x.id && (
              <form className="flex w-full flex-wrap items-end gap-2" onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(() => api(`/units/${x.id}/listings`, { body: { title: f.get('title'), monthlyRent: Number(f.get('rent')), depositAmount: Number(f.get('deposit') || 0), availableFrom: f.get('from'), description: f.get('desc') ?? '' } }), 'Draft listing created. Publish it from Listings.').then(() => setListingFor(null));
              }}>
                <Field label="Title" name="title" required /><Field label="Rent ($/mo)" name="rent" type="number" min={1} required />
                <Field label="Deposit ($)" name="deposit" type="number" min={0} /><Field label="Available from" name="from" type="date" required />
                <Button type="submit">Save draft</Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3" onSubmit={(e) => {
          e.preventDefault();
          run(() => api(`/properties/${propertyId}/units`, { body: { unitNumber: u.unitNumber, bedrooms: Number(u.bedrooms), bathrooms: Number(u.bathrooms) } }), 'Unit added').then(() => setU({ ...u, unitNumber: '' }));
        }}>
          <Field label="Unit number" value={u.unitNumber} onChange={(e) => setU({ ...u, unitNumber: e.target.value })} required />
          <Field label="Bedrooms" type="number" min={0} value={u.bedrooms} onChange={(e) => setU({ ...u, bedrooms: e.target.value })} />
          <Field label="Bathrooms" type="number" min={0} step={0.5} value={u.bathrooms} onChange={(e) => setU({ ...u, bathrooms: e.target.value })} />
          <Button type="submit">Add unit</Button>
        </form>
      )}
    </div>
  );
}

export default function PropertiesPage() {
  const { user } = useAuth();
  const q = useList<any>('properties', '/properties?pageSize=100');
  const run = useAction(['properties']);
  const [open, setOpen] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', propertyType: 'apartment', addressLine: '', city: '', latitude: '', longitude: '' });
  const canCreate = user!.role === 'owner';
  const canManage = user!.role !== 'facility_manager';

  return (
    <div>
      <PageTitle>Properties & units</PageTitle>
      {canCreate && (
        <Card className="mb-4">
          <h2 className="mb-2 font-semibold">Add property</h2>
          <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => {
            e.preventDefault();
            run(() => api('/properties', { body: { name: f.name, propertyType: f.propertyType, addressLine: f.addressLine, city: f.city, ...(f.latitude && f.longitude ? { latitude: Number(f.latitude), longitude: Number(f.longitude) } : {}) } }), 'Property created').then(() => setF({ ...f, name: '', addressLine: '', city: '' }));
          }}>
            <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
            <Select label="Type" value={f.propertyType} onChange={(e) => setF({ ...f, propertyType: e.target.value })}>{['apartment', 'house', 'condo', 'studio', 'commercial'].map((t) => <option key={t}>{t}</option>)}</Select>
            <Field label="Address" value={f.addressLine} onChange={(e) => setF({ ...f, addressLine: e.target.value })} required />
            <Field label="City" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} required />
            <Field label="Latitude" type="number" step="any" min={-90} max={90} value={f.latitude} onChange={(e) => setF({ ...f, latitude: e.target.value })} />
            <Field label="Longitude" type="number" step="any" min={-180} max={180} value={f.longitude} onChange={(e) => setF({ ...f, longitude: e.target.value })} />
            <div><Button type="submit">Create property</Button></div>
          </form>
        </Card>
      )}
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {q.data && q.data.data.length === 0 && <Empty>No properties to show.</Empty>}
      <div className="space-y-3">
        {q.data?.data.map((p: any) => (
          <Card key={p.id}>
            <div className="flex items-center justify-between gap-3">
              <div><h2 className="font-semibold">{p.name} <Badge value={p.status} /></h2><p className="text-sm text-slate-600">{p.address_line}, {p.city} · <span className="capitalize">{p.property_type}</span></p></div>
              <Button variant="secondary" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? 'Hide units' : 'Units'}</Button>
            </div>
            {open === p.id && <Units propertyId={p.id} canManage={canManage} />}
          </Card>
        ))}
      </div>
    </div>
  );
}
