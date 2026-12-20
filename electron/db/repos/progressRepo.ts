// reading_progress 表数据访问
// 对应设计文档 §5.1

import { getDatabase } from '../database'
import type {
  Direction,
  LayoutPolicy,
  ReadingMode,
  ReadingProgress,
  RowOrder,
  ZoomMode,
} from '../../../shared/types'

export interface ProgressRow {
  book_id: number
  page: number
  mode: ReadingMode
  direction: Direction
  zoom_mode: ZoomMode
  zoom_scale: number
  updated_at: number
  cfi: string | null
  percentage: number | null
  /** 纵向双页行内页序；旧版本行为 NULL（视为左→右） */
  row_order: RowOrder | null
  /** 单本双页封面：NULL = 跟随全局设置；0 = 封面与第 1 页并排；1 = 封面单独成页 */
  cover_single_page: number | null
  /** 方向决策方式：NULL = 旧记录，一律按 manual 处理（绝不自动改写用户的历史选择） */
  layout_policy: LayoutPolicy | null
  /** 纵向页内偏移（0~1）；NULL = 未记录 */
  scroll_offset: number | null
}

/** 方向同步用精简行：只读判定所需字段，避免把整行进度带进内存 */
export interface DirectionSyncRow {
  book_id: number
  page: number
  percentage: number | null
  direction: Direction
  layout_policy: LayoutPolicy | null
}

export const progressRepo = {
  findByBookId(bookId: number): ProgressRow | undefined {
    return getDatabase()
      .prepare('SELECT * FROM reading_progress WHERE book_id = ?')
      .get(bookId) as ProgressRow | undefined
  },

  /** 一次取全（列表页用）：七百本书逐本 findByBookId 是 700 次独立查询，一条 SELECT 全表只要几毫秒 */
  all(): Map<number, ProgressRow> {
    const rows = getDatabase().prepare('SELECT * FROM reading_progress').all() as ProgressRow[]
    return new Map(rows.map((row) => [row.book_id, row]))
  },

  upsert(bookId: number, progress: ReadingProgress): void {
    getDatabase()
      .prepare(
        `INSERT INTO reading_progress (book_id, page, mode, direction, zoom_mode, zoom_scale, updated_at, cfi, percentage, row_order, cover_single_page, layout_policy, scroll_offset)
         VALUES (@bookId, @page, @mode, @direction, @zoomMode, @zoomScale, @updatedAt, @cfi, @percentage, @rowOrder, @coverSinglePage, @layoutPolicy, @scrollOffset)
         ON CONFLICT(book_id) DO UPDATE SET
           page = @page, mode = @mode, direction = @direction,
           zoom_mode = @zoomMode, zoom_scale = @zoomScale, updated_at = @updatedAt,
           cfi = @cfi, percentage = @percentage, row_order = @rowOrder,
           cover_single_page = @coverSinglePage,
           scroll_offset = @scrollOffset,
           layout_policy = COALESCE(@layoutPolicy, reading_progress.layout_policy)`
      )
      .run({
        bookId,
        page: progress.page,
        mode: progress.mode,
        direction: progress.direction,
        zoomMode: progress.zoom.mode,
        zoomScale: progress.zoom.scale,
        updatedAt: progress.updatedAt,
        cfi: progress.cfi ?? null,
        percentage: progress.percentage ?? null,
        rowOrder: progress.rowOrder ?? 'ltr',
        // NULL 表达「跟随全局」：调用方（如 EPUB 阅读器）不带该字段时不得写入布尔快照
        coverSinglePage:
          progress.coverSinglePage == null ? null : progress.coverSinglePage ? 1 : 0,
        // 没带该字段的调用方（文字型 EPUB 阅读器）传 NULL，由 COALESCE 保留库里原值，
        // 避免「别的阅读器保存一次进度」就把这本 PDF 的智能模式改回手动
        layoutPolicy: progress.layoutPolicy ?? null,
        scrollOffset: progress.scrollOffset ?? null,
      })
  },

  /** 列出全部进度的方向判定字段（默认方向同步用：书数量级小，一次性读取后在事务内过滤） */
  listForDirectionSync(): DirectionSyncRow[] {
    return getDatabase()
      .prepare(
        'SELECT book_id, page, percentage, direction, layout_policy FROM reading_progress'
      )
      .all() as DirectionSyncRow[]
  },

  /**
   * 仅更新方向列：page / mode / zoom / cfi / percentage / updated_at 一律不动。
   * 不复用 upsert——那会整行覆盖，把方向同步写成一次「假阅读」。
   */
  updateDirection(bookId: number, direction: Direction): void {
    getDatabase()
      .prepare('UPDATE reading_progress SET direction = ? WHERE book_id = ?')
      .run(direction, bookId)
  },

  /** 仅更新方向策略列（默认策略变更时同步零进度书，理由同 updateDirection） */
  updateLayoutPolicy(bookId: number, policy: LayoutPolicy): void {
    getDatabase()
      .prepare('UPDATE reading_progress SET layout_policy = ? WHERE book_id = ?')
      .run(policy, bookId)
  },
}

export function toReadingProgress(row: ProgressRow): ReadingProgress {
  return {
    page: row.page,
    cfi: row.cfi,
    percentage: row.percentage,
    mode: row.mode,
    direction: row.direction,
    // 旧记录（NULL）一律 manual：升级后不得让历史书目的方向被智能逻辑接管
    layoutPolicy: row.layout_policy === 'auto' ? 'auto' : 'manual',
    scrollOffset: row.scroll_offset ?? 0,
    rowOrder: row.row_order === 'rtl' ? 'rtl' : 'ltr',
    coverSinglePage: row.cover_single_page == null ? null : row.cover_single_page === 1,
    zoom: { mode: row.zoom_mode, scale: row.zoom_scale },
    updatedAt: row.updated_at,
  }
}
