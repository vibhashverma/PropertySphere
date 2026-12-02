'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg } from '@/lib/api';
import { Button, Empty, ErrorBox, Loading, PageTitle, useToast } from '@/components/ui';

export default function NotificationsPage() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<any>('/notifications') });
  const qc = useQueryClient();
  const toast = useToast();
  const read = async (id: string) => {
    try { await api(`/notifications/${id}/read`, { method: 'POST', body: {} }); await qc.invalidateQueries({ queryKey: ['notifications'] }); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
  return (
    <div>
      <PageTitle>Notifications</PageTitle>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} retry={() => q.refetch()} />}
      {q.data && q.data.data.length === 0 && <Empty>No notifications yet.</Empty>}
      <ul className="space-y-2">
        {q.data?.data.map((n: any) => (
          <li key={n.id} className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${n.read_at ? 'border-slate-200 bg-white' : 'border-blue-300 bg-blue-50'}`}>
            <div>
              <p className="font-medium">{n.title}</p>
              {n.body && <p className="text-sm text-slate-600">{n.body}</p>}
              <p className="text-xs text-slate-400">{new Date(n.created_at).toLocaleString()}</p>
            </div>
            {!n.read_at && <Button variant="secondary" onClick={() => read(n.id)}>Mark read</Button>}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-slate-500">Email delivery is a sandbox: messages are recorded, not sent to a real mailbox.</p>
    </div>
  );
}
