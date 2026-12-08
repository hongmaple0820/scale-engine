import type { ProjectDocGroup, ProjectDocItem, ProjectDocTreeGroup } from '../types'

/** 项目分区文档树默认展示顺序与中文标签。 */
export const DOC_TREE_PARTITIONS: ReadonlyArray<{ id: ProjectDocGroup; label: string; rootPath: string }> = [
  { id: 'root', label: '根目录文档', rootPath: '.' },
  { id: 'docs', label: '项目文档 (docs/)', rootPath: 'docs' },
  { id: 'assets', label: '图片与媒体资产', rootPath: 'assets' },
  { id: 'reports', label: '工作流报告', rootPath: '.scale/reports/workflow' },
  { id: 'content', label: '内容草稿 (.scale/content/)', rootPath: '.scale/content' },
]

/**
 * 将后端返回的分区文档树或扁平文档清单规范化为 4 个固定分区并支持关键词过滤。
 */
export function buildPartitionedDocTree(
  documents: readonly ProjectDocItem[],
  docTree?: readonly ProjectDocTreeGroup[],
  query = '',
): ProjectDocTreeGroup[] {
  const q = query.trim().toLowerCase()
  const byGroup = new Map<ProjectDocGroup, ProjectDocItem[]>()
  for (const part of DOC_TREE_PARTITIONS) {
    byGroup.set(part.id, [])
  }

  const sourceItems = docTree && docTree.length > 0
    ? docTree.flatMap(g => g.items.map(item => ({ ...item, group: g.id })))
    : [...documents]

  for (const item of sourceItems) {
    if (q && !`${item.path} ${item.name} ${item.group}`.toLowerCase().includes(q)) continue
    const group: ProjectDocGroup = byGroup.has(item.group) ? item.group : 'docs'
    byGroup.get(group)!.push(item)
  }

  return DOC_TREE_PARTITIONS.map((part) => {
    const items = byGroup.get(part.id) ?? []
    const matched = docTree?.find(g => g.id === part.id)
    return {
      id: part.id,
      label: matched?.label || part.label,
      rootPath: matched?.rootPath || part.rootPath,
      count: items.length,
      items,
      nodes: matched?.nodes ?? [],
    }
  })
}
