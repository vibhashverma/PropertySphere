'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/lib/auth';
import { errMsg } from '@/lib/api';
import { registerSchema } from '@/lib/schemas';
import { Button, Card, Field, Select } from '@/components/ui';

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const [f, setF] = useState({ fullName: '', email: '', password: '', role: 'tenant' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto max-w-sm">
      <Card>
        <h1 className="mb-3 text-xl font-semibold">Create an account</h1>
        <form noValidate className="space-y-3" onSubmit={async (e) => {
          e.preventDefault(); setError('');
          const r = registerSchema.safeParse(f);
          if (!r.success) { const o: Record<string, string> = {}; for (const i of r.error.issues) o[String(i.path[0])] ??= i.message; return setErrs(o); }
          setErrs({}); setBusy(true);
          try { await register(r.data); router.push('/dashboard'); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
        }}>
          <Field label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} error={errs.fullName} autoComplete="name" />
          <Field label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={errs.email} autoComplete="email" />
          <Field label="Password" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={errs.password} hint="At least 10 characters" autoComplete="new-password" />
          <Select label="I am a" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="tenant">Tenant / prospective tenant</option><option value="owner">Property owner</option><option value="broker">Broker</option>
          </Select>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" loading={busy} className="w-full">Create account</Button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Facility manager and admin accounts are created by an administrator.</p>
      </Card>
    </div>
  );
}
