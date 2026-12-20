// 最近阅读派生口径：不落库、不单独建接口，直接从文库快照里的 lastOpenedAt / 进度更新时间算出来。
// 文库每次刷新（含从阅读器返回时的 silent 刷新）都会带回最新值，侧栏抽屉只消费这份结果。

import type { Book } from '../../shared/types'

/** 最近打开 / 阅读时间（ms）：取「最近打开」与「进度更新时间」中较晚的那个；都没有返回 null */
export function recentTimestampOf(
  book: Pick<Book, 'lastOpenedAt' | 'progress'>
): number | null {
  const opened =
    typeof book.lastOpenedAt === 'number' && Number.isFinite(book.lastOpenedAt)
      ? book.lastOpenedAt
      : 0
  const updated =
    typeof book.progress?.updatedAt === 'number' && Number.isFinite(book.progress.updatedAt)
      ? book.progress.updatedAt
      : 0
  const at = Math.max(opened, updated)
  return at > 0 ? at : null
}

/**
 * 最近阅读列表：只收录打开过或留下阅读进度的书，按最近时间倒序（同时间按 id 倒序）。
 * 不修改入参；已看完 / 缺失文件都不在这里过滤——它们仍是用户最近读过的书。
 */
export function listRecentBooks(books: readonly Book[]): Book[] {
  return books
    .map((book) => ({ book, at: recentTimestampOf(book) }))
    .filter((entry): entry is { book: Book; at: number } => entry.at !== null)
    .sort((a, b) => b.at - a.at || b.book.id - a.book.id)
    .map((entry) => entry.book)
}
