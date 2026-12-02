import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { canPerformOrderAction, formatCentsDisplay } from './contract.ts'

describe('shared contract', () => {
  it('enforces role matrix across read/approve/delete', () => {
    assert.equal(canPerformOrderAction('viewer', 'read'), true)
    assert.equal(canPerformOrderAction('viewer', 'approve'), false)
    assert.equal(canPerformOrderAction('operator', 'approve'), true)
    assert.equal(canPerformOrderAction('operator', 'delete'), false)
    assert.equal(canPerformOrderAction('admin', 'delete'), true)
  })

  it('formats integer cents without float rounding drift', () => {
    assert.equal(formatCentsDisplay(1905), '$19.05')
    assert.throws(() => formatCentsDisplay(-1), /non-negative/)
  })
})
