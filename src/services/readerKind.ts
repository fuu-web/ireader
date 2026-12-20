// 阅读器形态判定（渲染层）：决定某本书用哪个阅读器组件渲染
// - epubText  ：文字型 EPUB（epub.js，缩放即字号，菜单无 smart）
// - pagedImage：图片逐页 EPUB（主进程已建虚拟页表，走 canvas 逐页管线，与 CBZ 同构）
// - pdfLike   ：PDF / CBZ / MOBI / 图片文件夹（canvas 逐页管线）
// 判定依据来自主进程 pageMapOf（启发式规则见 electron/services/epubPageMap.ts），
// 结果在进程内按 bookId 缓存：同一会话内书文件不变，重复判定只会白花一次 IPC。
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.5.5 / §3.4 / T04

import type { BookFormat } from '../../shared/types'
import { ipc } from './ipc'

export type ReaderKind = 'epubText' | 'pagedImage' | 'pdfLike'

const cache = new Map<number, ReaderKind>()

/**
 * 解析阅读器形态。非 EPUB 恒为 pdfLike，不产生 IPC。
 * EPUB 判定失败（文件缺失 / 畸形包）时回退 epubText：旧路径功能不缺，
 * 只是拿不到 canvas 管线与四档缩放——绝不能因为判定失败让书打不开。
 */
export async function resolveReaderKind(bookId: number, format: BookFormat): Promise<ReaderKind> {
  if (format !== 'epub') return 'pdfLike'
  const cached = cache.get(bookId)
  if (cached) return cached

  let kind: ReaderKind = 'epubText'
  try {
    const info = await ipc.reader.epubInfo(bookId)
    kind = info.paged ? 'pagedImage' : 'epubText'
  } catch (e) {
    console.warn('[reader] EPUB 形态判定失败，回退文字型', e)
    kind = 'epubText'
  }
  cache.set(bookId, kind)
  return kind
}

/** 清缓存：bookId 缺省清全部（reader.close() 时按书清，避免长期占用） */
export function clearReaderKindCache(bookId?: number): void {
  if (bookId == null) cache.clear()
  else cache.delete(bookId)
}
