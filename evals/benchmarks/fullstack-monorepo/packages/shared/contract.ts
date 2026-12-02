export type OrderStatus = 'draft' | 'submitted' | 'approved' | 'rejected'

export interface OrderDto {
  id: string
  ownerId: string
  status: OrderStatus
  amountCents: number
  updatedAt: string
}

export function canPerformOrderAction(
  role: 'viewer' | 'operator' | 'admin',
  action: 'read' | 'approve' | 'delete',
): boolean {
  if (action === 'read') return true
  if (action === 'approve') return role === 'operator' || role === 'admin'
  return role === 'admin'
}

export function formatCentsDisplay(amountCents: number): string {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error('amountCents must be a non-negative integer')
  }
  const dollars = Math.floor(amountCents / 100)
  const cents = String(amountCents % 100).padStart(2, '0')
  return `$${dollars}.${cents}`
}
