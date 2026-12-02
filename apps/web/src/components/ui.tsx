'use client';
import { createContext, useCallback, useContext, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({ variant = 'primary', loading, className = '', children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const v = { primary: 'bg-blue-700 text-white hover:bg-blue-800', secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-100', danger: 'bg-red-700 text-white hover:bg-red-800', ghost: 'text-blue-700 hover:bg-blue-50' }[variant];
  return (
    <button {...p} disabled={disabled || loading} aria-busy={loading} className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${v} ${className}`}>
      {loading && <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

const input = 'w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm aria-[invalid=true]:border-red-600';
export function Field({ label, error, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <input id={id} {...p} aria-invalid={!!error} aria-describedby={error ? id + '-e' : hint ? id + '-h' : undefined} className={input} />
      {hint && !error && <p id={id + '-h'} className="mt-1 text-xs text-slate-500">{hint}</p>}
      {error && <p id={id + '-e'} role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}
export function TextArea({ label, error, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <textarea id={id} rows={3} {...p} aria-invalid={!!error} className={input} />
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}
export function Select({ label, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <select id={id} {...p} className={input}>{children}</select>
    </div>
  );
}
export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-lg border border-slate-200 bg-white p-4 shadow-sm ${className}`}>{children}</div>
);

const green = 'bg-green-100 text-green-800', red = 'bg-red-100 text-red-800', amber = 'bg-amber-100 text-amber-800';
const tone: Record<string, string> = {
  active: green, approved: green, paid: green, resolved: green, published: green, held: green, signed: green, confirmed: green, completed: green, succeeded: green,
  rejected: red, overdue: red, failed: red, terminated: red, urgent: red, cancelled: red, high: 'bg-orange-100 text-orange-800',
  partial: amber, pending_signature: amber, under_review: amber, in_progress: amber, pending: amber, sent: amber,
};
export const Badge = ({ value }: { value: string }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${tone[value] ?? 'bg-slate-100 text-slate-700'}`}>{value.replace(/_/g, ' ')}</span>
);

export const Loading = ({ label = 'Loading…' }: { label?: string }) => <p role="status" className="p-6 text-sm text-slate-500">{label}</p>;
export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{children}</div>
);
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      {msg}
      {retry && <button onClick={retry} className="ml-3 underline">Retry</button>}
    </div>
  );
}
export const PageTitle = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="mb-4 flex items-center justify-between gap-3"><h1 className="text-xl font-semibold">{children}</h1>{action}</div>
);

// ---- toasts ----
const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const n = useRef(0);
  const push = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++n.current;
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-50 space-y-2">
        {items.map((t) => (
          <div key={t.id} role={t.kind === 'err' ? 'alert' : 'status'} className={`max-w-sm rounded-md px-4 py-2 text-sm text-white shadow-lg ${t.kind === 'err' ? 'bg-red-700' : 'bg-slate-800'}`}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---- confirmation dialog ----
export function ConfirmButton({ children, message, onConfirm, variant = 'secondary', ...p }: { children: ReactNode; message: string; onConfirm: () => void | Promise<void>; variant?: Variant } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} {...p} onClick={() => setOpen(true)}>{children}</Button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Confirm action" className="fixed inset-0 z-40 flex items-center justify-center bg-black/40" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          <div className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl">
            <p className="mb-4 text-sm">{message}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" autoFocus onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant={variant === 'danger' ? 'danger' : 'primary'} onClick={async () => { setOpen(false); await onConfirm(); }}>Confirm</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
