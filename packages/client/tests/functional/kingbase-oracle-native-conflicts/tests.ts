import { Providers } from '../_utils/providers'
import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare let prisma: PrismaClient

testMatrix.setupTestSuite(
  () => {
    beforeEach(async () => {
      await prisma.user.deleteMany()
    })

    test('createMany skips stored and within-batch duplicates without overwriting rows', async () => {
      await prisma.user.create({ data: { id: 1, email: 'kept@example.com', name: 'original' } })
      const result = await prisma.user.createMany({
        data: [
          { id: 1, email: 'kept@example.com', name: 'ignored' },
          { id: 2, email: 'second@example.com' },
          { id: 3, email: 'second@example.com' },
          { id: 4, email: 'fourth@example.com' },
        ],
        skipDuplicates: true,
      })
      expect(result).toEqual({ count: 2 })
      expect(await prisma.user.count()).toBe(3)
      expect(await prisma.user.findUnique({ where: { id: 1 } })).toMatchObject({ name: 'original' })
    })

    test('createManyAndReturn skips conflicts and returns only inserted rows', async () => {
      await prisma.user.create({ data: { id: 1, email: 'kept@example.com', name: 'original' } })
      const rows = await prisma.user.createManyAndReturn({
        data: [
          { id: 1, email: 'kept@example.com', name: 'ignored' },
          { id: 2, email: 'second@example.com', name: 'second' },
          { id: 3, email: 'second@example.com', name: 'ignored' },
          { id: 4, email: 'fourth@example.com', name: 'fourth' },
        ],
        skipDuplicates: true,
        select: { id: true, name: true },
      })
      expect(rows.sort((a, b) => a.id - b.id)).toEqual([
        { id: 2, name: 'second' },
        { id: 4, name: 'fourth' },
      ])
      expect(await prisma.user.findUnique({ where: { id: 1 } })).toMatchObject({ name: 'original' })
    })

    test('upsert updates the conflict key and returns the new key', async () => {
      await prisma.user.create({ data: { id: 1, email: 'kept@example.com', name: 'original' } })
      const row = await prisma.user.upsert({
        where: { id: 1 },
        create: { id: 1, email: 'kept@example.com' },
        update: { id: 2, name: 'moved' },
        select: { id: true, email: true, name: true },
      })
      expect(row).toEqual({ id: 2, email: 'kept@example.com', name: 'moved' })
      expect(await prisma.user.findUnique({ where: { id: 1 } })).toBeNull()
    })

    test('empty upsert update preserves existing values and still creates absent rows', async () => {
      await prisma.user.create({ data: { id: 1, email: 'kept@example.com', name: 'original' } })
      const existing = await prisma.user.upsert({
        where: { id: 1 },
        create: { id: 1, email: 'ignored@example.com' },
        update: {},
      })
      expect(existing).toEqual({ id: 1, email: 'kept@example.com', name: 'original' })
      const created = await prisma.user.upsert({
        where: { id: 2 },
        create: { id: 2, email: 'new@example.com' },
        update: {},
      })
      expect(created).toEqual({ id: 2, email: 'new@example.com', name: null })
    })
  },
  {
    optOut: {
      from: Object.values(Providers).filter((provider) => provider !== Providers.KINGBASE_ORACLE),
      reason: 'Regression for the verified KES Oracle native conflict-write capability.',
    },
  },
)
