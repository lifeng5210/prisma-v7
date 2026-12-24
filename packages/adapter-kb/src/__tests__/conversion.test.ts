import { ColumnTypeEnum } from '@prisma-kb/driver-adapter-utils'
import { expect, test } from 'vitest'

import { PrismaKbMysqlAdapterFactory } from '../kingbase-mysql'
import { mapRow } from '../kingbase-mysql-conversion'
import { PrismaKbOracleAdapterFactory } from '../kingbase-oracle'
import { mapOracleRow } from '../kingbase-oracle-conversion'

for (const [mode, map, uri, Factory] of [
  ['mysql', mapRow, process.env.TEST_KINGBASE_MYSQL_URI, PrismaKbMysqlAdapterFactory],
  ['oracle', mapOracleRow, process.env.TEST_KINGBASE_ORACLE_URI, PrismaKbOracleAdapterFactory],
] as const) {
  test.each([
    ['2026-01-02', '2026-01-02'],
    ['0044-03-15 BC', '-000043-03-15'],
    ['0001-01-01 BC', '0000-01-01'],
    ['10000-01-01', '+010000-01-01'],
  ])(mode + ' preserves the full DATE year in %s', (input, expected) => {
    expect(map([input], [{ dataTypeID: 1082 }])).toEqual([expected])
  })

  test.each([
    ['0044-03-15 10:11:12.123456 BC', '-000043-03-15T10:11:12.123456+00:00', 1114],
    ['10000-01-01 10:11:12.123456', '+010000-01-01T10:11:12.123456+00:00', 1114],
    ['2026-01-02 10:11:12.123456+08', '2026-01-02T10:11:12.123456+08', 1184],
  ])(mode + ' preserves timestamp precision and era in %s', (input, expected, dataTypeID) => {
    expect(map([input], [{ dataTypeID }])).toEqual([expected])
  })

  test.each([1082, 1114, 1184])(mode + ' rejects infinite date/time values for OID %s', (dataTypeID) => {
    for (const input of ['infinity', '-infinity', Infinity, -Infinity]) {
      expect(() => map([input], [{ dataTypeID }])).toThrow(/infinite date\/time/i)
    }
  })

  test.skipIf(!uri)('real ' + mode + ' preserves extended years and timestamp microseconds', async () => {
    const adapter = await new Factory({ connectionString: uri!, max: 1 }).connect()
    try {
      await adapter.executeRaw({ sql: "SET TIME ZONE 'UTC'", args: [], argTypes: [] })
      const result = await adapter.queryRaw({
        sql: `SELECT '0044-03-15 BC'::pg_catalog.date,
                     '10000-01-01'::pg_catalog.date,
                     '0044-03-15 10:11:12.123456 BC'::pg_catalog.timestamp,
                     '2026-01-02 10:11:12.123456'::pg_catalog.timestamp`,
        args: [],
        argTypes: [],
      })
      expect(result.rows).toEqual([
        ['-000043-03-15', '+010000-01-01', '-000043-03-15T10:11:12.123456+00:00', '2026-01-02T10:11:12.123456+00:00'],
      ])
      if (mode === 'oracle') {
        await adapter.executeRaw({ sql: "SET TIME ZONE 'Asia/Shanghai'", args: [], argTypes: [] })
        const zoned = await adapter.queryRaw({
          // Historical Shanghai offsets include seconds (+08:05:43).
          // Preserve the driver's handling instead of guessing an offset.
          sql: "SELECT '1800-01-02 10:11:12.123456+00'::pg_catalog.timestamptz",
          args: [],
          argTypes: [],
        })
        expect(zoned.rows).toEqual([['1800-01-02T10:11:12.123Z']])
      }
    } finally {
      await adapter.dispose()
    }
  })

  test(mode + ' decodes empty, hex and escaped bytes without converting SQL NULL', () => {
    const input = ['', null, '0x', '\\x', '0x0001', '\\x0001', '\\000\\001abc', '\\\\']
    expect(
      map(
        input,
        input.map(() => ({ dataTypeID: 3384 })),
      ),
    ).toEqual([
      Buffer.alloc(0),
      null,
      Buffer.alloc(0),
      Buffer.alloc(0),
      Buffer.from([0, 1]),
      Buffer.from([0, 1]),
      Buffer.from([0, 1, 97, 98, 99]),
      Buffer.from([92]),
    ])
  })

  test(mode + ' normalizes TIMETZ and MONEY values', () => {
    expect(
      map(
        ['10:11:12.123-04:30', '￥1,234.50', '-$1,234.50', '(€1.234,50)'],
        [1266, 790, 790, 790].map((dataTypeID) => ({ dataTypeID })),
      ),
    ).toEqual(['10:11:12.123', '1234.50', '-1234.50', '-1234.50'])
  })

  test.skipIf(!uri)('real ' + mode + ' reads empty bytes and bytea escape format', async () => {
    const adapter = await new Factory({ connectionString: uri!, max: 1 }).connect()
    try {
      await adapter.executeRaw({ sql: "SET bytea_output = 'escape'", args: [], argTypes: [] })
      const result = await adapter.queryRaw({
        // R2 treats a zero-length bound parameter as NULL. Produce an actual
        // empty bytea on the server and check that it remains distinct from NULL.
        sql:
          mode === 'mysql'
            ? 'SELECT substr(?::pg_catalog.bytea, 3, 0), ?::pg_catalog.bytea, NULL::pg_catalog.bytea'
            : 'SELECT substr($1::pg_catalog.bytea, 3, 0), $2::pg_catalog.bytea, NULL::pg_catalog.bytea',
        args: [Buffer.from([1, 2]), Buffer.from([0, 1, 92, 97, 98, 99])],
        argTypes: [
          { scalarType: 'bytes', arity: 'scalar' },
          { scalarType: 'bytes', arity: 'scalar' },
        ],
      })
      expect(result.rows).toEqual([[Buffer.alloc(0), Buffer.from([0, 1, 92, 97, 98, 99]), null]])
    } finally {
      await adapter.dispose()
    }
  })

  test.skipIf(!uri)('real ' + mode + ' preserves wire DATE and TIMESTAMP and decodes TIMETZ and MONEY', async () => {
    const adapter = await new Factory({ connectionString: uri!, max: 1 }).connect()
    try {
      await adapter.executeRaw({
        sql: 'CREATE TEMPORARY TABLE kb_time_probe (d pg_catalog.date, ts pg_catalog.timestamp)',
        args: [],
        argTypes: [],
      })
      await adapter.executeRaw({
        sql: "INSERT INTO kb_time_probe VALUES ('2026-01-02', '2026-01-02 10:11:12')",
        args: [],
        argTypes: [],
      })
      const result = await adapter.queryRaw({
        sql: "SELECT d, ts, '12:30:00+08'::timetz, 1234::money FROM kb_time_probe",
        args: [],
        argTypes: [],
      })
      expect(result.columnTypes).toEqual([
        ColumnTypeEnum.Date,
        ColumnTypeEnum.DateTime,
        ColumnTypeEnum.Time,
        ColumnTypeEnum.Numeric,
      ])
      expect(result.rows[0].slice(0, 3)).toEqual(['2026-01-02', '2026-01-02T10:11:12+00:00', '12:30:00'])
      expect(Number(result.rows[0][3])).toBe(1234)
    } finally {
      await adapter.dispose()
    }
  })
}

