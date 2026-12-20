// 页型地图（主进程）：量出整本书每页的「高 / 宽」，供渲染层判定长图段与普通段
// 关键约束：只读图片文件头，绝不解码整图。500 页的书必须控制在亚秒级，
// 否则「打开变慢」会把这个功能变成净减分（见 specs/20261118-智能阅读方向自动切换-任务清单.md T01/T02/T03）。
// PDF 不在这里处理：主进程没有 pdf.js 运行时，由渲染层用 getViewport 量完后回传保存。

import fs from 'node:fs/promises'
import type { BookFormat } from '../../shared/types'
import { booksRepo } from '../db/repos/booksRepo'
import { readImageSizes as readCbzSizes } from './cbzService'
import { readImageSizes as readMobiSizes } from './mobiService'
import { readImageSizes as readDirSizes } from './dirService'
import { readImageSizes as readEpubSizes } from './epubPageMap'
import { toAspectRatio, type ImageSize } from './imageHeader'

export interface AspectMapResult {
  /** 下标 = 页码 - 1；0 表示该页尺寸未知（由渲染层按 1.4 兜底） */
  ratios: number[]
  /** 是否命中缓存（true 表示没有发生任何文件读取） */
  cached: boolean
}

/** 比例以千分位整数落库：0.001 的精度对「是不是长图」完全够用，且字符串短一半 */
export function encodeAspectMap(ratios: number[]): string {
  return ratios.map((r) => Math.max(0, Math.round(r * 1000))).join(',')
}

export function decodeAspectMap(text: string | null): number[] {
  if (!text) return []
  return text
    .split(',')
    .map((part) => {
      const n = Number(part)
      return Number.isFinite(n) && n > 0 ? n / 1000 : 0
    })
}

/** 版本键：文件被替换后旧页型必须失效，否则新内容会被旧书的排版权重带偏 */
async function aspectKeyOf(filePath: string, fallbackSize: number): Promise<string> {
  try {
    const stat = await fs.stat(filePath)
    return `${Math.round(stat.mtimeMs)}:${stat.size}`
  } catch {
    // 文件已丢失：用建档时的体积兜底，至少保证键稳定（读不出尺寸时上层会走兜底比例）
    return `0:${fallbackSize}`
  }
}

function sizesToRatios(sizes: Array<ImageSize | null>): number[] {
  return sizes.map((size) => toAspectRatio(size))
}

/**
 * 取整本页型地图。命中缓存直接返回；未命中则按格式读取并落库。
 * 单页失败只记 0，不抛出——一页坏图不能让整本书退回无智能状态。
 */
export async function aspectMapOf(book: {
  id: number
  format: BookFormat
  filePath: string
  fileSize: number
}): Promise<AspectMapResult> {
  // PDF 的尺寸只有渲染层能算，这里明确返回空表，由调用方走渲染层路径
  if (book.format === 'pdf') return { ratios: [], cached: false }

  const key = await aspectKeyOf(book.filePath, book.fileSize)
  const row = booksRepo.findAspectMap(book.id)
  if (row?.aspectKey === key) {
    const ratios = decodeAspectMap(row.aspectMap)
    if (ratios.length > 0) return { ratios, cached: true }
  }

  let sizes: Array<ImageSize | null>
  try {
    switch (book.format) {
      case 'cbz':
        sizes = await readCbzSizes(book.filePath)
        break
      case 'mobi':
        sizes = await readMobiSizes(book.filePath)
        break
      case 'dir':
        sizes = await readDirSizes(book.filePath)
        break
      case 'epub':
        sizes = await readEpubSizes(book.filePath)
        break
      default:
        sizes = []
    }
  } catch (error) {
    // 整本读失败（文件损坏 / 权限）：返回空表，调用方按「无智能」处理，绝不能因此让书打不开
    console.warn('[aspect] 页型读取失败', book.id, error)
    return { ratios: [], cached: false }
  }

  const ratios = sizesToRatios(sizes)
  if (ratios.length > 0) {
    try {
      booksRepo.saveAspectMap(book.id, encodeAspectMap(ratios), key)
    } catch (error) {
      // 落库失败不影响本次使用，下次重新计算即可
      console.warn('[aspect] 页型落库失败', book.id, error)
    }
  }
  return { ratios, cached: false }
}

/** 渲染层量完 PDF 后回传保存（主进程负责算版本键，渲染层不必知道 stat 口径） */
export async function saveRendererAspectMap(
  book: { id: number; filePath: string; fileSize: number },
  ratios: number[]
): Promise<void> {
  if (ratios.length === 0) return
  const key = await aspectKeyOf(book.filePath, book.fileSize)
  booksRepo.saveAspectMap(book.id, encodeAspectMap(ratios), key)
}
