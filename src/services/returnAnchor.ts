/**
 * 返回锚点：只记「离开列表那一刻网格滚了多远」，回来时原样写回去。
 *
 * 为什么一个数就够：网格里删掉一张卡（看完自动隐藏），后面的整体前移正好一格，
 * 写回同一个 scrollTop，下一张正好站到原卡的位置上——「顺延到下一个」是布局送的结果，
 * 不需要判断它是不是合集，也不需要 scrollIntoView（那会把卡顶到视口上沿，不是原位）。
 *
 * 键里带搜索词：关键词一变，列表就是另一套形态，旧位置写回去只会乱跳，直接判不匹配。
 */

export type AnchorView = 'home' | 'collection'

const anchors = new Map<string, number>()

function anchorKey(view: AnchorView, collectionId: number | null, keyword: string): string {
  // 合集视图按合集 id 分开记：不同合集的长度差一个月亮，位置不能互相借
  return `${view}:${collectionId ?? 0}:${keyword}`
}

/** 离开列表时调用：记下当前滚动量（负数、小数一律归一） */
export function rememberAnchor(
  view: AnchorView,
  collectionId: number | null,
  keyword: string,
  scrollTop: number
): void {
  anchors.set(anchorKey(view, collectionId, keyword), Math.max(0, Math.round(scrollTop)))
}

/** 回到列表时调用：取出并清掉。没有记录、或列表形态已变，一律返回 null（调用方保持默认顶部） */
export function takeAnchor(
  view: AnchorView,
  collectionId: number | null,
  keyword: string
): number | null {
  const key = anchorKey(view, collectionId, keyword)
  const top = anchors.get(key)
  if (top === undefined) return null
  anchors.delete(key)
  return top
}

/** 单测用：清空全部记录 */
export function clearAnchors(): void {
  anchors.clear()
}
