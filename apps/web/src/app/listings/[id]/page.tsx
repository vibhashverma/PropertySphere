'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { api, errMsg, money } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, ErrorBox, Field, Loading, TextArea, useToast } from '@/components/ui';

const inquirySchema = z.object({ name: z.string().min(1, 'Name is required'), email: z.email('Enter a valid email'), message: z.string().min(1, 'Message is required').max(3000) });
const applySchema = z.object({ desiredStart: z.string().min(1, 'Required'), desiredEnd: z.string().min(1, 'Required'), monthlyIncome: z.coerce.number().min(0, 'Must be 0 or more') })
  .refine((v) => v.desiredEnd > v.desiredStart, { path: ['desiredEnd'], message: 'End must be after start' });

function errorsOf(r: { error: z.ZodError }) {
  const out: Record<string, string> = {};
  for (const i of r.error.issues) out[String(i.path[0])] ??= i.message;
  return out;
}

export default function ListingPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const toast = useToast();
  const { data: l, isLoading, error, refetch } = useQuery({ queryKey: ['listing', id], queryFn: () => api(`/listings/${id}`) });

  const [inq, setInq] = useState({ name: '', email: '', message: '' });
  const [inqErr, setInqErr] = useState<Record<string, string>>({});
  const sendInquiry = useMutation({
    mutationFn: () => api(`/listings/${id}/inquiries`, { body: inq }),
    onSuccess: () => { toast('Inquiry sent. The property team will contact you.'); setInq({ name: '', email: '', message: '' }); },
    onError: (e) => toast(errMsg(e), 'err'),
  });

  const [visitAt, setVisitAt] = useState('');
  const book = useMutation({
    mutationFn: () => api(`/listings/${id}/visits`, { body: { scheduledAt: new Date(visitAt).toISOString() } }),
    onSuccess: () => { toast('Visit requested.'); setVisitAt(''); },
    onError: (e) => toast(errMsg(e), 'err'),
  });

  const [app, setApp] = useState({ desiredStart: '', desiredEnd: '', monthlyIncome: '' });
  const [appErr, setAppErr] = useState<Record<string, string>>({});
  // One key per form fill: a double-click or a retry after a timeout returns the original application instead of an error.
  const applyKey = useRef(crypto.randomUUID());
  const apply = useMutation({
    mutationFn: (b: object) => api('/applications', { body: { unitId: l.unit_id, ...b }, headers: { 'Idempotency-Key': applyKey.current } }),
    onSuccess: (r: { replay?: boolean }) => { toast(r.replay ? 'Your application was already submitted.' : 'Application submitted. Track it in your dashboard.'); applyKey.current = crypto.randomUUID(); },
    onError: (e) => toast(errMsg(e), 'err'),
  });

  if (isLoading) return <Loading />;
  if (error) return <ErrorBox error={error} retry={() => refetch()} />;
  const isTenant = user?.role === 'tenant';
  const leased = l.available === false;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <Link href="/" className="text-sm text-blue-800 hover:underline">← Back to search</Link>
        <h1 className="text-2xl font-bold">{l.title}</h1>
        {leased && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">This unit is currently leased. Visits and applications are closed for dates that overlap the current lease; you can still send an inquiry.</p>}
        <p className="text-slate-600">{l.property_name} · Unit {l.unit_number} · {l.address_line}, {l.city}</p>
        <Card>
          <p className="text-2xl font-semibold">{money(l.monthly_rent)}<span className="text-base font-normal text-slate-500"> /month</span></p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div><dt className="text-slate-500">Bedrooms</dt><dd>{l.bedrooms}</dd></div>
            <div><dt className="text-slate-500">Bathrooms</dt><dd>{Number(l.bathrooms)}</dd></div>
            <div><dt className="text-slate-500">Deposit</dt><dd>{money(l.deposit_amount)}</dd></div>
            <div><dt className="text-slate-500">Available</dt><dd>{l.available_from}</dd></div>
          </dl>
        </Card>
        <Card><h2 className="mb-1 font-semibold">About this place</h2><p className="whitespace-pre-line text-sm">{l.description || 'No description provided.'}</p></Card>
        {l.amenities?.length > 0 && <Card><h2 className="mb-2 font-semibold">Amenities</h2><ul className="flex flex-wrap gap-2">{l.amenities.map((a: string) => <li key={a} className="rounded-full bg-slate-100 px-3 py-1 text-sm">{a}</li>)}</ul></Card>}
        {l.latitude && <Card><h2 className="font-semibold">Location</h2><p className="text-sm text-slate-600">Coordinates {Number(l.latitude).toFixed(4)}, {Number(l.longitude).toFixed(4)}. Map tiles are not integrated yet.</p></Card>}
      </div>

      <div className="space-y-4">
        <Card>
          <h2 className="mb-2 font-semibold">Ask a question</h2>
          <form noValidate className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            const r = inquirySchema.safeParse(inq);
            if (!r.success) return setInqErr(errorsOf(r));
            setInqErr({}); sendInquiry.mutate();
          }}>
            <Field label="Your name" value={inq.name} onChange={(e) => setInq({ ...inq, name: e.target.value })} error={inqErr.name} />
            <Field label="Email" type="email" value={inq.email} onChange={(e) => setInq({ ...inq, email: e.target.value })} error={inqErr.email} />
            <TextArea label="Message" value={inq.message} onChange={(e) => setInq({ ...inq, message: e.target.value })} error={inqErr.message} />
            <Button type="submit" loading={sendInquiry.isPending}>Send inquiry</Button>
          </form>
        </Card>

        {!user && <Card><p className="text-sm"><Link className="text-blue-800 underline" href="/login">Sign in</Link> or <Link className="text-blue-800 underline" href="/register">register</Link> as a tenant to book a visit or apply.</p></Card>}
        {user && !isTenant && <Card><p className="text-sm text-slate-600">Visits and applications are for tenant accounts.</p></Card>}
        {isTenant && !leased && (
          <>
            <Card>
              <h2 className="mb-2 font-semibold">Book a visit</h2>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (visitAt) book.mutate(); }}>
                <Field label="Date and time" type="datetime-local" value={visitAt} onChange={(e) => setVisitAt(e.target.value)} required />
                <Button type="submit" loading={book.isPending}>Request visit</Button>
              </form>
            </Card>
            <Card>
              <h2 className="mb-2 font-semibold">Apply to rent</h2>
              <form noValidate className="space-y-3" onSubmit={(e) => {
                e.preventDefault();
                const r = applySchema.safeParse(app);
                if (!r.success) return setAppErr(errorsOf(r));
                setAppErr({}); apply.mutate(r.data);
              }}>
                <Field label="Desired move-in" type="date" value={app.desiredStart} onChange={(e) => setApp({ ...app, desiredStart: e.target.value })} error={appErr.desiredStart} />
                <Field label="Desired lease end" type="date" value={app.desiredEnd} onChange={(e) => setApp({ ...app, desiredEnd: e.target.value })} error={appErr.desiredEnd} />
                <Field label="Monthly income ($)" type="number" min={0} value={app.monthlyIncome} onChange={(e) => setApp({ ...app, monthlyIncome: e.target.value })} error={appErr.monthlyIncome} />
                <Button type="submit" loading={apply.isPending}>Submit application</Button>
              </form>
              <p className="mt-2 text-xs text-slate-500">Submitting an application does not reserve the unit. A tenancy begins only after approval and a signed lease.</p>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
