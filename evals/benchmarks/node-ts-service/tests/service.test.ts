import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { FixedWindowQuota, paginateItems, sanitizeConfigPath } from '../src/rateLimiter.ts'

describe('node-ts-service baseline suite', () => {
  it('enforces fixed window limits and resets cleanly on window boundary', () => {
    const quota = new FixedWindowQuota(2, 1000)
    assert.deepEqual(quota.consume('client-1', 100), { allowed: true, remaining: 1, resetAtMs: 1100 })
    assert.deepEqual(quota.consume('client-1', 500), { allowed: true, remaining: 0, resetAtMs: 1100 })
    assert.deepEqual(quota.consume('client-1', 1099), { allowed: false, remaining: 0, resetAtMs: 1100 })
    assert.deepEqual(quota.consume('client-1', 1100), { allowed: true, remaining: 1, resetAtMs: 2100 })
  })

  it('paginates deterministically and rejects malformed cursors', () => {
    const page1 = paginateItems(['a', 'b', 'c', 'd', 'e'], undefined, 2)
    assert.deepEqual(page1, { items: ['a', 'b'], nextCursor: '2', total: 5 })
    const page2 = paginateItems(['a', 'b', 'c', 'd', 'e'], page1.nextCursor ?? undefined, 2)
    assert.deepEqual(page2, { items: ['c', 'd'], nextCursor: '4', total: 5 })
    assert.throws(() => paginateItems(['a'], '-1', 1), /cursor/)
    assert.throws(() => paginateItems(['a'], undefined, 0), /limit/)
  })

  it('resolves safe relative paths and rejects traversal escapes', () => {
    const safe = sanitizeConfigPath('/srv/app/config', 'profiles/prod.json')
    assert.equal(safe.endsWith('prod.json'), true)
    assert.throws(() => sanitizeConfigPath('/srv/app/config', '../secrets.env'), /escapes/)
  })
})
