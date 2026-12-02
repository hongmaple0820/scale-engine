import { canPerformOrderAction, formatCentsDisplay, type OrderDto } from '../shared/contract.ts'

export interface OrderCardViewModel {
  id: string
  amountLabel: string
  statusBadge: string
  showApproveButton: boolean
  showDeleteButton: boolean
}

export function presentOrderCard(
  order: OrderDto,
  viewerRole: 'viewer' | 'operator' | 'admin',
): OrderCardViewModel {
  return {
    id: order.id,
    amountLabel: formatCentsDisplay(order.amountCents),
    statusBadge: order.status.toUpperCase(),
    showApproveButton: order.status === 'submitted' && canPerformOrderAction(viewerRole, 'approve'),
    showDeleteButton: canPerformOrderAction(viewerRole, 'delete'),
  }
}
