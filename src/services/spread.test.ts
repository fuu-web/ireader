import { describe, expect, it } from 'vitest'
import { buildSpreads, findSpreadIndexByPage, toDisplayOrder } from './spread'

describe('buildSpreads - single 模式', () => {
  it('每组 1 页', () => {
    const spreads = buildSpreads(5, { mode: 'single', direction: 'rtl', coverSinglePage: true })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2], [3], [4], [5]])
  })
})

describe('buildSpreads - double 模式 + 封面单独成页', () => {
  it('[1] [2,3] [4,5]', () => {
    const spreads = buildSpreads(5, { mode: 'double', direction: 'rtl', coverSinglePage: true })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2, 3], [4, 5]])
  })

  it('奇数总页数末组落单', () => {
    const spreads = buildSpreads(6, { mode: 'double', direction: 'rtl', coverSinglePage: true })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2, 3], [4, 5], [6]])
  })
})

describe('buildSpreads - double 模式 + 封面不单独', () => {
  it('[1,2] [3,4] [5,6]', () => {
    const spreads = buildSpreads(6, { mode: 'double', direction: 'rtl', coverSinglePage: false })
    expect(spreads.map((s) => s.pages)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ])
  })
})

describe('toDisplayOrder - 阅读方向镜像', () => {
  it('LTR（韩漫）：第 1 页在左、第 2 页在右', () => {
    expect(toDisplayOrder([2, 3], 'ltr')).toEqual([2, 3])
  })

  it('RTL（日漫）：第 1 页在右、第 2 页在左，组 [2,3] 显示为左 3 右 2', () => {
    expect(toDisplayOrder([2, 3], 'rtl')).toEqual([3, 2])
  })

  it('单页页组方向不影响顺序', () => {
    expect(toDisplayOrder([1], 'rtl')).toEqual([1])
  })

  it('TTB（条漫）默认：行内左→右，不反转', () => {
    expect(toDisplayOrder([2, 3], 'ttb')).toEqual([2, 3])
    expect(toDisplayOrder([2, 3], 'ttb', 'ltr')).toEqual([2, 3])
  })

  it('TTB 从右→左切入：行内镜像为右→左', () => {
    expect(toDisplayOrder([2, 3], 'ttb', 'rtl')).toEqual([3, 2])
  })

  it('横向方向不受 rowOrder 影响', () => {
    expect(toDisplayOrder([2, 3], 'ltr', 'rtl')).toEqual([2, 3])
  })
})

describe('buildSpreads - ttb 纵向', () => {
  it('双页模式：行内升序且封面单独成行', () => {
    const spreads = buildSpreads(5, { mode: 'double', direction: 'ttb', coverSinglePage: true })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2, 3], [4, 5]])
    expect(spreads.map((s) => s.displayOrder)).toEqual([[1], [2, 3], [4, 5]])
  })

  it('单页模式：每组一页，顺序升序', () => {
    const spreads = buildSpreads(3, { mode: 'single', direction: 'ttb', coverSinglePage: true })
    expect(spreads.map((s) => s.displayOrder)).toEqual([[1], [2], [3]])
  })

  it('rowOrder=rtl（从右→左切入）：行内镜像，firstPage 仍取组内首页', () => {
    const spreads = buildSpreads(5, {
      mode: 'double',
      direction: 'ttb',
      coverSinglePage: true,
      rowOrder: 'rtl',
    })
    expect(spreads.map((s) => s.firstPage)).toEqual([1, 2, 4])
    expect(spreads.map((s) => s.displayOrder)).toEqual([[1], [3, 2], [5, 4]])
  })
})

describe('findSpreadIndexByPage', () => {
  it('能定位到包含该页码的页组', () => {
    const spreads = buildSpreads(6, { mode: 'double', direction: 'rtl', coverSinglePage: true })
    expect(findSpreadIndexByPage(spreads, 5)).toBe(2) // [4,5] 的索引
  })

  it('页码不存在时回退到 0', () => {
    const spreads = buildSpreads(6, { mode: 'double', direction: 'rtl', coverSinglePage: true })
    expect(findSpreadIndexByPage(spreads, 999)).toBe(0)
  })
})

describe('buildSpreads - forceSinglePages（智能切换用）', () => {
  it('被强制的页独占一组，其余页仍两两并排', () => {
    const spreads = buildSpreads(8, {
      mode: 'double',
      direction: 'ltr',
      coverSinglePage: false,
      forceSinglePages: new Set([3, 4]),
    })
    expect(spreads.map((s) => s.pages)).toEqual([[1, 2], [3], [4], [5, 6], [7, 8]])
  })

  it('下一页被强制时本组也不并排，避免跨页组横跨段边界', () => {
    const spreads = buildSpreads(6, {
      mode: 'double',
      direction: 'ltr',
      coverSinglePage: false,
      forceSinglePages: new Set([6]),
    })
    expect(spreads.map((s) => s.pages)).toEqual([[1, 2], [3, 4], [5], [6]])
  })

  it('封面单独成页与强制单页可叠加', () => {
    const spreads = buildSpreads(5, {
      mode: 'double',
      direction: 'ltr',
      coverSinglePage: true,
      forceSinglePages: new Set([2]),
    })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2], [3, 4], [5]])
  })

  it('single 模式下强制集合不影响结果', () => {
    const spreads = buildSpreads(4, {
      mode: 'single',
      direction: 'ltr',
      coverSinglePage: false,
      forceSinglePages: new Set([2, 3]),
    })
    expect(spreads.map((s) => s.pages)).toEqual([[1], [2], [3], [4]])
  })

  it('不传时行为与旧版一致', () => {
    const spreads = buildSpreads(6, { mode: 'double', direction: 'ltr', coverSinglePage: false })
    expect(spreads.map((s) => s.pages)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ])
  })
})
