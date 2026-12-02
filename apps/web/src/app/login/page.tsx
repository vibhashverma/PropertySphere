'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { errMsg } from '@/lib/api';
import { Button, Card, Field } from '@/components/ui';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto max-w-sm">
      <Card>
        <h1 className="mb-3 text-xl font-semibold">Sign in</h1>
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError('');
          try { await login(email, password); router.push('/dashboard'); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
        }}>
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" loading={busy} className="w-full">Sign in</Button>
        </form>
        <p className="mt-3 text-sm">No account? <Link href="/register" className="text-blue-800 underline">Register</Link></p>
      </Card>
    </div>
  );
}
