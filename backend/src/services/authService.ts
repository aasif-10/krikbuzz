import bcrypt from 'bcryptjs';
import { prisma } from '../config/db';
import { signAuthToken, type AuthUser } from '../middleware/auth';
import { ConflictError, UnauthorizedError } from '../utils/errors';

const BCRYPT_ROUNDS = 10;

export interface AuthResult {
  token: string;
  user: AuthUser;
}

export async function signup(input: {
  email: string;
  password: string;
  name: string;
}): Promise<AuthResult> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new ConflictError('An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  // Public signups are ALWAYS assigned the 'fan' role regardless of any extra input fields.
  const userRecord = await prisma.user.create({
    data: {
      email,
      passwordHash,
      name: input.name.trim(),
      role: 'fan',
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
    },
  });

  const user: AuthUser = {
    id: userRecord.id,
    email: userRecord.email,
    name: userRecord.name,
    role: userRecord.role,
  };

  return {
    token: signAuthToken(user),
    user,
  };
}

export async function login(input: { email: string; password: string }): Promise<AuthResult> {
  const email = input.email.trim().toLowerCase();
  const userRecord = await prisma.user.findUnique({ where: { email } });
  if (!userRecord) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const passwordMatches = await bcrypt.compare(input.password, userRecord.passwordHash);
  if (!passwordMatches) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const user: AuthUser = {
    id: userRecord.id,
    email: userRecord.email,
    name: userRecord.name,
    role: userRecord.role,
  };

  return {
    token: signAuthToken(user),
    user,
  };
}

export async function getUserById(id: string): Promise<AuthUser> {
  const userRecord = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
    },
  });
  if (!userRecord) {
    throw new UnauthorizedError('User account no longer exists');
  }
  return userRecord;
}