test.skipIf(!process.env.TEST_KINGBASE_MYSQL_URI)(
  'real MySQL reads small unsigned and extended integer columns as numbers',
  async () => {
    const adapter = await new PrismaKbMysqlAdapterFactory({
      connectionString: process.env.TEST_KINGBASE_MYSQL_URI!,
      max: 1,
    }).connect()
    const sql = (sql: string) => ({ sql, args: [], argTypes: [] })
    try {
      await adapter.executeRaw(
        sql(
          'CREATE TEMPORARY TABLE kb_integer_types (a TINYINT UNSIGNED,b SMALLINT UNSIGNED,c MEDIUMINT UNSIGNED,d TINYINT,e MEDIUMINT,f YEAR)',
        ),
      )
      await adapter.executeRaw(sql('INSERT INTO kb_integer_types VALUES (255,65535,16777215,-12,-12345,2026)'))
      const result = await adapter.queryRaw(sql('SELECT a,b,c,d,e,f FROM kb_integer_types'))
      expect(result.columnTypes).toEqual(Array(6).fill(ColumnTypeEnum.Int32))
      expect(result.rows).toEqual([[255, 65535, 16777215, -12, -12345, 2026]])
    } finally {
      await adapter.dispose()
    }
  },
)

test.skipIf(!process.env.TEST_KINGBASE_ORACLE_URI)(
  'real Oracle reads VARBINARY and NAME[] and binds JSON arrays',
  async () => {
    const adapter = await new PrismaKbOracleAdapterFactory(process.env.TEST_KINGBASE_ORACLE_URI!).connect()
    try {
      const result = await adapter.queryRaw({
        sql: "SELECT '0x0102'::varbinary(8), ARRAY['a','b']::name[], $1::json",
        args: [[1, 2, 3]],
        argTypes: [{ arity: 'scalar', scalarType: 'json' }],
      })
      expect(result.columnTypes).toEqual([ColumnTypeEnum.Bytes, ColumnTypeEnum.TextArray, ColumnTypeEnum.Json])
      expect(result.rows).toEqual([[Buffer.from([1, 2]), ['a', 'b'], '[1,2,3]']])
    } finally {
      await adapter.dispose()
    }
  },
)
