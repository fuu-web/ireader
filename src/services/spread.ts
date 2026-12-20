// 页组划分与方向映射（纯函数）
// 对应设计文档 §4.2，重点单测对象

import type { Direction, ReadingMode, RowOrder } from '../../shared/types'

/** 一个页组：按阅读方向已排好左右显示顺序的页码数组（1-2 个） */
export interface Spread {
  /** 页组内第一页页码（即持久化存储的 page 字段） */
  firstPage: number
  /** 页组内包含的所有页码，升序 */
  pages: number[]
  /** 按屏幕左→右顺序排列后的页码（用于渲染） */
  displayOrder: number[]
}

export interface SpreadOptions {
  mode: ReadingMode
  direction: Direction
  /** 双页模式下封面（第 1 页）是否单独成页 */
  coverSinglePage: boolean
  /** 纵向行内页序：沿用切入 ttb 前的横向方向，缺省左→右（仅 ttb 生效） */
  rowOrder?: RowOrder
  /**
   * 必须独占一组的页码（智能切换用）：
   * - 长图段的每一页：纵向视图里一行只放一张长图，绝不能和邻居并排
   * - 每个段的首页：保证任何跨页组都不会横跨两段，否则「本段用什么轴」会出现歧义
   * 缺省不限制，等价于原有行为。
   */
  forceSinglePages?: ReadonlySet<number>
}

/**
 * 计算给定总页数、给定配置下的全部页组。
 * 页码从 1 开始。
 */
export function buildSpreads(totalPages: number, options: SpreadOptions): Spread[] {
  if (totalPages <= 0) return []

  const groups: number[][] = []
  const forced = options.forceSinglePages

  if (options.mode === 'single') {
    for (let p = 1; p <= totalPages; p++) groups.push([p])
  } else {
    let p = 1
    if (options.coverSinglePage) {
      groups.push([1])
      p = 2
    }
    while (p <= totalPages) {
      const next = p + 1
      // 自己被强制单页，或下一页被强制单页（并排会跨过段边界）时，本组只放一页
      if (forced?.has(p) || next > totalPages || forced?.has(next)) {
        groups.push([p])
        p += 1
      } else {
        groups.push([p, next])
        p += 2
      }
    }
  }

  return groups.map((pages) => ({
    firstPage: pages[0],
    pages,
    displayOrder: toDisplayOrder(pages, options.direction, options.rowOrder),
  }))
}

/** 将页组内页码按屏幕左→右的顺序排列 */
export function toDisplayOrder(
  pages: number[],
  direction: Direction,
  rowOrder: RowOrder = 'ltr'
): number[] {
  if (pages.length < 2) return [...pages]
  // LTR（韩漫）：第 1 页在左、第 2 页在右 → 原顺序即为显示顺序
  // RTL（日漫）：第 1 页在右、第 2 页在左 → 反转
  // TTB（条漫）：行内页序沿用切入纵向前的横向方向，缺省左→右
  const mirror = direction === 'rtl' || (direction === 'ttb' && rowOrder === 'rtl')
  return mirror ? [...pages].reverse() : [...pages]
}

/** 根据页码定位其所属页组在 spreads 中的索引 */
export function findSpreadIndexByPage(spreads: Spread[], page: number): number {
  const idx = spreads.findIndex((s) => s.pages.includes(page))
  return idx === -1 ? 0 : idx
}

/**
 * 在模式/方向切换时，根据当前所在页码计算新配置下应定位到的页组索引。
 * 保证始终定位到「包含该页码」的页组，不跳回开头。
 */
export function remapSpreadIndex(
  totalPages: number,
  currentPage: number,
  newOptions: SpreadOptions
): { spreads: Spread[]; index: number } {
  const spreads = buildSpreads(totalPages, newOptions)
  const index = findSpreadIndexByPage(spreads, currentPage)
  return { spreads, index }
}
