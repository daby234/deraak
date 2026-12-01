import { PrismaClient } from '@prisma/client'
import { protectPrivateData } from './private-data'

const globalForPrisma = globalThis as unknown as {
  privatePrisma: ReturnType<typeof protectPrivateData> | undefined
}

function applicationDatabaseUrl() {
  const configured = process.env.DATABASE_URL
  if (!configured?.startsWith('file:')) return configured
  const separator = configured.indexOf('?')
  const file = separator === -1 ? configured : configured.slice(0, separator)
  const options = new URLSearchParams(separator === -1 ? '' : configured.slice(separator + 1))
  // SQLite has one writer. Queue on the pool rather than blocking Prisma's
  // native worker threads with simultaneous BEGIN IMMEDIATE calls (P1008).
  // Keep the deployment URL and database file unchanged.
  options.set('connection_limit', '1')
  return `${file}?${options}`
}

const databaseUrl = applicationDatabaseUrl()

export const db =
  globalForPrisma.privatePrisma ??
  // Never enable SQL query logging by default in a reporting application.
  protectPrivateData(new PrismaClient(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined))

// Next route bundles must reuse the same pool in production as well as during
// development. Multiple clients would defeat the single-writer queue.
globalForPrisma.privatePrisma = db
