// 段落切分单测：「住够才走」是这个功能唯一的防抖闸门，所有可能的书型都要钉住行为
// 关键断言不是「切成几段」，而是「短段有没有被正确吸收」——吸收错了就会退化成逐页切换。

import { describe, expect, it } from 'vitest'
import { buildSegments, nextSwitchPage, segmentIndexOf, segmentOf } from './layoutPlan'

const LONG = 5
const SHORT = 1.4

function repeat(value: number, times: number): number[] {
  return Array.from({ length: times }, () => value)
}

describe('buildSegments', () => {
  it('空输入返回空数组', () => {
    expect(buildSegments([])).toEqual([])
  })

  it('全短书只有一段，永远不切换', () => {
    expect(buildSegments(repeat(SHORT, 30))).toEqual([{ start: 1, end: 30, kind: 'short' }])
  })

  it('全长书只有一段，全程纵向滚动', () => {
    expect(buildSegments(repeat(LONG, 12))).toEqual([{ start: 1, end: 12, kind: 'long' }])
  })

  it('前长后短：切成两段，切换点在短图首页', () => {
    const segments = buildSegments([...repeat(LONG, 3), ...repeat(SHORT, 4)])
    expect(segments).toEqual([
      { start: 1, end: 3, kind: 'long' },
      { start: 4, end: 7, kind: 'short' },
    ])
  })

  it('中间夹 1 页长图：被吸收，整本保持短图', () => {
    const segments = buildSegments([...repeat(SHORT, 5), LONG, ...repeat(SHORT, 5)])
    expect(segments).toEqual([{ start: 1, end: 11, kind: 'short' }])
  })

  it('首尾各 2 页短图夹着长图：两个短段都不够长，整本并为纵向', () => {
    const segments = buildSegments([...repeat(SHORT, 2), ...repeat(LONG, 5), ...repeat(SHORT, 2)])
    expect(segments).toEqual([{ start: 1, end: 9, kind: 'long' }])
  })

  it('逐页交替（最坏情况）：每段只有 1 页，最终只剩一段', () => {
    const alternating: number[] = []
    for (let i = 0; i < 10; i++) alternating.push(i % 2 === 0 ? LONG : SHORT)
    const segments = buildSegments(alternating)
    expect(segments).toHaveLength(1)
    expect(segments[0]).toMatchObject({ start: 1, end: alternating.length })
  })

  it('三段都够长时原样保留', () => {
    const segments = buildSegments([
      ...repeat(SHORT, 4),
      ...repeat(LONG, 3),
      ...repeat(SHORT, 4),
    ])
    expect(segments).toEqual([
      { start: 1, end: 4, kind: 'short' },
      { start: 5, end: 7, kind: 'long' },
      { start: 8, end: 11, kind: 'short' },
    ])
  })

  it('尺寸未知（0）按兜底比例当普通页', () => {
    expect(buildSegments(repeat(0, 6))).toEqual([{ start: 1, end: 6, kind: 'short' }])
  })

  it('段长正好等于阈值时保留（3 页即可成段）', () => {
    const segments = buildSegments([...repeat(SHORT, 6), ...repeat(LONG, 3)])
    expect(segments).toHaveLength(2)
    expect(segments[1]).toEqual({ start: 7, end: 9, kind: 'long' })
  })
})

describe('segmentOf / segmentIndexOf', () => {
  const segments = [
    { start: 1, end: 4, kind: 'short' as const },
    { start: 5, end: 9, kind: 'long' as const },
  ]

  it('定位所在段', () => {
    expect(segmentOf(segments, 1)?.kind).toBe('short')
    expect(segmentOf(segments, 4)?.kind).toBe('short')
    expect(segmentOf(segments, 5)?.kind).toBe('long')
    expect(segmentOf(segments, 9)?.kind).toBe('long')
  })

  it('越界夹到首末段，空分段返回 null / -1', () => {
    expect(segmentOf(segments, 0)?.kind).toBe('short')
    expect(segmentOf(segments, 999)?.kind).toBe('long')
    expect(segmentOf([], 3)).toBeNull()
    expect(segmentIndexOf([], 3)).toBe(-1)
  })
})

describe('nextSwitchPage', () => {
  const segments = [
    { start: 1, end: 4, kind: 'short' as const },
    { start: 5, end: 9, kind: 'long' as const },
  ]

  it('返回下一个段首页，用于提前预加载', () => {
    expect(nextSwitchPage(segments, 1)).toBe(5)
    expect(nextSwitchPage(segments, 4)).toBe(5)
  })

  it('末段没有下一个切换点', () => {
    expect(nextSwitchPage(segments, 5)).toBeNull()
    expect(nextSwitchPage(segments, 9)).toBeNull()
    expect(nextSwitchPage([], 1)).toBeNull()
  })
})
