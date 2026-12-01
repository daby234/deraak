import { PrismaClient } from '@prisma/client'
import { protectPrivateData } from './private-data'

const globalForPrisma = globalThis as unknown as {
  privatePrisma: ReturnType<typeof protectPrivateData> | undefined
}

export const db =
  globalForPrisma.privatePrisma ??
  // Never enable SQL query logging by default in a reporting application.
  protectPrivateData(new PrismaClient())

if (process.env.NODE_ENV !== 'production') globalForPrisma.privatePrisma = db
