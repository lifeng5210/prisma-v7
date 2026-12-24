import { EventEmitter } from 'node:events'

import type { SqlQuery } from '@prisma-kb/driver-adapter-utils'
import { describe, expect, test, vi } from 'vitest'

import { managedPool, runtime } from '../connection'
import { PrismaKbMysqlAdapterFactory } from '../kingbase-mysql'
import { PrismaKbOracleAdapterFactory } from '../kingbase-oracle'

const query = 'SELECT 1'
const path = '"app,first", "$user", public'

function mockPool() {
  const connection = Object.assign(new EventEmitter(), {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  })
  const pool = { connect: vi.fn().mockResolvedValue(connection), query: vi.fn(), end: vi.fn() }
  return { pool, connection }
}

describe('Kingbase pooled connections', () => {
  test.each(['23505', '23503', '42601', '40001'])('preserves a healthy session after SQLSTATE %s', async (code) => {
    const { pool, connection } = mockPool()
    const error = Object.assign(new Error('statement failed'), { code, severity: 'ERROR' })
    connection.query.mockRejectedValueOnce(error)
    await expect(managedPool(pool).query(query)).rejects.toBe(error)
    expect(connection.release).toHaveBeenCalledExactlyOnceWith()
    expect(connection.listenerCount('error')).toBe(0)
  })

  test.each(['08006', '57P01', 'ETIMEDOUT', 'ECONNRESET'])('discards a failed connection on %s', async (code) => {
    const { pool, connection } = mockPool()
    const error = Object.assign(new Error('lost connection'), { code })
    connection.query.mockRejectedValueOnce(error)
    await expect(managedPool(pool).query(query)).rejects.toBe(error)
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(error)
  })

  test('handles asynchronous connection errors during checkout and removes the listener on release', async () => {
    const { pool, connection } = mockPool()
    const onError = vi.fn()
    const borrowed = await managedPool(pool, undefined, onError).connect()
    const failure = new Error('connection closed')
    connection.emit('error', failure)
    await borrowed.release()
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(failure)
    expect(connection.listenerCount('error')).toBe(0)
  })

  test('discards a session if restoring the original path fails without hiding the SQL error', async () => {
    const { pool, connection } = mockPool()
    const failure = new Error('restore failed')
    const duplicate = Object.assign(new Error('duplicate'), { code: '23505' })
    const onError = vi.fn()
    connection.query
      .mockResolvedValueOnce({ rows: [[path]] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(duplicate)
      .mockRejectedValueOnce(failure)
    await expect(managedPool(pool, 'other', onError).query(query)).rejects.toBe(duplicate)
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(failure)
    expect(connection.listenerCount('error')).toBe(0)
  })

  test('removes the listener and drops the connection when setup fails', async () => {
    const { pool, connection } = mockPool()
    const failure = new Error('cannot set schema')
    connection.query.mockResolvedValueOnce({ rows: [[path]] }).mockRejectedValueOnce(failure)
    await expect(managedPool(pool, 'other').connect()).rejects.toBe(failure)
    expect(connection.release).toHaveBeenCalledExactlyOnceWith(failure)
    expect(connection.listenerCount('error')).toBe(0)
  })
})

const sql = (sql: string): SqlQuery => ({ sql, args: [], argTypes: [] })
for (const [mode, uri, Factory] of [
  ['mysql', process.env.TEST_KINGBASE_MYSQL_URI, PrismaKbMysqlAdapterFactory],
  ['oracle', process.env.TEST_KINGBASE_ORACLE_URI, PrismaKbOracleAdapterFactory],
] as const) {
  test.skipIf(!uri)('real ' + mode + ' restores a shared pool after queries, conflicts and transactions', async () => {
    const pool = new runtime.Pool({ connectionString: uri!.replace(/^kingbase-(mysql|oracle):/, 'kingbase:'), max: 1 })
    const connect = vi.fn()
    const remove = vi.fn()
    pool.on?.('connect', connect)
    pool.on?.('remove', remove)
    const adapter = await new Factory(pool, { schema: 'public' }).connect()
    const readPath = async () => (await pool.query({ text: 'SHOW search_path', rowMode: 'array', values: [] })).rows
    try {
      await pool.query({ text: "SELECT set_config('search_path', $1, false)", values: [path], rowMode: 'array' })
      const before = await readPath()
      expect((await adapter.queryRaw(sql('SHOW search_path'))).rows).not.toEqual(before)
      expect(await readPath()).toEqual(before)
      await adapter.executeRaw(sql('CREATE TEMPORARY TABLE adapter_unique_probe (id INT PRIMARY KEY)'))
      await adapter.executeRaw(sql('INSERT INTO adapter_unique_probe VALUES (1)'))
      for (let i = 0; i < 20; i++) {
        await expect(adapter.queryRaw(sql('INSERT INTO adapter_unique_probe VALUES (1)'))).rejects.toMatchObject({
          cause: { originalCode: '23505' },
        })
      }
      expect(await readPath()).toEqual(before)
      for (const end of ['commit', 'rollback'] as const) {
        const tx = await adapter.startTransaction()
        await tx.executeRaw(sql(end.toUpperCase()))
        await tx[end]()
        expect(await readPath()).toEqual(before)
      }
      expect(connect).toHaveBeenCalledOnce()
      expect(remove).not.toHaveBeenCalled()
    } finally {
      await adapter.dispose()
      await pool.end()
    }
  })
}
