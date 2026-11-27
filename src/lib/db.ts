import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  // Never enable SQL query logging by default in a reporting application.
  new PrismaClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
