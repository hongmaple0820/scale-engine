import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { presentOrderCard } from './presenter.ts'

describe('web presenter', () => {
  const order = {
    id: 'ORD-202',
    ownerId: 'user-2',
    status: 'submitted' as const,
    amountCents: 1299,
    updatedAt: '2026-12-01T00:00:00.000Z',
  }

  it('derives formatted label and action visibility from shared contract', () => {
    assert.deepEqual(presentOrderCard(order, 'viewer'), {
      id: 'ORD-202',
      amountLabel: '$12.99',
      statusBadge: 'SUBMITTED',
      showApproveButton: false,
      showDeleteButton: false,
    })
    assert.equal(presentOrderCard(order, 'operator').showApproveButton, true)
    assert.equal(presentOrderCard(order, 'admin').showDeleteButton, true)
  })
})
