// 图片型阅读页渲染：经 ireader://{cbz|mobi|dir|epubpage}/{id}/{page} 拉取单张图片并按 pdf.js 同规格绘制到 canvas
// 对应设计文档《CBZ漫画格式支持设计方案》§4.3 / §8.1、specs/MOBI漫画格式支持设计方案-20261025.md §8.1、
// specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.4.2（图片型 EPUB 走同一管线）

import { t } from '../i18n'
import type { PageSourceFormat } from '../../shared/types'
import type { RenderPageOptions } from './pdf'
import { safeDpr } from './canvasLimits'
import { fitCssSize, fitRenderBox, SHARPNESS_FIX } from './renderGeometry'

/**
 * 逐页图片供给的格式：主进程 ireader:// 按此 host 分流并校验书籍格式。
 * 与 shared/types 的 PageSourceFormat 同源（dir = 图片文件夹漫画：一个目录 = 一本书；
 * epub = 图片型 EPUB 的虚拟页表，走 epubpage 子协议）。
 */
export type ImagePageFormat = PageSourceFormat

/**
 * 页面源格式 → ireader:// host。
 * epub 的逐页供给挂在 `epubpage` 子协议上（与文字型 EPUB 的 `epub` 原始文件直出区分开），
 * 其余格式 host 与格式名同名。
 */
const PAGE_HOST_OF: Record<PageSourceFormat, string> = {
  cbz: 'cbz',
  mobi: 'mobi',
  dir: 'dir',
  epub: 'epubpage',
}

/** 单页图片地址（page 为 1 基阅读页码；图片型 EPUB 为虚拟页号） */
export function imagePageUrl(format: PageSourceFormat, bookId: number, page: number): string {
  return `ireader://${PAGE_HOST_OF[format]}/${bookId}/${page}`
}

interface ImagePageSize {
  cssWidth: number
  cssHeight: number
  pixelWidth: number
  pixelHeight: number
}

/**
 * 计算目标绘制尺寸（口径与 pdf.ts 一致）：
 * `fitBox`（contain，智能分辨）优先；其次适宽（精确等于目标宽）/ 适高（精确等于目标高）；
 * 都不给则 CSS 尺寸 = 原图像素（1:1）。
 */
export function computeImagePageSize(
  naturalWidth: number,
  naturalHeight: number,
  options: Pick<RenderPageOptions, 'targetWidth' | 'targetHeight' | 'fitBox'>,
  dpr: number
): ImagePageSize {
  let cssWidth: number
  let cssHeight: number
  let pixelWidth: number
  let pixelHeight: number
  if (SHARPNESS_FIX.pixelAlign) {
    const box = fitRenderBox(naturalWidth, naturalHeight, options, dpr)
    cssWidth = box.cssWidth
    cssHeight = box.cssHeight
    pixelWidth = box.pixelWidth
    pixelHeight = box.pixelHeight
  } else {
    const css = fitCssSize(naturalWidth, naturalHeight, options)
    cssWidth = css.width
    cssHeight = css.height
    pixelWidth = Math.max(1, Math.round(cssWidth * dpr))
    pixelHeight = Math.max(1, Math.round(cssHeight * dpr))
  }
  // 长条页按适宽渲染时物理高度会突破 canvas 上限，这里先降到安全 dpr，不然画面是白的
  const rasterDpr = safeDpr(cssWidth, cssHeight, dpr)
  if (rasterDpr !== dpr) {
    pixelWidth = Math.max(1, Math.round(cssWidth * rasterDpr))
    pixelHeight = Math.max(1, Math.round(cssHeight * rasterDpr))
  }
  return { cssWidth, cssHeight, pixelWidth, pixelHeight }
}

/** 同一 canvas 上进行中的绘制登记（取消语义对照 pdf.ts：重入时旧结果不上屏） */
interface ActiveDraw {
  cancelled: boolean
}
const activeDraws = new WeakMap<HTMLCanvasElement, ActiveDraw>()

/**
 * 拉取单页图片并绘制到 canvas，canvas 尺寸乘以 devicePixelRatio 保证高清屏清晰度。
 * 同一 canvas 重入时标记上一次绘制为取消（图片解码无法中止，醒来后只跳过绘制）。
 */
export function renderImagePageToCanvas(
  url: string,
  options: RenderPageOptions
): Promise<void> {
  const prev = activeDraws.get(options.canvas)
  if (prev) prev.cancelled = true
  const entry: ActiveDraw = { cancelled: false }
  activeDraws.set(options.canvas, entry)
  return doRenderImagePage(url, options, entry)
}

/** 取消同一 canvas 上进行中的绘制（预取让路用）；图片解码不可中止，醒来后只跳过绘制 */
export function cancelImageRender(canvas: HTMLCanvasElement): void {
  const entry = activeDraws.get(canvas)
  if (entry) entry.cancelled = true
}

async function doRenderImagePage(
  url: string,
  options: RenderPageOptions,
  entry: ActiveDraw
): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(t('reader.pageImageFailed', { status: res.status }))
  }
  // 显式携带 Content-Type：Chromium 的 createImageBitmap 按 MIME 选择解码器
  const blob = new Blob([await res.arrayBuffer()], {
    type: res.headers.get('Content-Type') ?? '',
  })
  const bitmap = await createImageBitmap(blob)
  try {
    if (entry.cancelled) return
    const rawDpr = window.devicePixelRatio || 1
    const { cssWidth, cssHeight, pixelWidth, pixelHeight } = computeImagePageSize(
      bitmap.width,
      bitmap.height,
      options,
      rawDpr
    )
    const canvas = options.canvas
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas 2D context unavailable')
    context.drawImage(bitmap, 0, 0, pixelWidth, pixelHeight)
  } finally {
    bitmap.close()
    if (activeDraws.get(options.canvas) === entry) activeDraws.delete(options.canvas)
  }
}
