import type { KnowledgeMemoryItem } from '../types'

/** MemoryBrain 节点前端内存筛选条件。 */
export interface MemoryFilterOptions {
  query: string
  status?: string
}

/** 通用客户端分页切片结果。 */
export interface PageSlice<T> {
  items: T[]
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
  startIndex: number
  endIndex: number
}

/**
 * 在前端内存中按关键词（支持空格分词 AND 匹配）与状态过滤 MemoryBrain 节点列表。
 */
export function filterMemoryNodes(
  nodes: readonly KnowledgeMemoryItem[],
  options: MemoryFilterOptions,
): KnowledgeMemoryItem[] {
  const q = options.query.trim().toLowerCase()
  const status = options.status?.trim().toLowerCase() ?? ''
  if (!q && (!status || status === 'all')) {
    return [...nodes]
  }

  const tokens = q ? q.split(/\s+/).filter(Boolean) : []
  const hasStatusFilter = Boolean(status && status !== 'all')

  return nodes.filter((node) => {
    if (hasStatusFilter && node.status.toLowerCase() !== status) {
      return false
    }
    if (tokens.length === 0) {
      return true
    }
    const haystack = `${node.id} ${node.title} ${node.summary} ${node.type} ${node.layer} ${node.status}`.toLowerCase()
    return tokens.every(token => haystack.includes(token))
  })
}

/**
 * 对任意只读数组执行边界安全的客户端分页切片。
 */
export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): PageSlice<T> {
  const safeSize = Math.max(1, Math.floor(pageSize || 10))
  const totalItems = items.length
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize))
  const safePage = Math.min(totalPages, Math.max(1, Math.floor(page || 1)))
  const start = (safePage - 1) * safeSize
  const slice = items.slice(start, start + safeSize)

  return {
    items: slice,
    page: safePage,
    pageSize: safeSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: start + slice.length,
  }
}
