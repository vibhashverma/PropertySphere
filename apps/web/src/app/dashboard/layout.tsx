'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import type { Role } from '@/lib/api';
import { Loading } from '@/components/ui';

// Navigation is a UX convenience only; every API call is authorized server-side.
const NAV: { href: string; label: string; roles: Role[] }[] = [
  { href: '/dashboard', label: 'Overview', roles: ['owner', 'broker', 'tenant', 'facility_manager', 'admin'] },
  { href: '/dashboard/properties', label: 'Properties & units', roles: ['owner', 'broker', 'admin', 'facility_manager'] },
  { href: '/dashboard/listings', label: 'Listings', roles: ['owner', 'broker', 'admin'] },
  { href: '/dashboard/inquiries', label: 'Inquiries', roles: ['owner', 'broker', 'admin'] },
  { href: '/dashboard/visits', label: 'Visits', roles: ['owner', 'broker', 'admin', 'tenant'] },
  { href: '/dashboard/applications', label: 'Applications', roles: ['owner', 'broker', 'admin', 'tenant'] },
  { href: '/dashboard/leases', label: 'Leases', roles: ['owner', 'broker', 'admin'] },
  { href: '/dashboard/my-lease', label: 'My lease & rent', roles: ['tenant'] },
  { href: '/dashboard/maintenance', label: 'Maintenance', roles: ['owner', 'broker', 'admin', 'tenant', 'facility_manager'] },
  { href: '/dashboard/analytics', label: 'Analytics', roles: ['owner', 'broker', 'admin'] },
  { href: '/dashboard/notifications', label: 'Notifications', roles: ['owner', 'broker', 'tenant', 'facility_manager', 'admin'] },
  { href: '/dashboard/jobs', label: 'Background jobs', roles: ['admin'] },
  { href: '/dashboard/users', label: 'Users', roles: ['admin'] },
  { href: '/dashboard/audit', label: 'Audit log', roles: ['admin'] },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (ready && !user) router.replace('/login'); }, [ready, user, router]);
  if (!ready || !user) return <Loading />;
  return (
    <div className="grid gap-6 md:grid-cols-[210px_1fr]">
      <nav aria-label="Dashboard" className="md:sticky md:top-4 md:self-start">
        <ul className="flex flex-wrap gap-1 md:flex-col">
          {NAV.filter((n) => n.roles.includes(user.role)).map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={path === n.href ? 'page' : undefined}
                className={`block rounded-md px-3 py-2 text-sm ${path === n.href ? 'bg-blue-700 text-white' : 'hover:bg-slate-200'}`}>{n.label}</Link>
            </li>
          ))}
        </ul>
      </nav>
      <div>{children}</div>
    </div>
  );
}
