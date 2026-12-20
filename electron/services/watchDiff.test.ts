// 静默目录 diff 纯逻辑单测：同路径增删改、改名/移动配对优先级、扫描不完整时不删书

import { describe, expect, it } from 'vitest'
import { diffWatch, isWatchContentChanged, type WatchBookRef, type WatchSnapshotEntry } from './watchDiff'

function book(overrides: Partial<WatchBookRef> = {}): WatchBookRef {
  return {
    id: 1,
    filePath: '/lib/A.cbz',
    title: 'A',
    fileSize: 100,
    totalPages: 10,
    galleryId: null,
    series: null,
    volume: null,
    fileKey: '1:10',
    fileMtimeMs: 1000,
    watchRootId: 1,
    ...overrides,
  }
}

function entry(overrides: Partial<WatchSnapshotEntry> = {}): WatchSnapshotEntry {
  return {
    path: '/lib/A.cbz',
    format: 'cbz',
    galleryId: null,
    fileKey: '1:10',
    size: 100,
    mtimeMs: 1000,
    isDir: false,
    rootId: 1,
    ...overrides,
  }
}

describe('静默目录 diff', () => {
  it('同路径且未变化：unchanged', () => {
    const plan = diffWatch([book()], [entry()], new Set([1]))
    expect(plan.unchanged).toHaveLength(1)
    expect(plan.added).toEqual([])
    expect(plan.updated).toEqual([])
    expect(plan.moved).toEqual([])
    expect(plan.removed).toEqual([])
  })

  it('同路径内容变化：按大小/时间/文件身份判定 updated', () => {
    expect(isWatchContentChanged(book(), entry({ size: 200 }))).toBe(true)
    expect(isWatchContentChanged(book(), entry({ mtimeMs: 2000 }))).toBe(true)
    expect(isWatchContentChanged(book(), entry({ fileKey: '1:11' }))).toBe(true)
    // 图片文件夹入库体积固定为 0，不看 size
    expect(
      isWatchContentChanged(
        book({ filePath: '/lib/dir', fileSize: 0, fileKey: null, fileMtimeMs: 500 }),
        entry({ path: '/lib/dir', format: 'dir', isDir: true, size: 4096, fileKey: null, mtimeMs: 500 })
      )
    ).toBe(false)
  })

  it('旧记录没有 fileKey/mtime：同路径不算更新（留给收编补身份）', () => {
    const old = book({ fileKey: null, fileMtimeMs: null, fileSize: 100 })
    const plan = diffWatch([old], [entry({ mtimeMs: 9999 })], new Set([1]))
    expect(plan.unchanged).toHaveLength(1)
    expect(plan.updated).toEqual([])
  })

  it('改名/移动优先按 fileKey 配对，跨目录也行', () => {
    const old = book({ id: 7, filePath: '/libA/A.cbz', watchRootId: 1, fileKey: '1:10' })
    const movedEntry = entry({ path: '/libB/A-renamed.cbz', rootId: 2, fileKey: '1:10', mtimeMs: 1000 })
    const plan = diffWatch([old], [movedEntry], new Set([1, 2]))
    expect(plan.moved).toHaveLength(1)
    expect(plan.moved[0].book.id).toBe(7)
    expect(plan.moved[0].entry.path).toBe('/libB/A-renamed.cbz')
    expect(plan.moved[0].changed).toBe(false)
    expect(plan.added).toEqual([])
    expect(plan.removed).toEqual([])
  })

  it('换了 inode 但画廊 id 相同：按 galleryId 配对', () => {
    const old = book({ id: 3, filePath: '/lib/g1', title: 'G', fileKey: '1:1', galleryId: '567889' })
    const movedEntry = entry({
      path: '/lib/g1_copy',
      format: 'dir',
      isDir: true,
      galleryId: '567889',
      fileKey: '1:2',
      mtimeMs: 1000,
    })
    const plan = diffWatch([old], [movedEntry], new Set([1]))
    expect(plan.moved).toHaveLength(1)
    expect(plan.moved[0].book.id).toBe(3)
  })

  it('两边 fileKey 缺失时：大小 + 修改时间唯一匹配才配对', () => {
    const old = book({ id: 5, filePath: '/lib/A.cbz', fileKey: null, fileSize: 88, fileMtimeMs: 777 })
    const movedEntry = entry({ path: '/lib/B.cbz', fileKey: null, size: 88, mtimeMs: 777 })
    const plan = diffWatch([old], [movedEntry], new Set([1]))
    expect(plan.moved).toHaveLength(1)
    expect(plan.moved[0].book.id).toBe(5)
  })

  it('大小 + 修改时间不唯一时不乱配：旧的算删除、新的算新增', () => {
    const books = [
      book({ id: 1, filePath: '/lib/A1.cbz', fileKey: null, fileSize: 88, fileMtimeMs: 777 }),
      book({ id: 2, filePath: '/lib/A2.cbz', fileKey: null, fileSize: 88, fileMtimeMs: 777 }),
    ]
    const entries = [
      entry({ path: '/lib/B1.cbz', fileKey: null, size: 88, mtimeMs: 777 }),
      entry({ path: '/lib/B2.cbz', fileKey: null, size: 88, mtimeMs: 777 }),
    ]
    const plan = diffWatch(books, entries, new Set([1]))
    expect(plan.moved).toEqual([])
    expect(plan.removed.map((b) => b.id).sort()).toEqual([1, 2])
    expect(plan.added).toHaveLength(2)
  })

  it('新增与删除；扫描不完整的目录里的书不算删除', () => {
    const books = [
      book({ id: 1, filePath: '/lib/gone.cbz', fileKey: '1:1' }),
      book({ id: 2, filePath: '/lib2/partial.cbz', fileKey: '1:2', watchRootId: 2 }),
    ]
    const entries = [entry({ path: '/lib/new.cbz', fileKey: '1:3', size: 50, mtimeMs: 3000 })]
    const plan = diffWatch(books, entries, new Set([1]))
    expect(plan.added.map((e) => e.path)).toEqual(['/lib/new.cbz'])
    // root 2 扫描不完整：partial.cbz 不在快照里也不能删
    expect(plan.removed.map((b) => b.id)).toEqual([1])
  })
})