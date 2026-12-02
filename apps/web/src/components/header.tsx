'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { Button } from './ui';

export function Header() {
  const { user, logout } = useAuth();
  const router = useRouter();
  return (
    <header className="border-b border-slate-200 bg-white">
      <nav aria-label="Main" className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link href="/" className="text-lg font-bold text-blue-800">PropertySphere</Link>
        <div className="flex items-center gap-3 text-sm">
          <Link href="/" className="hover:underline">Search</Link>
          {user ? (
            <>
              <Link href="/dashboard" className="hover:underline">Dashboard</Link>
              <span className="hidden text-slate-500 sm:inline">{user.email} · {user.role.replace('_', ' ')}</span>
              <Button variant="secondary" onClick={async () => { await logout(); router.push('/'); }}>Sign out</Button>
            </>
          ) : (
            <>
              <Link href="/login" className="hover:underline">Sign in</Link>
              <Link href="/register" className="rounded-md bg-blue-700 px-3 py-1.5 text-white">Register</Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
