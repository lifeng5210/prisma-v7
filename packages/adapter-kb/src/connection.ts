// kingbasedb is a pg-compatible driver, but does not currently publish a
// stable TypeScript module declaration. Keep the runtime dependency isolated
// behind the small structural interfaces used by this adapter.
// @ts-ignore: kingbasedb exposes the pg-compatible runtime API.
import * as kingbaseModule from 'kingbasedb'

export type PoolConfig = Record<string, unknown>

export type PoolVerifier = (client: KingbaseQueryableClient, callback: (error?: Error) => void) => void

type QueryConfig = {
  text: string
  values: unknown[]
  rowMode: 'array'
  types?: { getTypeParser(oid: number, format?: string): (value: string) => unknown }
}

type Field = {
  name: string
  dataTypeID: number
  dataTypeModifier?: number
}

export type QueryResult = {
  fields?: Field[]
  rows: Array<unknown[] | Record<string, unknown>>
  rowCount?: number | null
  /** MySQL-compatible drivers commonly expose this for INSERT statements. */
  insertId?: string | number | bigint
  /** Accept the alternate spelling used by some driver versions. */
  lastInsertId?: string | number | bigint
}

export type KingbaseQueryableClient = {
  query(query: QueryConfig | string): Promise<QueryResult>
}

export type KingbaseClient = KingbaseQueryableClient & {
  release(error?: Error): void | Promise<void>
  on?(event: string, listener: (error: unknown) => void): void
  off?(event: string, listener: (error: unknown) => void): void
}

export type KingbasePool = KingbaseQueryableClient & {
  connect(): Promise<KingbaseClient>
  end(): Promise<void>
  on?(event: string, listener: (error: unknown) => void): void
  off?(event: string, listener: (error: unknown) => void): void
}

type KingbaseRuntimeModule = {
  Pool: new (config: PoolConfig) => KingbasePool
  types: {
    getTypeParser(oid: number, format?: string): (value: string) => unknown
  }
  default?: KingbaseRuntimeModule
}

const runtimeModule = kingbaseModule as unknown as KingbaseRuntimeModule
export const runtime = runtimeModule.default ?? runtimeModule

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

// Classify the original driver diagnostic before it becomes a DriverAdapterError.
// An unknown I/O failure is unsafe to reuse, as is a failed transaction setup.
function isStatementError(error: unknown): boolean {
  const { code, severity } = (error ?? {}) as { code?: string; severity?: string }
  return (
    typeof code === 'string' &&
    /^[0-9A-Z]{5}$/.test(code) &&
    (severity === 'ERROR' || /^\d/.test(code)) &&
    severity !== 'FATAL' &&
    severity !== 'PANIC' &&
    !/^(08|57P0[1-5])/.test(code)
  )
}

// kingbasedb's pool.query() discards the client on every rejected statement.
// Use the same checkout policy for queries, INSERT + LAST_INSERT_ID, and transactions.
export function managedPool(
  pool: KingbasePool,
  schema?: string,
  onConnectionError?: (error: unknown) => void,
): KingbasePool {
  async function connect(): Promise<KingbaseClient> {
    const client = await pool.connect()
    let failure: Error | undefined
    let previousPath: string | undefined
    function onError(error: unknown) {
      failure = asError(error)
      onConnectionError?.(error)
    }
    client.on?.('error', onError)

    try {
      if (schema !== undefined) {
        const result = await client.query({ text: 'SHOW search_path', values: [], rowMode: 'array' })
        const path = result.rows[0]?.[0]
        if (typeof path !== 'string') throw new Error('Could not read the connection search_path')
        previousPath = path
        await client.query(`SET search_path TO "${schema.replaceAll('"', '""')}"`)
      }
    } catch (error) {
      client.off?.('error', onError)
      await client.release(asError(error))
      throw error
    }

    return {
      async query(query) {
        try {
          return await client.query(query)
        } catch (error) {
          if (!isStatementError(error)) failure = asError(error)
          throw error
        }
      },
      async release(error) {
        failure ??= error
        try {
          if (!failure && previousPath !== undefined) {
            // Preserve custom paths, including quoted identifiers and "$user".
            await client.query({
              text: "SELECT set_config('search_path', $1, false)",
              values: [previousPath],
              rowMode: 'array',
            })
          }
        } catch (error) {
          // Do not turn a committed write into a retryable failure. Discard the session.
          onError(error)
        } finally {
          client.off?.('error', onError)
          if (failure) await client.release(failure)
          else await client.release()
        }
      },
    }
  }

  return {
    connect,
    async query(query) {
      const connection = await connect()
      try {
        return await connection.query(query)
      } finally {
        await connection.release()
      }
    },
    end: () => pool.end(),
    on: (event, listener) => pool.on?.(event, listener),
    off: (event, listener) => pool.off?.(event, listener),
  }
}
