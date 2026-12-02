'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, money } from '@/lib/api';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, PageTitle, Select } from '@/components/ui';
import { DataTable } from '@/components/data';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const yearAgo = () => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - 1); return iso(d); };

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <Card><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-semibold">{value}</p>{sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}</Card>;
}

/** Horizontal bars with the numeric value printed on each (no colour-only encoding). */
function Bars({ title, data }: { title: string; data: [string, number][] }) {
  const max = Math.max(1, ...data.map(([, v]) => v));
  return (
    <figure>
      <figcaption className="mb-2 text-sm font-semibold">{title}</figcaption>
      <ul className="space-y-1.5">
        {data.map(([k, v]) => (
          <li key={k} className="grid grid-cols-[90px_1fr_90px] items-center gap-2 text-sm">
            <span className="truncate capitalize">{k}</span>
            <span className="h-3 rounded bg-slate-100"><span className="block h-3 rounded bg-blue-600" style={{ width: `${(v / max) * 100}%` }} /></span>
            <span className="text-right tabular-nums">{money(v)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Summary({ propertyId, params }: { propertyId: string; params: URLSearchParams }) {
  const qs = params.toString();
  const q = useQuery({ queryKey: ['analytics', propertyId, qs], queryFn: () => api<any>(`/analytics/properties/${propertyId}/summary?${qs}`) });
  if (q.isLoading) return <Loading label="Calculating analytics…" />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  const aging = Object.entries(d.arrears.aging) as [string, string][];
  const cats = Object.entries(d.maintenance.by_category) as [string, string][];
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Occupancy" value={`${d.occupancy.occupancy_rate_pct}%`} sub={`${d.occupancy.occupied_unit_days} of ${d.occupancy.available_unit_days} unit-days`} />
        <Stat label="Arrears" value={money(d.arrears.total_arrears)} sub={`${d.arrears.overdue_installments} overdue installment(s)`} />
        <Stat label="Maintenance cost" value={money(d.maintenance.total_cost)} sub={`${d.maintenance.request_count} costed request(s)`} />
        <Stat label="Net operating income" value={d.valuation ? money(d.valuation.net_operating_income) : '—'} sub="annualised rent less costs" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><Bars title="Arrears by age (days past due)" data={aging.map(([k, v]) => [k, Number(v)])} /></Card>
        <Card>{cats.length ? <Bars title="Maintenance cost by category" data={cats.map(([k, v]) => [k, Number(v)])} /> : <p className="text-sm text-slate-500">No costed maintenance in this period.</p>}</Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2 font-semibold">Rental yield</h2>
          {d.rentalYield ? (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-slate-500">Gross yield</dt><dd>{d.rentalYield.gross_yield_pct}%</dd>
              <dt className="text-slate-500">Net yield</dt><dd>{d.rentalYield.net_yield_pct}%</dd>
              <dt className="text-slate-500">Effective annual rent</dt><dd>{money(d.rentalYield.effective_annual_rent)}</dd>
            </dl>
          ) : <p className="text-sm text-slate-500">Enter a property value above to calculate yield.</p>}
        </Card>
        <Card>
          <h2 className="mb-1 flex items-center gap-2 font-semibold">Estimated value <Badge value="estimate" /></h2>
          {d.valuation ? (
            <>
              <p className="text-2xl font-semibold">{money(d.valuation.estimated_value)}</p>
              <p className="mt-1 text-xs text-slate-600">{d.valuation.disclaimer}</p>
              <p className="mt-1 text-xs text-slate-500">Assumptions: vacancy {d.inputs.vacancyRatePct}%, cap rate {d.inputs.capRatePct}%, annual costs {money(d.inputs.annualOperatingCosts)}.</p>
            </>
          ) : <p className="text-sm text-slate-500">No active lease, so there is no rent to base an estimate on.</p>}
        </Card>
      </div>
      <details className="text-sm text-slate-600"><summary className="cursor-pointer">Method &amp; assumptions</summary>
        <p className="mt-1">{d.occupancy.assumptions}</p><p>{d.arrears.assumptions}</p><p>Active monthly rent used: {money(d.inputs.activeMonthlyRent)}. Calculated by the PropertySphere analytics service from records in the system of record.</p></details>
    </div>
  );
}

function AreaStats() {
  const q = useQuery({ queryKey: ['area-stats'], queryFn: () => api<any>('/geo/area-stats?cellDegrees=0.25') });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      <DataTable rows={q.data.cells.map((c: any, i: number) => ({ ...c, id: i }))} empty="No published listings with coordinates." cols={[
        { header: 'Area (SW corner)', cell: (c: any) => `${c.cell.south}, ${c.cell.west}` },
        { header: 'Listings', cell: (c: any) => c.count },
        { header: 'Avg rent', cell: (c: any) => (c.avg_rent ? money(c.avg_rent) : '—') },
        { header: 'Min – max', cell: (c: any) => (c.min_rent ? `${money(c.min_rent)} – ${money(c.max_rent)}` : '—') },
      ]} />
      {q.data.method && <p className="mt-1 text-xs text-slate-500">Method: {q.data.method}</p>}
    </>
  );
}

export default function AnalyticsPage() {
  const props = useQuery({ queryKey: ['properties-all'], queryFn: () => api<any>('/properties?pageSize=100') });
  const [sel, setSel] = useState('');
  const [f, setF] = useState({ from: yearAgo(), to: iso(new Date()), propertyValue: '', annualOperatingCosts: '', vacancyRatePct: '5', capRatePct: '6' });
  const [applied, setApplied] = useState<URLSearchParams | null>(null);
  const pid = sel || props.data?.data?.[0]?.id || '';

  return (
    <div>
      <PageTitle>Analytics</PageTitle>
      {props.isLoading && <Loading />}
      {props.error && <ErrorBox error={props.error} />}
      {props.data && props.data.data.length === 0 && <Empty>Add a property and units to see analytics.</Empty>}
      {pid && (
        <>
          <form className="mb-4 grid gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-3 lg:grid-cols-4" aria-label="Analytics parameters" onSubmit={(e) => {
            e.preventDefault();
            const p = new URLSearchParams();
            for (const [k, v] of Object.entries(f)) if (v !== '') p.set(k, v);
            setApplied(p);
          }}>
            <Select label="Property" value={pid} onChange={(e) => { setSel(e.target.value); setApplied(null); }}>{props.data!.data.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            <Field label="From" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} required />
            <Field label="To" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} required />
            <Field label="Property value ($)" type="number" min={1} value={f.propertyValue} onChange={(e) => setF({ ...f, propertyValue: e.target.value })} hint="For rental yield" />
            <Field label="Annual operating costs ($)" type="number" min={0} value={f.annualOperatingCosts} onChange={(e) => setF({ ...f, annualOperatingCosts: e.target.value })} hint="Default: maintenance in period" />
            <Field label="Vacancy (%)" type="number" min={0} max={100} value={f.vacancyRatePct} onChange={(e) => setF({ ...f, vacancyRatePct: e.target.value })} />
            <Field label="Cap rate (%)" type="number" min={0.1} max={30} step="0.1" value={f.capRatePct} onChange={(e) => setF({ ...f, capRatePct: e.target.value })} />
            <div className="flex items-end"><Button type="submit">Calculate</Button></div>
          </form>
          {applied ? <Summary propertyId={pid} params={applied} /> : <Empty>Choose parameters and press Calculate.</Empty>}
        </>
      )}
      <section className="mt-8">
        <h2 className="mb-2 text-lg font-semibold">Market: rent by area</h2>
        <AreaStats />
      </section>
    </div>
  );
}
