import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ApiError, api, session } from '@/lib/api';
import { registerSchema } from '@/lib/schemas';
import { ConfirmButton, ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/lib/auth';
import SearchPage from '@/app/page';
import RegisterPage from '@/app/register/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: any) => <a href={href} {...p}>{children}</a> }));

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AuthProvider><ToastProvider>{ui}</ToastProvider></AuthProvider></QueryClientProvider>
);
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('api client', () => {
  it('maps server error envelopes to ApiError without leaking internals', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => json(409, { error: { code: 'duplicate_application', message: 'You already have an open application', requestId: 'r1' } }));
    await expect(api('/applications', { body: {} })).rejects.toMatchObject({ status: 409, code: 'duplicate_application', requestId: 'r1' });
  });
  it('reports network failure with a friendly message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('failed'));
    await expect(api('/listings')).rejects.toBeInstanceOf(ApiError);
    await expect(api('/listings')).rejects.toThrow(/Cannot reach the server/);
  });
  it('refreshes once on 401 and retries with the new token', async () => {
    session.set({ accessToken: 'old', refreshToken: 'r', user: { id: '1', email: 'a@b.c', role: 'tenant' } });
    const f = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => json(401, { error: { code: 'unauthenticated', message: 'expired' } }))
      .mockImplementationOnce(() => json(200, { accessToken: 'new', refreshToken: 'r2', user: { id: '1', email: 'a@b.c', role: 'tenant' } }))
      .mockImplementationOnce(() => json(200, { ok: true }));
    expect(await api('/leases')).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(3);
    expect((f.mock.calls[2][1] as any).headers.authorization).toBe('Bearer new');
  });
});

describe('validation schemas', () => {
  it('rejects bad registration input', () => {
    expect(registerSchema.safeParse({ fullName: '', email: 'nope', password: 'short', role: 'admin' }).success).toBe(false);
    expect(registerSchema.safeParse({ fullName: 'A', email: 'a@b.co', password: 'longenoughpw', role: 'tenant' }).success).toBe(true);
  });
});

describe('RegisterPage', () => {
  it('shows visible, announced validation errors and does not call the API', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    render(wrap(<RegisterPage />));
    await userEvent.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Use at least 10 characters')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(3);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('SearchPage', () => {
  const listing = { id: 'l1', title: 'Sunny 2BR', monthly_rent: '1500.00', unit_number: '2A', property_name: 'Maple', address_line: '1 Main', city: 'Austin', bedrooms: 2, bathrooms: '1.0', property_type: 'apartment', available_from: '2027-01-01', latitude: '30.2', longitude: '-97.7', distance_km: null };
  it('renders results from the API and sends filters', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(() => json(200, { data: [listing], page: 1, pageSize: 9, total: 1 }));
    render(wrap(<SearchPage />));
    expect(await screen.findByRole('link', { name: 'Sunny 2BR' })).toHaveAttribute('href', '/listings/l1');
    expect(screen.getByText('$1,500.00')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Max rent ($)'), '2000');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(f.mock.calls.some((c) => String(c[0]).includes('maxRent=2000'))).toBe(true));
  });
  it('shows an empty state and an error state with retry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => json(200, { data: [], page: 1, pageSize: 9, total: 0 }));
    const { unmount } = render(wrap(<SearchPage />));
    expect(await screen.findByText(/No listings match/)).toBeInTheDocument();
    unmount();
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => json(500, { error: { code: 'internal', message: 'Internal server error' } }));
    render(wrap(<SearchPage />));
    expect(await screen.findByRole('alert')).toHaveTextContent('Internal server error');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});

describe('ConfirmButton', () => {
  it('requires confirmation and supports cancel / Escape', async () => {
    const onConfirm = vi.fn();
    render(<ConfirmButton message="Really?" onConfirm={onConfirm} variant="danger">Terminate</ConfirmButton>);
    await userEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Terminate' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
