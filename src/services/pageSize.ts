// 页面自然尺寸探针：smart 双页需要在「渲染之前」同时知道各页尺寸，才能让两页共用同一 scale
// （单页 smart 不需要——渲染器自己按 contain 算，零额外成本）。
// 缓存按 `${bookId}:${page}`；PDF 挂在文档对象上的 WeakMap（文档销毁即回收）。
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.5.2 / §3.4

import { imagePageUrl } from './imagePage'
import type { PageDocument } from './pageRenderer'
import type { PdfDocument } from './pdf'

/** 超长条漫阈值（h/w ≥ 8 时 smart 退化为适宽）；单测引用 */
export const SMART_LONG_PAGE_RATIO = 8

/** 探针缓存上限（条）：只存两个 number，64 条内存可忽略 */
export const PAGE_SIZE_CACHE_MAX = 64

export interface PageSize {
  width: number
  height: number
}

/** 图片型页尺寸缓存（会话级、有上限）：LRU 以「重插即最新 + 超限淘汰最旧」实现 */
const imageSizeCache = new Map<string, PageSize>()

/** PDF 页尺寸缓存：键是文档对象本身，文档销毁后自然回收，无需按 bookId 清理 */
const pdfSizeCache = new WeakMap<PdfDocument, Map<number, PageSize>>()

function rememberImageSize(key: string, size: PageSize): void {
  imageSizeCache.delete(key)
  imageSizeCache.set(key, size)
  while (imageSizeCache.size > PAGE_SIZE_CACHE_MAX) {
    const oldest = imageSizeCache.keys().next().value
    if (oldest === undefined) break
    imageSizeCache.delete(oldest)
  }
}

/** 图片页自然尺寸：fetch + createImageBitmap 量宽高后立即 close()（不长期占用解码内存） */
async function fetchImageSize(url: string): Promise<PageSize | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    // 显式带 Content-Type：Chromium 的 createImageBitmap 按 MIME 选解码器
    const blob = new Blob([await res.arrayBuffer()], {
      type: res.headers.get('Content-Type') ?? '',
    })
    const bitmap = await createImageBitmap(blob)
    try {
      return { width: bitmap.width, height: bitmap.height }
    } finally {
      bitmap.close()
    }
  } catch {
    // 探针失败不阻断渲染：调用方按「尺寸未知」退回非 smart 路径
    return null
  }
}

async function probePdfSize(pdf: PdfDocument, page: number): Promise<PageSize | null> {
  let perDoc = pdfSizeCache.get(pdf)
  if (!perDoc) {
    perDoc = new Map<number, PageSize>()
    pdfSizeCache.set(pdf, perDoc)
  }
  const cached = perDoc.get(page)
  if (cached) return cached
  try {
    const pdfPage = await pdf.getPage(page)
    const viewport = pdfPage.getViewport({ scale: 1 })
    const size = { width: viewport.width, height: viewport.height }
    perDoc.set(page, size)
    return size
  } catch {
    return null
  }
}

/**
 * 探针单页自然尺寸（CSS px）。
 * PDF：`getViewport({ scale: 1 })`（≈1ms，pdf.js 自身也缓存 page）；
 * 图片型：一次 fetch + 解码（30–60ms，通常已被 preloadSpreads 预热）。
 */
export async function probePageSize(doc: PageDocument, page: number): Promise<PageSize | null> {
  if (!Number.isInteger(page) || page < 1) return null
  if (doc.kind === 'pdf') return probePdfSize(doc.pdf, page)

  const key = `${doc.bookId}:${page}`
  const cached = imageSizeCache.get(key)
  if (cached) {
    // 命中即刷新 LRU 顺序
    rememberImageSize(key, cached)
    return cached
  }
  const size = await fetchImageSize(imagePageUrl(doc.format, doc.bookId, page))
  if (size) rememberImageSize(key, size)
  return size
}

/** 批量探针（双页一次取两页）：并行执行，读不出的页直接缺席，由调用方降级 */
export async function probePageSizes(
  doc: PageDocument,
  pages: number[]
): Promise<Map<number, PageSize>> {
  const pairs = await Promise.all(
    pages.map(async (page) => [page, await probePageSize(doc, page)] as const)
  )
  const sizes = new Map<number, PageSize>()
  for (const [page, size] of pairs) {
    if (size) sizes.set(page, size)
  }
  return sizes
}

/** 清缓存：bookId 缺省清全部图片型条目（PDF 侧随文档 WeakMap 自动回收） */
export function clearPageSizeCache(bookId?: number): void {
  if (bookId == null) {
    imageSizeCache.clear()
    return
  }
  const prefix = `${bookId}:`
  for (const key of [...imageSizeCache.keys()]) {
    if (key.startsWith(prefix)) imageSizeCache.delete(key)
  }
}
