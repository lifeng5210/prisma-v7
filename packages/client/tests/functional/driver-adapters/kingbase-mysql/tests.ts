import { Providers } from '../../_utils/providers'
import testMatrix from './_matrix'
// @ts-ignore
import type { PrismaClient } from './generated/prisma/client'

declare let prisma: PrismaClient

testMatrix.setupTestSuite(
  () => {
    beforeAll(async () => {
      await prisma.jsonFilterItem.createMany({
        data: [2, 5, 7, '7', null, -1.25, 5.25].map((count, id) => ({ id, payload: { count } })),
      })
    })

    test.each([
      ['gt', 5, [2, 6]],
      ['gte', 5, [1, 2, 6]],
      ['lt', 5, [0, 5]],
      ['lte', 5, [0, 1, 5]],
      ['gte', 5.25, [2, 6]],
      ['lte', -1.25, [5]],
    ] as const)('compares JSON numeric paths with %s %s', async (operator, threshold, ids) => {
      const filters = {
        gt: { path: '$.count', gt: threshold },
        gte: { path: '$.count', gte: threshold },
        lt: { path: '$.count', lt: threshold },
        lte: { path: '$.count', lte: threshold },
      }
      const rows = await prisma.jsonFilterItem.findMany({
        where: { payload: filters[operator] },
        orderBy: { id: 'asc' },
        select: { id: true },
      })
      expect(rows.map((row) => row.id)).toEqual(ids)
    })
  },
  {
    optOut: {
      from: [
        Providers.SQLITE,
        Providers.POSTGRESQL,
        Providers.MYSQL,
        Providers.MONGODB,
        Providers.COCKROACHDB,
        Providers.SQLSERVER,
        Providers.KINGBASE_ORACLE,
      ],
      reason: 'covers Kingbase MySQL JSON numeric bindings',
    },
  },
)
