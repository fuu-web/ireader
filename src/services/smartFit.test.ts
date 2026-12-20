import { describe, expect, it } from 'vitest'
import { SMART_LONG_PAGE_RATIO } from './pageSize'
import { isLongPage, planSmartPair, type FitBox } from './smartFit'

const box = { width: 1264, height: 761 }

/** 把某页放进 fitBox 里 contain 后的实际显示尺寸 */
function contained(size: { width: number; height: number }, fitBox: FitBox) {
  const scale = Math.min(fitBox.width / size.width, fitBox.height / size.height)
  return { width: size.width * scale, height: size.height * scale }
}

describe('isLongPage', () => {
  it('阈值与设计文档一致（h/w ≥ 8）', () => {
    expect(SMART_LONG_PAGE_RATIO).toBe(8)
    expect(isLongPage({ width: 800, height: 6400 })).toBe(true)
    expect(isLongPage({ width: 800, height: 6399 })).toBe(false)
  })

  it('宽度为 0 的脏数据不算长页（避免除零）', () => {
    expect(isLongPage({ width: 0, height: 1000 })).toBe(false)
  })
})

describe('planSmartPair - 双页各页独立半屏盒 contain', () => {
  it('同级竖版两页：各自顶满高度，宽度按各自长宽比，互不拖累', () => {
    const sizes = [
      { width: 1280, height: 1842 },
      { width: 1280, height: 1792 },
    ]
    const plan = planSmartPair(sizes, box)
    expect(plan.degraded).toBe(false)
    expect(plan.targets).toEqual([
      { fitBox: { width: 632, height: 761 } },
      { fitBox: { width: 632, height: 761 } },
    ])
    const [a, b] = sizes.map((s, i) =>
      contained(s, (plan.targets[i] as { fitBox: FitBox }).fitBox)
    )
    // 两页都顶满高度（不再出现较矮页上下黑边）
    expect(a.height).toBeCloseTo(761, 5)
    expect(b.height).toBeCloseTo(761, 5)
    // 长宽比不同 → 宽度自然不同；总宽不超过视口宽
    expect(b.width).toBeGreaterThan(a.width)
    expect(a.width + b.width).toBeLessThanOrEqual(box.width)
  })

  it('两页宽度之和天然不超过视口宽（各自不超过半屏盒）', () => {
    const sizes = [
      { width: 2000, height: 1000 },
      { width: 2000, height: 1000 },
    ]
    const plan = planSmartPair(sizes, box)
    expect(plan.degraded).toBe(false)
    const widths = plan.targets
      .map((target, i) => contained(sizes[i], (target as { fitBox: FitBox }).fitBox))
      .map((size) => size.width)
    expect(widths[0]).toBeLessThanOrEqual(632)
    expect(widths[0] + widths[1]).toBeLessThanOrEqual(box.width)
  })

  it('超宽拉页 + 横版页配对：各自以自己的半屏宽度为上限', () => {
    const sizes = [
      { width: 1280, height: 151 },
      { width: 1280, height: 856 },
    ]
    const plan = planSmartPair(sizes, box)
    expect(plan.degraded).toBe(false)
    const a = contained(sizes[0], { width: 632, height: 761 })
    const b = contained(sizes[1], { width: 632, height: 761 })
    expect(a.width).toBeCloseTo(632, 5)
    expect(b.width).toBeCloseTo(632, 5)
  })

  it('竖页与超宽拉页配对：竖页仍顶满高度，不被拉页拖小', () => {
    const sizes = [
      { width: 1280, height: 151 },
      { width: 1280, height: 1842 },
    ]
    const plan = planSmartPair(sizes, box)
    expect(plan.degraded).toBe(false)
    const tall = contained(sizes[1], (plan.targets[1] as { fitBox: FitBox }).fitBox)
    expect(tall.height).toBeCloseTo(761, 5)
    expect(tall.width).toBeLessThanOrEqual(632)
  })

  it('含超长条漫：仅该页退化为适宽（盒宽），邻页照常 contain', () => {
    const plan = planSmartPair(
      [
        { width: 900, height: 1600 },
        { width: 800, height: 20000 },
      ],
      box
    )
    expect(plan.degraded).toBe(true)
    expect(plan.targets[0]).toEqual({ fitBox: { width: 632, height: 761 } })
    expect(plan.targets[1]).toEqual({ targetWidth: 632 })
  })

  it('单页（不配对）：半屏盒宽 = 视口宽，等价于整屏 contain', () => {
    const plan = planSmartPair([{ width: 1050, height: 1520 }], box)
    expect(plan.degraded).toBe(false)
    expect(plan.targets[0]).toEqual({ fitBox: { width: 1264, height: 761 } })
  })

  it('脏尺寸（0 宽）退回适宽，不产生 0 / NaN', () => {
    const plan = planSmartPair(
      [
        { width: 0, height: 0 },
        { width: 0, height: 0 },
      ],
      box
    )
    expect(plan.degraded).toBe(true)
    expect(plan.targets).toEqual([{ targetWidth: 632 }, { targetWidth: 632 }])
  })

  it('空列表不抛错', () => {
    expect(planSmartPair([], box)).toEqual({ targets: [], degraded: false })
  })
})
