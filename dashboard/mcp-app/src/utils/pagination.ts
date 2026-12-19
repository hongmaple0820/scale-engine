export type ViewMode = 'grid' | 'list' | 'table'

export interface PaginationResult<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
  startIndex: number
  endIndex: number
}

/**
 * Pure pagination helper that safely clamps out-of-bounds page indices
 * and returns 1-based display bounds (`startIndex`, `endIndex`).
 */
export function paginateItems<T>(
  source: readonly T[],
  requestedPage: number,
  requestedPageSize: number,
): PaginationResult<T> {
  const total = source.length
  const pageSize = Math.max(1, Math.min(200, Math.floor(requestedPageSize) || 24))
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.max(1, Math.min(totalPages, Math.floor(requestedPage) || 1))
  const offset = (page - 1) * pageSize
  const items = source.slice(offset, offset + pageSize)
  return {
    items,
    page,
    pageSize,
    total,
    totalPages,
    startIndex: total === 0 ? 0 : offset + 1,
    endIndex: total === 0 ? 0 : Math.min(total, offset + items.length),
  }
}

/**
 * Generates a compact page window with `'ellipsis'` markers for pagination controls.
 */
export function buildPageWindow(
  currentPage: number,
  totalPages: number,
  siblingCount = 1,
): Array<number | 'ellipsis'> {
  if (totalPages <= 1) return [1]
  const totalSlots = siblingCount * 2 + 5
  if (totalPages <= totalSlots) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }

  const leftSibling = Math.max(currentPage - siblingCount, 2)
  const rightSibling = Math.min(currentPage + siblingCount, totalPages - 1)
  const showLeftEllipsis = leftSibling > 2
  const showRightEllipsis = rightSibling < totalPages - 1

  const pages: Array<number | 'ellipsis'> = [1]
  if (showLeftEllipsis) pages.push('ellipsis')
  for (let p = leftSibling; p <= rightSibling; p += 1) {
    pages.push(p)
  }
  if (showRightEllipsis) pages.push('ellipsis')
  pages.push(totalPages)
  return pages
}

export function readViewPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback
    const stored = window.localStorage.getItem(key)
    if (stored && allowed.includes(stored as T)) return stored as T
  } catch {
    // ignore storage access restrictions in sandboxed iframes
  }
  return fallback
}

export function saveViewPref(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return
    window.localStorage.setItem(key, value)
  } catch {
    // ignore storage quota or sandbox restrictions
  }
}

export function readPageSizePref(key: string, fallback = 24): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback
    const raw = Number(window.localStorage.getItem(key))
    if (raw === 12 || raw === 24 || raw === 48 || raw === 96) return raw
  } catch {
    // ignore
  }
  return fallback
}
