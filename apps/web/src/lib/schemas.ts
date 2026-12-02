import { z } from 'zod';

export const registerSchema = z.object({
  fullName: z.string().min(1, 'Name is required').max(120),
  email: z.email('Enter a valid email'),
  password: z.string().min(10, 'Use at least 10 characters'),
  role: z.enum(['tenant', 'owner', 'broker']),
});

