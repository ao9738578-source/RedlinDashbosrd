// Prisma client — supports PostgreSQL (production) and SQLite (local fallback)
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

// ---------------------------------------------------------------------------
// If DATABASE_URL is already a PostgreSQL URL, use it as-is.
// Only fall back to the pinned SQLite location when the URL is empty or a
// relative `file:` path.
// ---------------------------------------------------------------------------
const envUrl = process.env.DATABASE_URL ?? ''
const isPostgres =
  envUrl.startsWith('postgresql://') || envUrl.startsWith('postgres://')

if (!isPostgres) {
  const envFile = envUrl.startsWith('file:') ? envUrl.slice('file:'.length) : ''
  if (!envFile || !path.isAbsolute(envFile)) {
    const dbFile = path.join(process.cwd(), 'db', 'custom.db')
    try {
      fs.mkdirSync(path.dirname(dbFile), { recursive: true })
    } catch {
      // directory already exists or FS is read-only
    }
    process.env.DATABASE_URL = `file:${dbFile}`
  }
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db