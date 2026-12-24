import { runtime } from './connection'

export function formatIsoYear(year: number): string {
  if (year >= 0 && year <= 9999) return String(year).padStart(4, '0')
  return `${year < 0 ? '-' : '+'}${String(Math.abs(year)).padStart(6, '0')}`
}

function rejectInfiniteDateTime(value: unknown): void {
  // JavaScript Date has no representation for database +/-infinity. Never
  // turn it into a valid-looking date or an invalid "Infinity+00:00" string.
  if (/^[+-]?infinity$/i.test(String(value))) {
    throw new RangeError('Infinite date/time values are not supported by Prisma Client.')
  }
}

export function normalizeDateResult(value: unknown): string {
  rejectInfiniteDateTime(value)
  if (value instanceof Date) return value.toISOString().split('T')[0]
  const match = /^([+-]?\d+)-(\d{2}-\d{2})( BC)?$/.exec(String(value))
  if (!match) throw new RangeError(`Invalid database date: ${String(value)}`)
  // SQL dates have no year zero: 1 BC is ISO year 0000, 44 BC is -000043.
  const year = match[3] ? 1 - Number(match[1]) : Number(match[1])
  return `${formatIsoYear(year)}-${match[2]}`
}

export function normalizeTimestampText(value: unknown): string {
  rejectInfiniteDateTime(value)
  const match = /^([+-]?\d+)-(\d{2}-\d{2})[ T](.*?)( BC)?$/.exec(String(value))
  if (!match) throw new RangeError(`Invalid database timestamp: ${String(value)}`)
  const year = match[4] ? 1 - Number(match[1]) : Number(match[1])
  // Keep the original fractional seconds and offset without passing through
  // JS Date, which truncates database microseconds to milliseconds.
  const time = match[3]
  const offset = /(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/.test(time) ? '' : '+00:00'
  return `${formatIsoYear(year)}-${match[2]}T${time}${offset}`
}

export function normalizeBytesResult(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  }
  if (typeof value !== 'string') return value
  if (/^0x/i.test(value)) return Buffer.from(value.slice(2), 'hex')

  // Extension types can use BYTEA's hex or escape format without receiving
  // the driver's BYTEA parser. Reuse it without changing global parsers.
  return runtime.types.getTypeParser(17, 'text')(value)
}

export function normalizeTimeTz(value: string): string {
  return value.replace(/[+-]\d{2}(?::\d{2})?$/, '')
}

export function normalizeMoney(value: string): string {
  // Preserve precision. Refuse ambiguous locale formats instead of silently
  // turning a decimal separator into a thousands separator.
  const amount = value.replace(/[\s\p{Sc}]/gu, '').replace(/^\((.+)\)$/, '-$1')
  if (/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(amount)) return amount.replaceAll(',', '')
  if (/^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(amount)) return amount.replaceAll('.', '').replace(',', '.')
  return value
}
