// 页型分类（纯函数）：把「高 / 宽」判成长图页或普通页
// 只用一条阈值，不做滞回：滞回的作用由 layoutPlan 的「最短段长」承担——
// 逐页判型允许抖动，抖动会在分段阶段被吸收掉，两处都做只会让阈值难以解释。

/** 长图阈值：高 ≥ 宽 3 倍即视为条漫页（常见条漫在 3–8 之间） */
export const LONG_PAGE_RATIO = 3

/** 尺寸未知时的兜底比例：常见漫画页略高于宽，按普通页处理最保守 */
export const FALLBACK_RATIO = 1.4

export type PageKind = 'long' | 'short'

/** 单页判型；ratio ≤ 0 表示尺寸未知，走兜底 */
export function classifyPage(ratio: number): PageKind {
  const value = ratio > 0 ? ratio : FALLBACK_RATIO
  return value >= LONG_PAGE_RATIO ? 'long' : 'short'
}

/** 整本判型 */
export function classifyPages(ratios: readonly number[]): PageKind[] {
  return ratios.map(classifyPage)
}

/** 该页型对应的阅读轴：长图纵向连续滚动，普通页横向翻页 */
export function axisOf(kind: PageKind): 'vertical' | 'horizontal' {
  return kind === 'long' ? 'vertical' : 'horizontal'
}
