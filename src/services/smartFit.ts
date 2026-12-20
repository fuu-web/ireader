// 智能分辨（smart）双页的逐页渲染计划（纯函数，可单测）。
// 规则（2026-12 修订）：不再让两页共用同一个缩放比例——那会让较矮的一页上下空出黑边，
// 也会让长宽比不同的页互相拖累尺寸。现在每页在自己那半屏盒（视口宽 / 页数 × 视口高）里
// 独立 contain：竖版页都能顶满高度，渲染分辨率和单页模式同源；两页宽度之和天然 ≤ 视口宽。
// 超长条漫（h/w ≥ 8）单独退化为适宽（盒宽），不压成细线；同组其它页不受它影响。
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.5.2 / §1.5.3

import { SMART_LONG_PAGE_RATIO, type PageSize } from './pageSize'

export interface FitBox {
  width: number
  height: number
}

/** 单页渲染目标：普通页按半屏盒 contain（fitBox），超长条漫按盒宽适宽（targetWidth） */
export type SmartPageTarget = { fitBox: FitBox } | { targetWidth: number }

export interface SmartPairPlan {
  /** 每页目标，与入参 sizes 一一对应 */
  targets: SmartPageTarget[]
  /** 是否含退化页（超长条漫 / 脏尺寸） */
  degraded: boolean
}

/** 超长条漫：高宽比 ≥ 8（800×20000 这类条漫 contain 后只剩几像素宽，必须改适宽） */
export function isLongPage(size: PageSize): boolean {
  return size.width > 0 && size.height / size.width >= SMART_LONG_PAGE_RATIO
}

/**
 * 逐页计划：每页分到「视口宽 / 页数」宽、视口高的半屏盒，各自 contain。
 *
 * @param sizes 同屏各页自然尺寸（顺序即显示顺序）
 * @param box 视口盒（横屏单屏可用区域）
 */
export function planSmartPair(sizes: PageSize[], box: FitBox): SmartPairPlan {
  if (sizes.length === 0) return { targets: [], degraded: false }
  const perPageWidth = Math.max(1, Math.floor(box.width / sizes.length))
  const height = Math.max(1, Math.floor(box.height))
  let degraded = false
  const targets = sizes.map((size): SmartPageTarget => {
    // 脏尺寸（0 宽 / 0 高）按适宽兜底，绝不产生 NaN / 0 宽页
    const valid = size.width > 0 && size.height > 0
    if (!valid || isLongPage(size)) {
      degraded = true
      return { targetWidth: perPageWidth }
    }
    return { fitBox: { width: perPageWidth, height } }
  })
  return { targets, degraded }
}
