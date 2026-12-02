'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, money } from '@/lib/api';
import { Button, Card, Empty, ErrorBox, Field, Loading, Select } from '@/components/ui';
import { MiniMap } from '@/components/mini-map';

const PLACES: Record<string, [number, number]> = { Austin: [30.2672, -97.7431], Seattle: [47.6062, -122.3321] };
const empty = { q: '', type: '', minRent: '', maxRent: '', bedrooms: '', amenities: '', near: '', radiusKm: '25', sort: 'newest' };

export default function SearchPage() {
  const [form, setForm] = useState(empty);
  const [applied, setApplied] = useState(empty);
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const qs = new URLSearchParams({ page: String(page), pageSize: '9' });
  for (const k of ['q', 'type', 'minRent', 'maxRent', 'bedrooms', 'amenities', 'sort'] as const) if (applied[k]) qs.set(k, applied[k]);
  const near = PLACES[applied.near];
  if (near) { qs.set('lat', String(near[0])); qs.set('lng', String(near[1])); qs.set('radiusKm', applied.radiusKm || '25'); }
  if (applied.sort === 'distance' && !near) qs.delete('sort');

  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['listings', qs.toString()], queryFn: () => api(`/listings?${qs}`) });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <section className="rounded-xl bg-blue-800 p-6 text-white">
        <h1 className="text-2xl font-bold">Find your next home</h1>
        <p className="mt-1 text-blue-100">Search available rentals, book a visit and apply online.</p>
      </section>

      <form onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(form); }} aria-label="Search filters" className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Keyword" value={form.q} onChange={set('q')} placeholder="Title, property or street" />
        <Select label="Property type" value={form.type} onChange={set('type')}>
          <option value="">Any</option>{['apartment', 'house', 'condo', 'studio', 'commercial'].map((t) => <option key={t}>{t}</option>)}
        </Select>
        <Field label="Min rent ($)" type="number" min={0} value={form.minRent} onChange={set('minRent')} />
        <Field label="Max rent ($)" type="number" min={0} value={form.maxRent} onChange={set('maxRent')} />
        <Select label="Min bedrooms" value={form.bedrooms} onChange={set('bedrooms')}>
          <option value="">Any</option>{[0, 1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 0 ? 'Studio' : `${n}+`}</option>)}
        </Select>
        <Field label="Amenities" value={form.amenities} onChange={set('amenities')} placeholder="parking,gym" hint="Comma separated" />
        <Select label="Near" value={form.near} onChange={set('near')}>
          <option value="">Anywhere</option>{Object.keys(PLACES).map((p) => <option key={p}>{p}</option>)}
        </Select>
        <Field label="Radius (km)" type="number" min={1} max={500} value={form.radiusKm} onChange={set('radiusKm')} disabled={!form.near} />
        <Select label="Sort by" value={form.sort} onChange={set('sort')}>
          <option value="newest">Newest</option><option value="rent_asc">Rent: low to high</option><option value="rent_desc">Rent: high to low</option>
          <option value="distance" disabled={!form.near}>Distance</option>
        </Select>
        <div className="flex items-end gap-2 lg:col-span-3">
          <Button type="submit">Search</Button>
          <Button type="button" variant="secondary" onClick={() => { setForm(empty); setApplied(empty); setPage(1); }}>Reset</Button>
        </div>
      </form>

      {isLoading && <Loading label="Searching listings…" />}
      {error && <ErrorBox error={error} retry={() => refetch()} />}
      {data && data.data.length === 0 && <Empty>No listings match these filters. Try widening your search.</Empty>}
      {data && data.data.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div>
            <p className="mb-2 text-sm text-slate-600" aria-live="polite">{data.total} listing{data.total === 1 ? '' : 's'} found</p>
            <ul className="grid gap-4 sm:grid-cols-2">
              {data.data.map((l: any) => (
                <li key={l.id}>
                  <Card className="h-full">
                    <p className="text-lg font-semibold">{money(l.monthly_rent)}<span className="text-sm font-normal text-slate-500"> /mo</span></p>
                    <h2 className="font-medium"><Link href={`/listings/${l.id}`} className="text-blue-800 hover:underline">{l.title}</Link></h2>
                    <p className="text-sm text-slate-600">{l.property_name} · Unit {l.unit_number}</p>
                    <p className="text-sm text-slate-600">{l.address_line}, {l.city}</p>
                    <p className="mt-1 text-sm">{l.bedrooms} bd · {Number(l.bathrooms)} ba · <span className="capitalize">{l.property_type}</span></p>
                    {l.distance_km != null && <p className="text-xs text-slate-500">{Number(l.distance_km).toFixed(1)} km away (approx.)</p>}
                    <p className="mt-1 text-xs text-slate-500">Available from {l.available_from}</p>
                  </Card>
                </li>
              ))}
            </ul>
            <nav aria-label="Pagination" className="mt-4 flex items-center gap-3 text-sm">
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span>Page {page} of {pages}</span>
              <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </nav>
          </div>
          <aside><MiniMap points={data.data.map((l: any) => ({ id: l.id, title: l.title, latitude: l.latitude, longitude: l.longitude }))} /></aside>
        </div>
      )}
    </div>
  );
}
