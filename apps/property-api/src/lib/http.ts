import type { NextFunction, Request, RequestHandler, Response } from 'express';
import crypto from 'node:crypto';
import { ZodError, type ZodTypeAny, z } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what = 'Resource') => new HttpError(404, 'not_found', `${what} not found`);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, 'forbidden', msg);
export const conflict = (code: string, msg: string) => new HttpError(409, code, msg);

export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'validation_error', 'Invalid input', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export function requestId(req: Request, res: Response, next: NextFunction) {
  const id = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  (req as any).id = id;
  res.setHeader('x-request-id', id);
  next();
}

export function log(level: string, msg: string, extra: Record<string, unknown> = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...extra }));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const rid = (req as any).id;
  if (err instanceof HttpError) return void res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId: rid } });
  if (err instanceof ZodError) return void res.status(400).json({ error: { code: 'validation_error', message: 'Invalid input', requestId: rid } });
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr?.code === '23P01') return void res.status(409).json({ error: { code: 'lease_overlap', message: 'Unit already has an overlapping active lease', requestId: rid } });
  if (pgErr?.code === '23505') return void res.status(409).json({ error: { code: 'duplicate', message: 'Duplicate record', requestId: rid } });
  if (pgErr?.code === '22P02') return void res.status(400).json({ error: { code: 'invalid_id', message: 'Malformed identifier', requestId: rid } });
  log('error', 'unhandled', { requestId: rid, err: String((err as Error)?.stack ?? err) });
  res.status(500).json({ error: { code: 'internal', message: 'Internal server error', requestId: rid } });
}

export const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) });
export const uuid = z.string().uuid();
