import { randomUUID } from 'node:crypto'

import { ColumnTypeEnum, type SqlQuery } from '@prisma-kb/driver-adapter-utils'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { PrismaKbMysqlAdapterFactory, rewriteQuestionMarkPlaceholders } from '../kingbase-mysql'

type MockConnection = {
  query: ReturnType<typeof vi.fn>
  connect: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  release: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  off: ReturnType<typeof vi.fn>
}

type MockPool = {
  query: ReturnType<typeof vi.fn>
  connect: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  off: ReturnType<typeof vi.fn>
}

const query: SqlQuery = {
  sql: 'SELECT id FROM `UserTest` WHERE id = ?',
  args: [1],
  argTypes: [{ scalarType: 'int', arity: 'scalar' }],
}

function createPool(): { pool: MockPool; connection: MockConnection } {
  const connection: MockConnection = {
    query: vi.fn().mockResolvedValue({ fields: [], rows: [], rowCount: 0 }),
    connect: vi.fn().mockRejectedValue(new Error('an active transaction connection must not be reconnected')),
    end: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  }
  const pool: MockPool = {
    query: vi.fn().mockResolvedValue({
      fields: [{ name: 'id', dataTypeID: 23 }],
      rows: [[1]],
      rowCount: 1,
    }),
    connect: vi.fn().mockResolvedValue(connection),
    end: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    off: vi.fn(),
  }

  return { pool, connection }
}

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI)(
  'real MYSQL rejects Oracle ROWID and preserves database error codes',
  async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory({
      connectionString: process.env.TEST_KINGBASE_MYSQL_URI!,
      max: 1,
    }).connect()
    const sqlQuery = (sql: string, args: SqlQuery['args'] = []): SqlQuery => ({
      sql,
      args,
      argTypes: args.map(() => ({ scalarType: 'string', arity: 'scalar' })),
    })
    try {
      const catalog = await adapter.queryRaw(sqlQuery("SELECT oid FROM pg_catalog.pg_type WHERE typname = 'rowid'"))
      expect(catalog.rows).toEqual([])
      for (const { sql, args, code } of [
        { sql: 'SELECT CAST(NULL AS ROWID) AS value', args: [], code: '42704' },
        { sql: 'SELECT CAST(? AS ROWID) AS value', args: ['AAAAAAAAAAABAAAAAAAAAAA'], code: '42704' },
        { sql: 'SELECT nextrowid() AS value', args: [], code: '42883' },
      ]) {
        await expect(adapter.queryRaw(sqlQuery(sql, args))).rejects.toMatchObject({
          cause: { originalCode: code, code },
        })
      }
      const result = await adapter.queryRaw(sqlQuery('SELECT 1 AS value'))
      expect(result.columnTypes).toEqual([ColumnTypeEnum.Int32])
      expect(result.rows).toEqual([[1]])
    } finally {
      await adapter.dispose()
    }
  },
  20000,
)

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI).each([false, true])(
  'real MYSQL BIT byte parameters preserve numeric values with declared width: %s',
  async (declaredWidth) => {
    const adapter = await new PrismaKbMysqlAdapterFactory(process.env.TEST_KINGBASE_MYSQL_URI!).connect()
    const transaction = await adapter.startTransaction()
    const sqlQuery = (sql: string): SqlQuery => ({ sql, args: [], argTypes: [] })
    try {
      for (const width of [1, 7, 8, 9, 16, 17, 63, 64]) {
        const dbType = declaredWidth ? `BIT(${width})` : 'Bit'
        const table = `adapter_bit_${randomUUID().replaceAll('-', '')}`
        await transaction.executeRaw(
          sqlQuery(`CREATE TEMPORARY TABLE \`${table}\` (id INT PRIMARY KEY, value BIT(${width}))`),
        )
        const maximum = (1n << BigInt(width)) - 1n
        const maxBytes = Buffer.from(maximum.toString(16).padStart(Math.ceil(width / 8) * 2, '0'), 'hex')
        const inputs = [Buffer.alloc(0), Buffer.from([0]), Buffer.from([1]), Buffer.from([0, 1]), maxBytes, null]
        if (width === 64) inputs.push(Buffer.from([0, 0, 0, 0, 0, 6, 107, 58]))
        for (const [id, value] of inputs.entries()) {
          await transaction.executeRaw({
            sql: `INSERT INTO \`${table}\` VALUES (?, ?)`,
            args: [id, value],
            argTypes: [
              { scalarType: 'int', arity: 'scalar' },
              { scalarType: 'bytes', dbType, arity: 'scalar' },
            ],
          })
        }
        const result = await transaction.queryRaw(sqlQuery(`SELECT value FROM \`${table}\` ORDER BY id`))
        expect(result.columnTypes).toEqual([ColumnTypeEnum.Bytes])
        const zero = Buffer.alloc(Math.ceil(width / 8))
        const one = Buffer.from(zero)
        one[one.length - 1] = 1
        const expected = [[zero], [zero], [one], [one], [maxBytes], [null]]
        if (width === 64) expected.push([Buffer.from([0, 0, 0, 0, 0, 6, 107, 58])])
        expect(result.rows).toEqual(expected)
        const bitType = { scalarType: 'bytes', dbType, arity: 'scalar' } as const
        const number = (value: Buffer) => value.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n)
        for (const value of inputs.filter((value): value is Buffer => value !== null)) {
          const matches = inputs.flatMap((input, id) =>
            input !== null && number(input) === number(value) ? [[id]] : [],
          )
          const filtered = await transaction.queryRaw({
            sql: `SELECT id FROM \`${table}\` WHERE value = ? ORDER BY id`,
            args: [value],
            argTypes: [bitType],
          })
          expect(filtered.rows).toEqual(matches)
        }
        const inResult = await transaction.queryRaw({
          sql: `SELECT id FROM \`${table}\` WHERE value IN (?, ?) ORDER BY id`,
          args: [Buffer.from([0]), maxBytes],
          argTypes: [bitType, bitType],
        })
        expect(inResult.rows).toEqual(
          inputs.flatMap((input, id) => (input !== null && [0n, maximum].includes(number(input)) ? [[id]] : [])),
        )
        await transaction.executeRaw({
          sql: `UPDATE \`${table}\` SET value = ? WHERE id = 0`,
          args: [maxBytes],
          argTypes: [bitType],
        })
        const updated = await transaction.queryRaw({
          sql: `SELECT id FROM \`${table}\` WHERE id = 0 AND value = ?`,
          args: [maxBytes],
          argTypes: [bitType],
        })
        expect(updated.rows).toEqual([[0]])
        if (width < 64) {
          const overflow = Buffer.from(
            (1n << BigInt(width)).toString(16).padStart(Math.ceil((width + 1) / 8) * 2, '0'),
            'hex',
          )
          await transaction.executeRaw(sqlQuery('SAVEPOINT bit_overflow'))
          await expect(
            transaction.executeRaw({
              sql: `INSERT INTO \`${table}\` VALUES (100, ?)`,
              args: [overflow],
              argTypes: [{ scalarType: 'bytes', dbType, arity: 'scalar' }],
            }),
          ).rejects.toMatchObject({ cause: { kind: 'LengthMismatch' } })
          await transaction.executeRaw(sqlQuery('ROLLBACK TO SAVEPOINT bit_overflow'))
          await transaction.executeRaw(sqlQuery('RELEASE SAVEPOINT bit_overflow'))
        }
      }
    } finally {
      try {
        await transaction.executeRaw(sqlQuery('ROLLBACK'))
      } finally {
        await transaction.rollback()
        await adapter.dispose()
      }
    }
  },
  20000,
)

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI)(
  'real MYSQL JSON results preserve scalar strings and SQL NULL',
  async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory(process.env.TEST_KINGBASE_MYSQL_URI!).connect()
    const values = [
      '123',
      'true',
      'false',
      'null',
      '{}',
      '[]',
      '"quoted"',
      '',
      'hello',
      123,
      true,
      false,
      null,
      [1, '123', null],
      { n: '123' },
    ]
    try {
      for (const jsonType of ['JSON', 'JSONB']) {
        for (const value of values) {
          const result = await adapter.queryRaw({
            sql: `SELECT CAST(? AS ${jsonType}) AS value`,
            args: [JSON.stringify(value)],
            argTypes: [{ scalarType: 'string', arity: 'scalar' }],
          })
          expect(result.columnTypes).toEqual([ColumnTypeEnum.Json])
          expect(JSON.parse(result.rows[0][0] as string)).toEqual(value)
        }
      }
      for (const sql of [
        'SELECT ARRAY[1,2] AS value',
        'SELECT NULL::integer[] AS value',
        'SELECT ARRAY[1] AS value WHERE false',
      ]) {
        await expect(adapter.queryRaw({ sql, args: [], argTypes: [] })).rejects.toMatchObject({
          cause: { kind: 'UnsupportedNativeDataType' },
        })
      }
      await expect(
        adapter.queryRaw({
          sql: 'SELECT CAST(? AS integer[]) AS value',
          args: [[1, 2]],
          argTypes: [{ scalarType: 'int', arity: 'list' }],
        }),
      ).rejects.toThrow('Arrays are not supported')
      expect(
        (
          await adapter.queryRaw({
            sql: 'SELECT 2 IN (?,?) AS value',
            args: [1, 2],
            argTypes: [
              { scalarType: 'int', arity: 'scalar' },
              { scalarType: 'int', arity: 'scalar' },
            ],
          })
        ).rows,
      ).toEqual([[true]])
      const jsonArray = await adapter.queryRaw({
        sql: 'SELECT CAST(? AS JSON) AS value',
        args: [[1, '123', null]],
        argTypes: [{ scalarType: 'json', arity: 'scalar' }],
      })
      expect(JSON.parse(jsonArray.rows[0][0] as string)).toEqual([1, '123', null])
      const ordinaryDriverResult = await adapter.underlyingDriver().query({
        // JSONB has a driver parser on both versions; R3 MYSQL_JSON does not.
        text: 'SELECT CAST($1 AS JSONB) AS value',
        values: ['"123"'],
        rowMode: 'array',
      })
      expect(ordinaryDriverResult.rows).toEqual([['123']])
      const nulls = await adapter.queryRaw({ sql: 'SELECT CAST(NULL AS JSON) AS value', args: [], argTypes: [] })
      expect(nulls.rows).toEqual([[null]])
    } finally {
      await adapter.dispose()
    }
  },
  20000,
)

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI)(
  'real R3 MYSQL JSON columns and functions preserve wire text',
  async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory(process.env.TEST_KINGBASE_MYSQL_URI!).connect()
    try {
      const driverQuery = { text: 'SELECT CAST($1 AS JSON) AS value', values: ['"123"'], rowMode: 'array' as const }
      const before = await adapter.underlyingDriver().query(driverQuery)
      expect(before.fields?.[0].dataTypeID).toBe(4802)
      expect(before.rows).toEqual([['"123"']])

      const transaction = await adapter.startTransaction()
      try {
        const table = `adapter_json_${randomUUID().replaceAll('-', '')}`
        const sqlQuery = (sql: string): SqlQuery => ({ sql, args: [], argTypes: [] })
        await transaction.executeRaw(
          sqlQuery(`CREATE TEMPORARY TABLE \`${table}\` (id INTEGER PRIMARY KEY, value JSON)`),
        )
        const documents = [
          '{"n":"123","array":[true,null]}',
          '[1,"123",null]',
          'null',
          '"null"',
          '123456789012345678901234567890',
          '0.123456789012345678901234567890',
        ]
        for (const [index, document] of documents.entries()) {
          await transaction.executeRaw({
            sql: `INSERT INTO \`${table}\` VALUES (?, CAST(? AS JSON))`,
            args: [index + 1, document],
            argTypes: [
              { scalarType: 'int', arity: 'scalar' },
              { scalarType: 'json', arity: 'scalar' },
            ],
          })
        }
        await transaction.executeRaw(sqlQuery(`INSERT INTO \`${table}\` VALUES (7, NULL)`))
        const result = await transaction.queryRaw(sqlQuery(`SELECT value FROM \`${table}\` ORDER BY id`))
        expect(result.columnTypes).toEqual([ColumnTypeEnum.Json])
        expect(result.rows).toHaveLength(7)
        for (let index = 0; index < 4; index++) {
          expect(JSON.parse(result.rows[index][0] as string)).toEqual(JSON.parse(documents[index]))
        }
        expect(result.rows.slice(4)).toEqual([[documents[4]], [documents[5]], [null]])
        expect(result.rows[2][0]).toBe('null')
        expect(result.rows[3][0]).toBe('"null"')

        for (const [expression, expected] of [
          ["JSON_EXTRACT(value, '$.n')", '123'],
          ['JSON_ARRAYAGG(value)', [JSON.parse(documents[0])]],
          ["JSON_OBJECTAGG('n', value)", { n: JSON.parse(documents[0]) }],
        ] as const) {
          const functionResult = await transaction.queryRaw(
            sqlQuery(`SELECT ${expression} AS value FROM \`${table}\` WHERE id=1`),
          )
          expect(functionResult.columnTypes).toEqual([ColumnTypeEnum.Json])
          expect(JSON.parse(functionResult.rows[0][0] as string)).toEqual(expected)
        }
        const empty = await transaction.queryRaw(sqlQuery(`SELECT value FROM \`${table}\` WHERE false`))
        expect(empty.columnTypes).toEqual([ColumnTypeEnum.Json])
        expect(empty.rows).toEqual([])

        for (const [sql, type] of [
          ["SELECT ARRAY[CAST('null' AS JSON)] AS value", 'sys_json_array'],
          ['SELECT NULL::JSON[] AS value', 'sys_json_array'],
          ["SELECT ARRAY[CAST('null' AS JSON)] AS value WHERE false", 'sys_json_array'],
          ["SELECT ARRAY['null'::sys.mysql_json] AS value", 'mysql_json_array'],
          ['SELECT NULL::sys.mysql_json[] AS value', 'mysql_json_array'],
          ["SELECT ARRAY['null'::sys.mysql_json] AS value WHERE false", 'mysql_json_array'],
        ]) {
          await expect(transaction.queryRaw(sqlQuery(sql))).rejects.toMatchObject({
            cause: { kind: 'UnsupportedNativeDataType', type },
          })
        }
      } finally {
        try {
          await transaction.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })
        } finally {
          await transaction.rollback()
        }
      }
      const after = await adapter.underlyingDriver().query(driverQuery)
      expect(after.rows).toEqual(before.rows)
    } finally {
      await adapter.dispose()
    }
  },
  20000,
)

