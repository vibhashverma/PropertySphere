'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api, errMsg } from '@/lib/api';
import { Empty, ErrorBox, Loading, useToast } from './ui';

export interface Col<T> { header: string; cell: (row: T) => ReactNode }

export function DataTable<T extends { id: string | number }>({ rows, cols, empty }: { rows: T[]; cols: Col<T>[]; empty: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-100 text-xs uppercase text-slate-600">
          <tr>{cols.map((c) => <th key={c.header} scope="col" className="px-3 py-2 font-medium">{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-100 align-top">{cols.map((c) => <td key={c.header} className="px-3 py-2">{c.cell(r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Fetch a list endpoint and render loading / error / table states. */
export function useList<T = any>(key: string, path: string, enabled = true) {
  return useQuery<T>({ queryKey: [key], queryFn: () => api<T>(path), enabled });
}
export function ListView<T extends { id: string | number }>({ q, cols, empty }: { q: ReturnType<typeof useList<T[]>>; cols: Col<T>[]; empty: string }) {
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return <DataTable rows={q.data ?? []} cols={cols} empty={empty} />;
}

/** Returns a runner that calls the API, toasts the outcome and refreshes the given query keys. */
export function useAction(invalidate: string[]) {
  const qc = useQueryClient();
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); await Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: [k] }))); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
}
