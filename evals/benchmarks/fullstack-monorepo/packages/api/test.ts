import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { handleApproveOrder } from './handler.ts'

describe('api handler', () => {
  const sampleOrder = {
    id: 'ORD-101',
    ownerId: 'user-1',
    status: 'submitted' as const,
    amountCents: 4250,
    updatedAt: '2026-12-01T00:00:00.000Z',
  }

  it('rejects viewer approvals and non-submitted transitions', () => {
    assert.equal(handleApproveOrder('viewer', sampleOrder, '2026-12-02T00:00:00.000Z').status, 403)
    assert.equal(handleApproveOrder('admin', { ...sampleOrder, status: 'draft' }, '2026-12-02T00:00:00.000Z').status, 409)
  })

  it('approves submitted orders for operator and admin roles', () => {
    const res = handleApproveOrder('operator', sampleOrder, '2026-12-02T00:00:00.000Z')
    assert.equal(res.status, 200)
    assert.equal(res.order?.status, 'approved')
  })
})
