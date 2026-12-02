'use client';
import { useState } from 'react';
import { api, fmtDate } from '@/lib/api';
import { Badge, Button, Card, ConfirmButton, Field, PageTitle, Select } from '@/components/ui';
import { ListView, useAction, useList } from '@/components/data';

export default function UsersPage() {
  const q = useList<any[]>('users', '/auth/admin/users');
  const run = useAction(['users']);
  const [f, setF] = useState({ fullName: '', email: '', password: '', role: 'facility_manager' });
  return (
    <div>
      <PageTitle>Users</PageTitle>
      <Card className="mb-4">
        <h2 className="mb-2 font-semibold">Create staff account</h2>
        <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); run(() => api('/auth/admin/users', { body: f }), 'User created').then(() => setF({ ...f, fullName: '', email: '', password: '' })); }}>
          <Field label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} required />
          <Field label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
          <Field label="Password" type="password" minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />
          <Select label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{['facility_manager', 'admin', 'owner', 'broker', 'tenant'].map((r) => <option key={r}>{r}</option>)}</Select>
          <div><Button type="submit">Create</Button></div>
        </form>
      </Card>
      <ListView q={q} empty="No users." cols={[
        { header: 'Name', cell: (u) => u.full_name }, { header: 'Email', cell: (u) => u.email },
        { header: 'Role', cell: (u) => <Badge value={u.role} /> }, { header: 'Created', cell: (u) => fmtDate(u.created_at) },
        { header: 'Status', cell: (u) => (u.active ? <Badge value="active" /> : <Badge value="disabled" />) },
        { header: '', cell: (u) => (u.active
          ? <ConfirmButton variant="danger" message={`Disable ${u.email}? Their sessions end immediately.`} onConfirm={() => run(() => api(`/auth/admin/users/${u.id}/deactivate`, { method: 'POST', body: {} }), 'Account disabled')}>Disable</ConfirmButton>
          : <Button variant="secondary" onClick={() => run(() => api(`/auth/admin/users/${u.id}/reactivate`, { method: 'POST', body: {} }), 'Account re-enabled')}>Re-enable</Button>) },
      ]} />
    </div>
  );
}
