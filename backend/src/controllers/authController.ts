import type { Request, Response } from 'express';
import { z } from 'zod';
import { getUserById, login, signup } from '../services/authService';
import { UnauthorizedError } from '../utils/errors';

export const signupSchema = z.object({
  email: z.string().email('Please provide a valid email address').max(255),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(80),
});

export const loginSchema = z.object({
  email: z.string().email('Please provide a valid email address').max(255),
  password: z.string().min(1, 'Password is required').max(128),
});

export async function handleSignup(req: Request, res: Response): Promise<void> {
  const result = await signup(req.body as z.infer<typeof signupSchema>);
  res.status(201).json(result);
}

export async function handleLogin(req: Request, res: Response): Promise<void> {
  const result = await login(req.body as z.infer<typeof loginSchema>);
  res.status(200).json(result);
}

export async function handleMe(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    throw new UnauthorizedError();
  }
  const user = await getUserById(req.user.id);
  res.status(200).json({ user });
}
