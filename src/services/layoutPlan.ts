// 段落切分（纯函数）：把逐页页型压成「长图段 / 普通段」，并给出切换点
// 核心规则「住够才走」：同类连续页数不足 MIN_SEGMENT_PAGES 的段落并入较长的邻居，
// 反复吸收直到每段都够长。这一层是防止「长一页短一页」的书把视图切来切去的关键，
// 单页判型（pageKind）故意不做滞回，全部交给这里。
// 对应设计文档 specs/20261118-智能阅读方向自动切换-任务清单.md R2 / T05

import { classifyPages, type PageKind } from './pageKind'

/** 一段至少多少页才值得为它切换视图；低于此值的段落并入邻居 */
export const MIN_SEGMENT_PAGES = 3

/** 页码为 1 基、含端点 */
export interface Segment {
  start: number
  end: number
  kind: PageKind
}

/** 按连续同类分组（1 基） */
function groupRuns(kinds: readonly PageKind[]): Segment[] {
  const runs: Segment[] = []
  kinds.forEach((kind, index) => {
    const last = runs[runs.length - 1]
    if (last && last.kind === kind) last.end = index + 1
    else runs.push({ start: index + 1, end: index + 1, kind })
  })
  return runs
}

function lengthOf(segment: Segment): number {
  return segment.end - segment.start + 1
}

/**
 * 吸收最短的不足段：与较长的邻居合并（等长时并给左边）。
 * 每轮只处理第一个不足段并重新分组，保证相邻同类段能正确连成一段。
 * 循环上限取页型长度，纯防御：正常输入下轮数远小于此。
 */
function absorbShortRuns(runs: Segment[], minRun: number): Segment[] {
  let current = runs
  // 每轮至少减少一段，理论上限就是段数本身；用常数（曾经是 1024）会在长书上提前收工，
  // 留下本该被吸收的 1 页段——而「不留短段」正是这个函数的全部职责
  let guard = current.length
  while (current.length > 1 && guard-- > 0) {
    const index = current.findIndex((segment) => lengthOf(segment) < minRun)
    if (index < 0) break

    // 首段只有右邻可并，末段只有左邻；中间段并给较长的邻居（等长并左）
    const target =
      index === 0
        ? 1
        : index === current.length - 1
          ? index - 1
          : lengthOf(current[index - 1]) >= lengthOf(current[index + 1])
            ? index - 1
            : index + 1

    const merged = { ...current[target] }
    const other = current[index]
    merged.start = Math.min(merged.start, other.start)
    merged.end = Math.max(merged.end, other.end)

    const rest = current.filter((_, i) => i !== index && i !== target)
    rest.push(merged)
    rest.sort((a, b) => a.start - b.start)

    // 合并后相邻同类段连成一段，避免「A长 B短 A长」吸收后仍留两段 A
    const regrouped: Segment[] = []
    for (const segment of rest) {
      const last = regrouped[regrouped.length - 1]
      if (last && last.kind === segment.kind) last.end = segment.end
      else regrouped.push({ ...segment })
    }
    current = regrouped
  }
  return current
}

/**
 * 整本分段。空输入返回空数组；全同类返回单段（页面永远不需要切换）。
 * @param ratios 每页高宽比，0 表示未知
 * @param minRun 最短段长（页），默认 MIN_SEGMENT_PAGES
 */
export function buildSegments(
  ratios: readonly number[],
  minRun: number = MIN_SEGMENT_PAGES
): Segment[] {
  if (ratios.length === 0) return []
  const runs = groupRuns(classifyPages(ratios))
  if (runs.length <= 1) return runs
  const safeMin = Math.max(1, Math.floor(minRun))
  return absorbShortRuns(runs, safeMin)
}

/** 页所在段的下标；page 越界时夹到首/末段，空分段返回 -1 */
export function segmentIndexOf(segments: readonly Segment[], page: number): number {
  if (segments.length === 0) return -1
  const target = Number.isFinite(page) ? page : 1
  for (let i = 0; i < segments.length; i++) {
    if (target <= segments[i].end) return i
  }
  return segments.length - 1
}

/** 页所在段；空分段返回 null */
export function segmentOf(segments: readonly Segment[], page: number): Segment | null {
  const index = segmentIndexOf(segments, page)
  return index < 0 ? null : segments[index]
}

/**
 * 下一个切换点（下一页起始页号）：用于「提前 N 页预加载目标视图」。
 * 当前已在末段或空分段返回 null。
 */
export function nextSwitchPage(segments: readonly Segment[], page: number): number | null {
  const index = segmentIndexOf(segments, page)
  if (index < 0 || index >= segments.length - 1) return null
  return segments[index + 1].start
}
