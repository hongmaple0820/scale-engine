import { isAbsolute, normalize, relative, resolve } from 'node:path'

export interface QuotaCheckResult {
  allowed: boolean
  remaining: number
  resetAtMs: number
}

export class FixedWindowQuota {
  private readonly limit: number
  private readonly windowMs: number
  private readonly buckets = new Map<string, { count: number; resetAtMs: number }>()

  constructor(limit: number, windowMs: number) {
    if (!Number.isInteger(limit) || limit <= 0) throw new Error('limit must be a positive integer')
    if (!Number.isInteger(windowMs) || windowMs <= 0) throw new Error('windowMs must be a positive integer')
    this.limit = limit
    this.windowMs = windowMs
  }

  consume(key: string, nowMs: number): QuotaCheckResult {
    const bucket = this.buckets.get(key)
    if (!bucket || nowMs >= bucket.resetAtMs) {
      const resetAtMs = nowMs + this.windowMs
      this.buckets.set(key, { count: 1, resetAtMs })
      return { allowed: true, remaining: this.limit - 1, resetAtMs }
    }
    if (bucket.count >= this.limit) {
      return { allowed: false, remaining: 0, resetAtMs: bucket.resetAtMs }
    }
    bucket.count += 1
    return { allowed: true, remaining: this.limit - bucket.count, resetAtMs: bucket.resetAtMs }
  }
}

export interface PageResult<T> {
  items: T[]
  nextCursor: string | null
  total: number
}

export function paginateItems<T>(items: readonly T[], cursor: string | undefined, limit: number): PageResult<T> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer between 1 and 100')
  }
  let offset = 0
  if (cursor !== undefined && cursor !== '') {
    if (!/^\d+$/.test(cursor)) throw new Error('cursor must be a non-negative integer string')
    offset = Number.parseInt(cursor, 10)
  }
  const slice = items.slice(offset, offset + limit)
  const nextOffset = offset + slice.length
  return {
    items: slice,
    nextCursor: nextOffset < items.length ? String(nextOffset) : null,
    total: items.length,
  }
}

export function sanitizeConfigPath(baseDir: string, requestedPath: string): string {
  const trimmed = requestedPath.trim()
  if (!trimmed || trimmed.includes('\0')) throw new Error('Invalid config path')
  const resolvedBase = resolve(baseDir)
  const resolvedTarget = resolve(resolvedBase, normalize(trimmed))
  const rel = relative(resolvedBase, resolvedTarget)
  if (!rel || rel === '..' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('Config path escapes base directory')
  }
  return resolvedTarget
}
