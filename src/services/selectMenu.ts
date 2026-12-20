// 下拉菜单纯逻辑：高亮下标移动、弹层翻转与横向收敛
// 对应设计文档《设置页与文库下拉菜单苹果风格美化设计方案》§4.2
// 纯逻辑模块：不访问 DOM，几何值均由调用方传入，便于单测

/** 下拉选项：value 为字面量联合或数值档位（阅读页缩放 / 字号），label 为展示文案 */
export interface SelectOption<T extends string | number = string> {
  value: T
  label: string
  /** 禁用项：仍然展示，但点击 / Enter / 方向键导航都会跳过（阅读页 ttb 下除「适宽」外的缩放档） */
  disabled?: boolean
}

/** 是否可选中（未禁用） */
export function isSelectable<T extends string | number>(option: SelectOption<T>): boolean {
  return !option.disabled
}

/** 首个 / 末个可选项下标：全禁用时返回 -1 */
export function edgeActiveIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
  edge: 'first' | 'last'
): number {
  if (edge === 'first') {
    for (let i = 0; i < options.length; i += 1) if (isSelectable(options[i])) return i
    return -1
  }
  for (let i = options.length - 1; i >= 0; i -= 1) if (isSelectable(options[i])) return i
  return -1
}

/**
 * 展开时的高亮初始下标：定位当前选中项，未匹配时回退首个可选项。
 * 选中项被禁用（例如 ttb 下当前档位不可用）时同样回退，避免高亮停在不可选项上。
 * @param options 选项列表
 * @param value 当前选中值
 */
export function initialActiveIndex<T extends string | number>(
  options: readonly SelectOption<T>[],
  value: T
): number {
  const index = options.findIndex((option) => option.value === value && isSelectable(option))
  if (index >= 0) return index
  return edgeActiveIndex(options, 'first')
}

/**
 * 循环移动高亮下标（首尾回绕）。
 * @param current 当前下标，-1 表示无高亮
 * @param delta 1=向下 / -1=向上
 * @param count 选项数量
 */
export function moveActiveIndex(current: number, delta: -1 | 1, count: number): number {
  if (count <= 0) return -1
  if (current < 0) return delta === 1 ? 0 : count - 1
  return (current + delta + count) % count
}

/**
 * 跳过一个方向上的禁用项，循环回到起点时返回原下标（全部禁用 = 原地不动）。
 * @param options 选项列表
 * @param current 当前下标，-1 表示无高亮
 * @param delta 1=向下 / -1=向上
 */
export function moveActiveOption<T extends string | number>(
  options: readonly SelectOption<T>[],
  current: number,
  delta: -1 | 1
): number {
  const count = options.length
  if (count <= 0) return -1
  const start = current < 0 ? (delta === 1 ? -1 : count) : current
  for (let step = 1; step <= count; step += 1) {
    const next = (((start + delta * step) % count) + count) % count
    if (isSelectable(options[next])) return next
  }
  // 一个可选项都没有：保持原样（不下沉到禁用项）
  return current
}

export interface MenuPlacementInput {
  triggerTop: number
  triggerBottom: number
  menuHeight: number
  viewportHeight: number
  /** 触发器与弹层间距（px），默认 6 */
  gap?: number
  /** 视口安全边距（px），默认 8 */
  margin?: number
}

/**
 * 弹层纵向落点：下方放得下就向下，否则上方更宽裕时向上。
 * @param input 触发器 / 弹层 / 视口几何
 */
export function resolveMenuPlacement(input: MenuPlacementInput): 'below' | 'above' {
  const gap = input.gap ?? 6
  const margin = input.margin ?? 8
  const spaceBelow = input.viewportHeight - input.triggerBottom - margin
  const spaceAbove = input.triggerTop - margin
  // 下方空间足够，或上下都不足但下方不差于上方时保持向下（默认方向更符合直觉）
  return spaceBelow >= input.menuHeight + gap || spaceBelow >= spaceAbove ? 'below' : 'above'
}

/**
 * 弹层横向收敛：右边缘对齐触发器后不越出视口安全边距。
 * @param preferredLeft 未收敛的左边缘坐标
 * @param menuWidth 弹层宽度
 * @param viewportWidth 视口宽度
 * @param margin 视口安全边距（px），默认 8
 */
export function clampMenuLeft(
  preferredLeft: number,
  menuWidth: number,
  viewportWidth: number,
  margin = 8
): number {
  // 弹层比视口还宽时，右边界会小于左边距，取左边距兜底
  const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin)
  return Math.min(Math.max(preferredLeft, margin), maxLeft)
}
