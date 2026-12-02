import { canPerformOrderAction, type OrderDto } from '../shared/contract.ts'

export interface ApproveOrderResult {
  status: number
  order?: OrderDto
  error?: string
}

export function handleApproveOrder(
  role: 'viewer' | 'operator' | 'admin',
  order: OrderDto,
  nowIso: string,
): ApproveOrderResult {
  if (!canPerformOrderAction(role, 'approve')) {
    return { status: 403, error: 'Insufficient role permissions for approve' }
  }
  if (order.status !== 'submitted') {
    return { status: 409, error: `Cannot approve order in status ${order.status}` }
  }
  return {
    status: 200,
    order: { ...order, status: 'approved', updatedAt: nowIso },
  }
}
