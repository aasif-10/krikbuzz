import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { env } from './env';
import { logger } from './logger';

declare global {
  // eslint-disable-next-line no-var
  var __krikbuzzPrisma: PrismaClient | undefined;
}

export const prisma: PrismaClient =
  globalThis.__krikbuzzPrisma ??
  new PrismaClient({
    datasources: {
      db: { url: env.DATABASE_URL },
    },
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (env.NODE_ENV !== 'production') {
  globalThis.__krikbuzzPrisma = prisma;
}

/**
 * Derives a direct (non-pooled) PostgreSQL connection URL for session-level
 * advisory locks. Uses DIRECT_URL when set, otherwise automatically strips
 * Neon's `-pooler` host suffix and `channel_binding=require` for `pg` safety.
 */
export function resolveAdvisoryLockConnectionUrl(): string {
  const raw = env.DIRECT_URL.trim() || env.DATABASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.hostname.includes('-pooler.') && parsed.hostname.endsWith('.neon.tech')) {
      parsed.hostname = parsed.hostname.replace('-pooler.', '.');
    }
    parsed.searchParams.delete('channel_binding');
    return parsed.toString();
  } catch {
    return raw;
  }
}

/**
 * Opens a dedicated PostgreSQL session connection for advisory locks.
 * Never use a pooled Prisma query for session-level advisory locks because
 * the lock is bound to the underlying TCP session lifetime.
 */
export function createDedicatedPgClient(): Client {
  return new Client({
    connectionString: resolveAdvisoryLockConnectionUrl(),
  });
}

export async function disconnectDb(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Prisma disconnected');
}
