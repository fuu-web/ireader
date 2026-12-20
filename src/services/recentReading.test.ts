import { describe, expect, it } from 'vitest'
import type { Book, ReadingProgress } from '../../shared/types'
import { listRecentBooks, recentTimestampOf } from './recentReading'

function progress(updatedAt: number, page = 1, percentage: number | null = null): ReadingProgress {
  return {
    page,
    percentage,
    mode: 'single',
    direction: 'ltr',
    updatedAt,
    zoom: { mode: 'smart', scale: 1 },
  }
}

function book(id: number, patch: Partial<Book> = {}): Book {
  return {
    id,
    title: `Book ${id}`,
    filePath: `C:/books/${id}.cbz`,
    format: 'cbz',
    fileSize: 1,
    totalPages: 100,
    coverUrl: null,
    addedAt: 0,
    lastOpenedAt: null,
    collectionId: null,
    spaceId: null,
    author: null,
    series: null,
    volume: null,
    missing: false,
    progress: null,
    ...patch,
  }
}

describe('recentTimestampOf', () => {
  it('没有打开记录也没有进度时返回 null', () => {
    expect(recentTimestampOf(book(1))).toBeNull()
  })

  it('只有 lastOpenedAt 或只有进度更新时间时取可用值', () => {
    expect(recentTimestampOf(book(1, { lastOpenedAt: 1000 }))).toBe(1000)
    expect(recentTimestampOf(book(1, { progress: progress(2000) }))).toBe(2000)
  })

  it('两者都有时取较晚的那个', () => {
    expect(recentTimestampOf(book(1, { lastOpenedAt: 1000, progress: progress(3000) }))).toBe(3000)
    expect(recentTimestampOf(book(1, { lastOpenedAt: 5000, progress: progress(3000) }))).toBe(5000)
  })

  it('非法时间戳不参与比较', () => {
    expect(recentTimestampOf(book(1, { lastOpenedAt: Number.NaN, progress: progress(2000) }))).toBe(2000)
    expect(recentTimestampOf(book(1, { lastOpenedAt: 0, progress: progress(0) }))).toBeNull()
  })
})

describe('listRecentBooks', () => {
  it('过滤掉从未打开也没有进度的书', () => {
    const books = [book(1), book(2, { lastOpenedAt: 100 }), book(3, { progress: progress(200) })]
    expect(listRecentBooks(books).map((b) => b.id)).toEqual([3, 2])
  })

  it('按最近时间倒序，不受文库原有排序影响', () => {
    const books = [
      book(1, { lastOpenedAt: 300 }),
      book(2, { lastOpenedAt: 100 }),
      book(3, { lastOpenedAt: 200 }),
    ]
    expect(listRecentBooks(books).map((b) => b.id)).toEqual([1, 3, 2])
  })

  it('进度更新时间晚于打开时间时，用进度时间参与排序', () => {
    const books = [
      book(1, { lastOpenedAt: 5000 }),
      book(2, { lastOpenedAt: 1000, progress: progress(9000, 30) }),
    ]
    expect(listRecentBooks(books).map((b) => b.id)).toEqual([2, 1])
  })

  it('时间相同的书按 id 倒序，且不修改入参数组', () => {
    const books = [book(1, { lastOpenedAt: 100 }), book(2, { lastOpenedAt: 100 })]
    const snapshot = books.map((b) => b.id)
    expect(listRecentBooks(books).map((b) => b.id)).toEqual([2, 1])
    expect(books.map((b) => b.id)).toEqual(snapshot)
  })

  it('已看完与缺失文件仍保留在最近阅读里', () => {
    const books = [
      book(1, { lastOpenedAt: 300, progress: progress(300, 100, 100) }),
      book(2, { lastOpenedAt: 200, missing: true }),
    ]
    expect(listRecentBooks(books).map((b) => b.id)).toEqual([1, 2])
  })
})
