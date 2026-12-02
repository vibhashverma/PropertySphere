'use client';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { Card, PageTitle } from '@/components/ui';
import { useList } from '@/components/data';

function Stat({ label, value, href }: { label: string; value: number | string; href: string }) {
  return <Link href={href}><Card className="hover:border-blue-400"><p className="text-sm text-slate-500">{label}</p><p className="text-2xl font-semibold">{value}</p></Card></Link>;
}

export default function Overview() {
  const { user } = useAuth();
  const role = user!.role;
  const manager = role === 'owner' || role === 'broker' || role === 'admin';
  const apps = useList<any[]>('applications', '/applications', role !== 'facility_manager');
  const leases = useList<any[]>('leases', '/leases', manager || role === 'tenant');
  const maint = useList<any[]>('maintenance', '/maintenance');
  const inq = useList<any>('inquiries', '/inquiries?pageSize=100', manager);
  const props = useList<any>('properties', '/properties?pageSize=100', role !== 'tenant');

  return (
    <div>
      <PageTitle>Welcome back</PageTitle>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {role !== 'tenant' && <Stat label="Properties" value={props.data?.total ?? '…'} href="/dashboard/properties" />}
        {manager && <Stat label="Open inquiries" value={inq.data ? inq.data.data.filter((i: any) => i.status === 'new').length : '…'} href="/dashboard/inquiries" />}
        {role !== 'facility_manager' && <Stat label="Applications" value={apps.data?.length ?? '…'} href="/dashboard/applications" />}
        {role !== 'facility_manager' && <Stat label={role === 'tenant' ? 'My leases' : 'Active leases'} value={leases.data ? leases.data.filter((l: any) => role === 'tenant' || l.status === 'active').length : '…'} href={role === 'tenant' ? '/dashboard/my-lease' : '/dashboard/leases'} />}
        <Stat label="Open maintenance" value={maint.data ? maint.data.filter((m: any) => !['resolved', 'closed'].includes(m.status)).length : '…'} href="/dashboard/maintenance" />
      </div>
      {role === 'tenant' && <p className="mt-6 text-sm text-slate-600">Browse listings from the Search page to book visits and apply. Your application becomes a tenancy only after approval and a signed lease.</p>}
    </div>
  );
}