describe('PrismaKbMysqlAdapterFactory', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('executes a query through an externally supplied pool', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ fields: [{ name: 'id', dataTypeID: 23 }], rows: [[1]] })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()

    await expect(adapter.queryRaw(query)).resolves.toEqual({
      columnNames: ['id'],
      columnTypes: [ColumnTypeEnum.Int32],
      rows: [[1]],
    })
    expect(connection.query).toHaveBeenCalledWith({
      text: 'SELECT id FROM `UserTest` WHERE id = $1',
      values: [1],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })
    const config = connection.query.mock.calls[0][0]
    for (const oid of [1082, 1114, 7944, 7952, 7954]) {
      expect(config.types.getTypeParser(oid, 'text')('2026-03-08 02:30:00')).toBe('2026-03-08 02:30:00')
    }
    for (const oid of [114, 3802, 4802, 7024]) {
      expect(config.types.getTypeParser(oid, 'text')('"123"')).toBe('"123"')
    }
    expect(config.types.getTypeParser(23, 'text')('7')).toBe(7)
    expect(adapter.provider).toBe('kingbase-mysql')
    expect(adapter.getConnectionInfo()).toMatchObject({ maxBindValues: 32767, supportsRelationJoins: true })

    await adapter.dispose()
    expect(pool.off).toHaveBeenCalled()
  })

  test('rejects SQL array bindings before database access and array result metadata without rows', async () => {
    const { pool, connection } = createPool()
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
    await expect(
      adapter.executeRaw({ sql: 'SELECT ?', args: [[1, 2]], argTypes: [{ scalarType: 'int', arity: 'list' }] }),
    ).rejects.toThrow('Arrays are not supported')
    expect(pool.connect).not.toHaveBeenCalled()
    expect(pool.query).not.toHaveBeenCalled()
    expect(connection.query).not.toHaveBeenCalled()
    connection.query.mockResolvedValueOnce({ fields: [{ name: 'items', dataTypeID: 1007 }], rows: [], rowCount: 0 })
    await expect(
      adapter.queryRaw({ sql: 'SELECT ARRAY[1] WHERE false', args: [], argTypes: [] }),
    ).rejects.toMatchObject({ cause: { kind: 'UnsupportedNativeDataType', type: 'int4_array' } })
    await adapter.dispose()
  })

  test('configures every external pool connection with the selected schema', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ rows: [['"$user", public']] })
    connection.query.mockResolvedValueOnce({ fields: [], rows: [], rowCount: 0 }).mockResolvedValueOnce({
      fields: [{ name: 'id', dataTypeID: 23 }],
      rows: [[1]],
      rowCount: 1,
    })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()

    await expect(adapter.queryRaw(query)).resolves.toMatchObject({ rows: [[1]] })

    expect(pool.query).not.toHaveBeenCalled()
    expect(connection.query).toHaveBeenNthCalledWith(2, 'SET search_path TO "app_schema"')
    expect(connection.query).toHaveBeenNthCalledWith(3, {
      text: 'SELECT id FROM `UserTest` WHERE id = $1',
      values: [1],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })
    expect(connection.query).toHaveBeenLastCalledWith({
      text: "SELECT set_config('search_path', $1, false)",
      values: ['"$user", public'],
      rowMode: 'array',
    })
    expect(connection.release).toHaveBeenCalledOnce()
    expect(adapter.underlyingDriver()).toBe(pool)
  })

  test('reads LAST_INSERT_ID on the same connection as a pooled insert', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ rows: [['"$user", public']] })
    connection.query
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 1 })
      .mockResolvedValueOnce({
        fields: [{ name: 'LAST_INSERT_ID()', dataTypeID: 20 }],
        rows: [[42]],
        rowCount: 1,
      })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()

    await expect(
      adapter.queryRaw({
        sql: 'INSERT INTO `UserTest` (`id`) VALUES (?)',
        args: [1],
        argTypes: [{ scalarType: 'int', arity: 'scalar' }],
      }),
    ).resolves.toMatchObject({ lastInsertId: '42' })

    expect(pool.query).not.toHaveBeenCalled()
    expect(connection.query).toHaveBeenNthCalledWith(2, 'SET search_path TO "app_schema"')
    expect(connection.query).toHaveBeenNthCalledWith(3, {
      text: 'INSERT INTO `UserTest` (`id`) VALUES ($1)',
      values: [1],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })
    expect(connection.query).toHaveBeenNthCalledWith(4, {
      text: 'SELECT LAST_INSERT_ID()',
      values: [],
      rowMode: 'array',
    })
    expect(connection.release).toHaveBeenCalledOnce()
  })

  test('discards the pooled connection when LAST_INSERT_ID fails', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ rows: [['"$user", public']] })
    const error = Object.assign(new Error('connection reset'), {
      code: 'ECONNRESET',
      errno: -104,
      syscall: 'read',
    })
    connection.query
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 1 })
      .mockRejectedValueOnce(error)
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()

    await expect(
      adapter.queryRaw({
        sql: 'INSERT INTO `UserTest` (`id`) VALUES (?)',
        args: [1],
        argTypes: [{ scalarType: 'int', arity: 'scalar' }],
      }),
    ).rejects.toThrow('ConnectionClosed')

    expect(pool.query).not.toHaveBeenCalled()
    expect(connection.release).toHaveBeenCalledWith(expect.any(Error))
  })

  test.each([100, -1, '9007199254740993'])(
    'reports the marked explicit ID %s instead of a stale generated ID',
    async (id) => {
      const { pool, connection } = createPool()
      const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
      const result = await adapter.queryRaw({
        sql: 'INSERT INTO `UserTest` (`other`, `id`) VALUES (?, ?)',
        args: [999, id],
        argTypes: [
          { scalarType: 'int', arity: 'scalar' },
          { scalarType: 'bigint', arity: 'scalar', dbType: 'PRISMA_MYSQL_AUTOINCREMENT_ID' },
        ],
      })
      expect(result.lastInsertId).toBe(String(id))
      expect(connection.query).toHaveBeenCalledTimes(1)
      expect(connection.query).toHaveBeenCalledWith(expect.objectContaining({ values: [999, id] }))
      expect(pool.query).not.toHaveBeenCalled()
      expect(connection.release).toHaveBeenCalledOnce()
    },
  )

  test.each([
    ['ANSI_QUOTES', '42'],
    ['ANSI_QUOTES,NO_AUTO_VALUE_ON_ZERO', '0'],
  ])('resolves a marked zero ID with session sql_mode=%s', async (mode, expected) => {
    const { pool, connection } = createPool()
    connection.query
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ fields: [], rows: [[mode]], rowCount: 1 })
      .mockResolvedValueOnce({ fields: [], rows: [[42]], rowCount: 1 })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
    await expect(
      adapter.queryRaw({
        sql: 'INSERT INTO `UserTest` (`id`) VALUES (?)',
        args: [0],
        argTypes: [{ scalarType: 'int', arity: 'scalar', dbType: 'PRISMA_MYSQL_AUTOINCREMENT_ID' }],
      }),
    ).resolves.toMatchObject({ lastInsertId: expected })
    expect(connection.query).toHaveBeenNthCalledWith(2, {
      text: 'SHOW sql_mode',
      values: [],
      rowMode: 'array',
    })
    expect(connection.query).toHaveBeenCalledTimes(expected === '0' ? 2 : 3)
  })

  test('starts and releases a transaction connection', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ rows: [['"$user", public']] })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()
    const transaction = await adapter.startTransaction('READ COMMITTED')

    expect(connection.query).toHaveBeenNthCalledWith(2, 'SET search_path TO "app_schema"')
    expect(connection.query).toHaveBeenCalledWith({
      text: 'BEGIN',
      values: [],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })
    expect(connection.query).toHaveBeenCalledWith({
      text: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
      values: [],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })

    await transaction.rollback()
    expect(connection.query).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'ROLLBACK' }))
    expect(connection.release).toHaveBeenCalledOnce()
  })

  test('translates strict sslaccept to certificate-verifying driver settings', async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory(
      'kingbase-mysql://user:password@localhost:54321/app?sslaccept=strict',
    ).connect()
    const pool = adapter.underlyingDriver() as unknown as {
      options: { connectionString: string }
    }
    const url = new URL(pool.options.connectionString)

    expect(url.protocol).toBe('kingbase:')
    expect(url.searchParams.get('sslaccept')).toBeNull()
    expect(url.searchParams.get('sslmode')).toBe('verify-full')

    await adapter.dispose()
  })

  test('translates accept_invalid_certs sslaccept to the driver no-verify mode', async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory(
      'kingbase-mysql://user:password@localhost:54321/app?sslaccept=accept_invalid_certs',
    ).connect()
    const pool = adapter.underlyingDriver() as unknown as {
      options: { connectionString: string }
    }
    const url = new URL(pool.options.connectionString)

    expect(url.searchParams.get('sslaccept')).toBeNull()
    expect(url.searchParams.get('sslmode')).toBe('no-verify')

    await adapter.dispose()
  })

  test('reads LAST_INSERT_ID on the active transaction connection without reconnecting it', async () => {
    const { pool, connection } = createPool()
    connection.query.mockResolvedValueOnce({ rows: [['"$user", public']] })
    connection.query
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ fields: [], rows: [], rowCount: 1 })
      .mockResolvedValueOnce({
        fields: [{ name: 'LAST_INSERT_ID()', dataTypeID: 20 }],
        rows: [[42]],
        rowCount: 1,
      })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()
    const transaction = await adapter.startTransaction()

    await expect(
      transaction.queryRaw({
        sql: 'INSERT INTO `UserTest` (`id`) VALUES (?)',
        args: [1],
        argTypes: [{ scalarType: 'int', arity: 'scalar' }],
      }),
    ).resolves.toMatchObject({ lastInsertId: '42' })

    expect(pool.connect).toHaveBeenCalledOnce()
    expect(connection.connect).not.toHaveBeenCalled()
    expect(connection.query).toHaveBeenNthCalledWith(5, {
      text: 'INSERT INTO `UserTest` (`id`) VALUES ($1)',
      values: [1],
      rowMode: 'array',
      types: expect.objectContaining({ getTypeParser: expect.any(Function) }),
    })
    expect(connection.query).toHaveBeenNthCalledWith(6, {
      text: 'SELECT LAST_INSERT_ID()',
      values: [],
      rowMode: 'array',
    })

    await transaction.rollback()
  })

  test('uses schema-scoped index names without querying an aborted transaction', async () => {
    const { pool, connection } = createPool()
    const violation = {
      severity: 'ERROR',
      code: '23505',
      schema: 'app',
      constraint: '_prisma_idx_same',
      message: 'duplicate',
    }
    connection.query.mockImplementation((query: string | { text: string }) => {
      const sql = typeof query === 'string' ? query : query.text
      if (sql.includes('sys_catalog.sys_description')) {
        return Promise.resolve({
          rows: [
            ['other', '_prisma_idx_same', 'prisma:logical-index:wrong'],
            ['app', '_prisma_idx_same', 'prisma:logical-index:custom_unique'],
          ],
        })
      }
      if (sql.startsWith('INSERT')) return Promise.reject(violation)
      return Promise.resolve({ rows: [], rowCount: 0 })
    })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
    const transaction = await adapter.startTransaction()
    const calls = connection.query.mock.calls.length
    await expect(
      transaction.executeRaw({ sql: 'INSERT INTO items VALUES(1)', args: [], argTypes: [] }),
    ).rejects.toMatchObject({
      cause: { kind: 'UniqueConstraintViolation', constraint: { index: 'custom_unique' } },
    })
    expect(connection.query).toHaveBeenCalledTimes(calls + 1)
    expect(pool.query).not.toHaveBeenCalled()
    await transaction.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })
    await transaction.rollback()
  })

  test('starts transactions even when index metadata is not readable', async () => {
    const { pool, connection } = createPool()
    connection.query.mockImplementation((query: string | { text: string }) => {
      const sql = typeof query === 'string' ? query : query.text
      if (sql.includes('sys_catalog.sys_description')) return Promise.reject(new Error('metadata unavailable'))
      return Promise.resolve({ rows: [], rowCount: 0 })
    })
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
    const transaction = await adapter.startTransaction()
    await transaction.executeRaw({ sql: 'SELECT 1', args: [], argTypes: [] })
    await transaction.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })
    await transaction.rollback()
    expect(connection.release).toHaveBeenCalledOnce()
  })

  test('retains the original unique violation when an autocommit metadata lookup fails', async () => {
    const { pool, connection } = createPool()
    connection.query
      .mockRejectedValueOnce({
        severity: 'ERROR',
        code: '23505',
        schema: 'app',
        constraint: '_prisma_idx_unknown',
        message: 'duplicate',
      })
      .mockRejectedValueOnce(new Error('metadata unavailable'))
    const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
    await expect(adapter.executeRaw({ sql: 'UPDATE items SET value=1', args: [], argTypes: [] })).rejects.toMatchObject(
      {
        cause: {
          kind: 'UniqueConstraintViolation',
          constraint: { index: '_prisma_idx_unknown' },
          originalCode: '23505',
        },
      },
    )
  })

  test('does not rewrite question marks inside SQL literals, identifiers, or comments', () => {
    expect(rewriteQuestionMarkPlaceholders("SELECT '?', `?`, /* ? */ id FROM t WHERE a = ? -- ?\nAND b = ?")).toBe(
      "SELECT '?', `?`, /* ? */ id FROM t WHERE a = $1 -- ?\nAND b = $2",
    )
  })

  test('binds only BIT parameters while preserving literals, comments, and parameter numbering', () => {
    const argTypes: SqlQuery['argTypes'] = [
      { scalarType: 'boolean', arity: 'scalar', dbType: 'BIT(1)' },
      { scalarType: 'bytes', arity: 'scalar', dbType: 'Bit(64)' },
      { scalarType: 'bytes', arity: 'scalar', dbType: 'VARBINARY(8)' },
      { scalarType: 'bytes', arity: 'scalar', dbType: 'Bit' },
    ]
    expect(rewriteQuestionMarkPlaceholders("SELECT '?', `?`, $$?$$, ??, ? /* ? */, ?, ?, ? -- ?", argTypes)).toBe(
      "SELECT '?', `?`, $$?$$, ?, CAST($1 AS BIT(1)) /* ? */, CAST($2 AS BIT(64)), $3, CAST($4 AS sys.bit) -- ?",
    )
    expect(
      rewriteQuestionMarkPlaceholders('SELECT ?, ?, ?', [
        { scalarType: 'boolean', arity: 'scalar' },
        { scalarType: 'bytes', arity: 'scalar' },
        { scalarType: 'bytes', arity: 'scalar', dbType: 'BIT(8)); SELECT 1; --' },
      ]),
    ).toBe('SELECT $1, $2, $3')
  })

  test('rewrites question marks while preserving hash comments, dollar quotes, and ?? escapes', () => {
    expect(rewriteQuestionMarkPlaceholders('SELECT ? # ?\nAND ?')).toBe('SELECT $1 # ?\nAND $2')
    expect(rewriteQuestionMarkPlaceholders('SELECT $$?$$, $tag$?$tag$, ?')).toBe('SELECT $$?$$, $tag$?$tag$, $1')
    expect(rewriteQuestionMarkPlaceholders('SELECT ??, ?')).toBe('SELECT ?, $1')
  })

  test('rejects script execution without borrowing a connection or executing SQL', async () => {
    const { pool, connection } = createPool()
    const adapter = await new PrismaKbMysqlAdapterFactory(pool, { schema: 'app_schema' }).connect()

    expect(() => adapter.executeScript('BEGIN; INSERT INTO records VALUES (1); ROLLBACK;')).toThrow(
      'Not implemented yet',
    )
    expect(pool.connect).not.toHaveBeenCalled()
    expect(pool.query).not.toHaveBeenCalled()
    expect(connection.query).not.toHaveBeenCalled()

    await adapter.dispose()
  })
})

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI)(
  'real MYSQL unique errors restore custom names before and inside a single-connection transaction',
  async () => {
    const namespace = `kb_unique_${randomUUID().replaceAll('-', '')}`
    const adapter = await new PrismaKbMysqlAdapterFactory(
      { connectionString: process.env.TEST_KINGBASE_MYSQL_URI!, max: 1 },
      { schema: namespace },
    ).connect()
    const driver = adapter.underlyingDriver()
    let created = false
    try {
      await driver.query(`CREATE SCHEMA "${namespace}"`)
      created = true
      await driver.query(`CREATE TABLE "${namespace}".items(id INT PRIMARY KEY, value INT)`)
      await driver.query(`CREATE UNIQUE INDEX "_prisma_idx_error_probe" ON "${namespace}".items(value)`)
      await driver.query(
        `COMMENT ON INDEX "${namespace}"."_prisma_idx_error_probe" IS 'prisma:logical-index:custom''unique'`,
      )
      await driver.query(`INSERT INTO "${namespace}".items VALUES(1,1)`)
      const duplicate: SqlQuery = { sql: 'INSERT INTO items VALUES(3,1)', args: [], argTypes: [] }
      const expected = { cause: { kind: 'UniqueConstraintViolation', constraint: { index: "custom'unique" } } }
      await expect(adapter.queryRaw(duplicate)).rejects.toMatchObject(expected)
      const transaction = await adapter.startTransaction()
      try {
        await transaction.executeRaw({ sql: 'INSERT INTO items VALUES(2,2)', args: [], argTypes: [] })
        await expect(transaction.queryRaw(duplicate)).rejects.toMatchObject(expected)
      } finally {
        await transaction.executeRaw({ sql: 'ROLLBACK', args: [], argTypes: [] })
        await transaction.rollback()
      }
      expect((await adapter.queryRaw({ sql: 'SELECT COUNT(*)::INT FROM items', args: [], argTypes: [] })).rows).toEqual(
        [[1]],
      )
    } finally {
      if (created) await driver.query(`DROP SCHEMA "${namespace}" CASCADE`)
      await adapter.dispose()
    }
  },
)

test('reads sql_mode on the same client for ambiguous backslashes', async () => {
  const { pool, connection } = createPool()
  connection.query.mockResolvedValueOnce({ rows: [['ANSI_QUOTES, NO_BACKSLASH_ESCAPES']] })
  const adapter = await new PrismaKbMysqlAdapterFactory(pool).connect()
  await adapter.queryRaw({ ...query, sql: "SELECT 'C:\\', ?" })
  expect(connection.query).toHaveBeenLastCalledWith(expect.objectContaining({ text: "SELECT 'C:\\', $1" }))
  expect(pool.connect).toHaveBeenCalledOnce()
  expect(connection.release).toHaveBeenCalledOnce()
  expect(rewriteQuestionMarkPlaceholders("SELECT 'a\\'?b', ?")).toBe("SELECT 'a\\'?b', $1")
  await adapter.dispose()
})
