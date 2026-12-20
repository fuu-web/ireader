// 静默目录：快照与数据库的 diff 纯逻辑（不碰 IO / 数据库，可单测）
// 配对优先级：同路径 → 画廊 id → 文件身份（dev:ino）→ 大小+修改时间唯一匹配

import type { BookFormat } from '../../shared/types'

/** 一次目录扫描得到的单个候选（文件或图片文件夹漫画） */
export interface WatchSnapshotEntry {
  path: string
  format: BookFormat
  galleryId: string | null
  /** `${dev}:${ino}`；取不到为 null */
  fileKey: string | null
  /** 文件字节数；目录为 stat 的目录大小（入库仍记 0） */
  size: number
  mtimeMs: number
  isDir: boolean
  /** 该候选所属的 watch_roots.id */
  rootId: number
  /** 画廊目录下载未完成：info.json 记录的页数 > 磁盘实际图片数（半截书，先不入库/不更新） */
  incomplete?: boolean
}

/** 目录扫描结果：complete=false 表示有子目录读失败，本轮不要据此删除书 */
export interface WatchScanResult {
  entries: WatchSnapshotEntry[]
  complete: boolean
}

/** diff 需要的数据库书行最小视图 */
export interface WatchBookRef {
  id: number
  filePath: string
  title: string
  fileSize: number
  totalPages: number
  galleryId: string | null
  series: string | null
  volume: string | null
  fileKey: string | null
  fileMtimeMs: number | null
  watchRootId: number
}

export interface WatchDiffPlan {
  added: WatchSnapshotEntry[]
  moved: Array<{ book: WatchBookRef; entry: WatchSnapshotEntry; changed: boolean }>
  updated: Array<{ book: WatchBookRef; entry: WatchSnapshotEntry }>
  unchanged: Array<{ book: WatchBookRef; entry: WatchSnapshotEntry }>
  removed: WatchBookRef[]
}

/** 路径相同的书内容是否变化（缺身份信息的旧记录只看能比较的字段） */
export function isWatchContentChanged(book: WatchBookRef, entry: WatchSnapshotEntry): boolean {
  if (book.fileKey != null && entry.fileKey != null && book.fileKey !== entry.fileKey) return true
  // 图片文件夹入库时 file_size 固定记 0（目录体积会随手增删文件变，不可比）
  if (!entry.isDir && book.fileSize !== entry.size) return true
  if (book.fileMtimeMs != null && book.fileMtimeMs !== entry.mtimeMs) return true
  return false
}

export function diffWatch(
  books: WatchBookRef[],
  entries: WatchSnapshotEntry[],
  completeRootIds: ReadonlySet<number>
): WatchDiffPlan {
  const entryByPath = new Map<string, WatchSnapshotEntry>()
  for (const entry of entries) entryByPath.set(entry.path, entry)
  const matchedEntryPaths = new Set<string>()

  const added: WatchSnapshotEntry[] = []
  const moved: WatchDiffPlan['moved'] = []
  const updated: WatchDiffPlan['updated'] = []
  const unchanged: WatchDiffPlan['unchanged'] = []

  let remainingBooks: WatchBookRef[] = []
  for (const book of books) {
    const entry = entryByPath.get(book.filePath)
    if (entry) {
      matchedEntryPaths.add(entry.path)
      if (isWatchContentChanged(book, entry)) updated.push({ book, entry })
      else unchanged.push({ book, entry })
    } else {
      remainingBooks.push(book)
    }
  }

  let remainingEntries = entries.filter((e) => !matchedEntryPaths.has(e.path))

  // 改名 / 移动配对：1) 画廊 id 2) 文件身份 3) 大小+修改时间（仅两边都唯一时）
  const pair = (pickEntry: (book: WatchBookRef) => WatchSnapshotEntry | undefined) => {
    const nextBooks: WatchBookRef[] = []
    for (const book of remainingBooks) {
      const entry = pickEntry(book)
      if (!entry) {
        nextBooks.push(book)
        continue
      }
      matchedEntryPaths.add(entry.path)
      remainingEntries = remainingEntries.filter((e) => e.path !== entry.path)
      moved.push({ book, entry, changed: isWatchContentChanged(book, entry) })
    }
    remainingBooks = nextBooks
  }

  // 1) 画廊 id
  {
    const entryByGallery = new Map<string, WatchSnapshotEntry>()
    const galleryCounts = new Map<string, number>()
    for (const entry of remainingEntries) {
      if (!entry.galleryId) continue
      entryByGallery.set(entry.galleryId, entry)
      galleryCounts.set(entry.galleryId, (galleryCounts.get(entry.galleryId) ?? 0) + 1)
    }
    pair((book) => {
      if (!book.galleryId) return undefined
      if ((galleryCounts.get(book.galleryId) ?? 0) !== 1) return undefined
      return entryByGallery.get(book.galleryId)
    })
  }

  // 2) 文件身份（dev:ino 在改名/同盘移动后不变）
  {
    const entryByKey = new Map<string, WatchSnapshotEntry>()
    const keyCounts = new Map<string, number>()
    for (const entry of remainingEntries) {
      if (!entry.fileKey) continue
      entryByKey.set(entry.fileKey, entry)
      keyCounts.set(entry.fileKey, (keyCounts.get(entry.fileKey) ?? 0) + 1)
    }
    const bookKeyCounts = new Map<string, number>()
    for (const book of remainingBooks) {
      if (!book.fileKey) continue
      bookKeyCounts.set(book.fileKey, (bookKeyCounts.get(book.fileKey) ?? 0) + 1)
    }
    pair((book) => {
      if (!book.fileKey) return undefined
      if (bookKeyCounts.get(book.fileKey) !== 1) return undefined
      if (keyCounts.get(book.fileKey) !== 1) return undefined
      return entryByKey.get(book.fileKey)
    })
  }

  // 3) 大小 + 修改时间兜底（仅文件；要求两边该键都唯一，避免把同名同大小的两本配错）
  {
    const keyOfEntry = (entry: WatchSnapshotEntry): string | null =>
      entry.isDir ? null : `${entry.size}:${entry.mtimeMs}`
    const keyOfBook = (book: WatchBookRef): string | null =>
      book.fileMtimeMs == null ? null : `${book.fileSize}:${book.fileMtimeMs}`
    const entryByKey = new Map<string, WatchSnapshotEntry>()
    const entryCounts = new Map<string, number>()
    for (const entry of remainingEntries) {
      const key = keyOfEntry(entry)
      if (!key) continue
      entryByKey.set(key, entry)
      entryCounts.set(key, (entryCounts.get(key) ?? 0) + 1)
    }
    const bookCounts = new Map<string, number>()
    for (const book of remainingBooks) {
      const key = keyOfBook(book)
      if (!key) continue
      bookCounts.set(key, (bookCounts.get(key) ?? 0) + 1)
    }
    pair((book) => {
      const key = keyOfBook(book)
      if (!key) return undefined
      if (bookCounts.get(key) !== 1 || entryCounts.get(key) !== 1) return undefined
      return entryByKey.get(key)
    })
  }

  added.push(...remainingEntries.sort((a, b) => a.path.localeCompare(b.path)))
  const removed = remainingBooks
    .filter((book) => completeRootIds.has(book.watchRootId))
    .sort((a, b) => a.filePath.localeCompare(b.filePath))
  // 未变化但不在本轮结果里的书（所属 root 扫描不完整）保持原样，不算删除
  return { added, moved, updated, unchanged, removed }
}