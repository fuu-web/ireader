// 文库列表的过滤与排序纯函数：主页合集卡与图书卡共用同一套排序偏好
// 书名排序按当前界面语言取 collation，切语言即换拼音 / 字母序

import type { AppLocale, Book, Collection, SortBy, SortOrder } from '../../shared/types'

/** 界面语言 → 书名排序器（Intl.Collator 构造有开销，按语言缓存复用） */
const collators = new Map<AppLocale, Intl.Collator>()

/** 取（或创建）指定语言的书名排序器 */
export function titleCollator(locale: AppLocale): Intl.Collator {
  let c = collators.get(locale)
  if (!c) {
    // 仅切换 collation，不引入 numeric，保持现有书名排序语义
    c = new Intl.Collator(locale)
    collators.set(locale, c)
  }
  return c
}

/** 按界面语言比较两个书名（排序与选封面等场景共用） */
export function compareTitles(a: string, b: string, locale: AppLocale): number {
  return titleCollator(locale).compare(a, b)
}

/** 单本书是否命中关键字（标题 / 作者 / 系列名，均忽略大小写与首尾空格） */
export function matchesKeyword(
  book: Pick<Book, 'title' | 'author' | 'series'>,
  keyword: string
): boolean {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return true
  return [book.title, book.author ?? '', book.series ?? ''].some((text) =>
    text.toLowerCase().includes(needle)
  )
}

/** 排序比较所需的字段集合（Book 结构天然满足） */
interface SortableItem {
  title: string
  /** 添加时间（书 = addedAt，合集 = createdAt） */
  addedAt: number
}

/**
 * 两个排序键都只看「不会因打开书而变化」的字段（书名 / 添加时间），
 * 所以方向怎么翻都不影响返回定位：翻面是你主动点的，翻完就固定，打开一本书不会动它。
 */
function compareItems(
  a: SortableItem,
  b: SortableItem,
  sortBy: SortBy,
  dir: 1 | -1,
  locale: AppLocale
): number {
  if (sortBy === 'title') return compareTitles(a.title, b.title, locale) * dir
  return (a.addedAt - b.addedAt) * dir
}

/**
 * 图书排序（不修改入参，返回新数组）
 * @param books 待排序图书
 * @param sortBy 排序键
 * @param order 升 / 降序
 * @param locale 书名排序所用语言，缺省中文保持既有行为
 */
export function sortBooks(
  books: readonly Book[],
  sortBy: SortBy,
  order: SortOrder,
  locale: AppLocale = 'zh-CN'
): Book[] {
  const dir = order === 'asc' ? 1 : -1
  return [...books].sort((a, b) => compareItems(a, b, sortBy, dir, locale))
}

/**
 * 合集排序（不修改入参，返回新数组）。合集自身的添加时间取 createdAt。
 * @param collections 待排序合集
 * @param sortBy 排序键
 * @param order 升 / 降序
 * @param locale 书名排序所用语言，缺省中文保持既有行为
 */
export function sortCollections(
  collections: readonly Collection[],
  sortBy: SortBy,
  order: SortOrder,
  locale: AppLocale = 'zh-CN'
): Collection[] {
  const dir = order === 'asc' ? 1 : -1
  return [...collections].sort((a, b) =>
    compareItems(
      { title: a.title, addedAt: a.createdAt },
      { title: b.title, addedAt: b.createdAt },
      sortBy,
      dir,
      locale
    )
  )
}

/**
 * 按空间筛选文库（本地书库移植上游空间规则）：
 * 合集只保留归属于该空间的；书只保留「该空间的独立文件」和「所属合集已在该空间」的成员。
 * 合集成员的空间永远跟随合集，不读书自己的 spaceId。
 * @param spaceId null = 全部文件（不筛选）；'finished' 由 LibraryView 单独派生，不走这里
 */
export function filterLibraryBySpace(
  books: readonly Book[],
  collections: readonly Collection[],
  spaceId: number | null
): { books: Book[]; collections: Collection[] } {
  if (spaceId === null) return { books: [...books], collections: [...collections] }
  const visibleCollections = collections.filter((collection) => collection.spaceId === spaceId)
  const ids = new Set(visibleCollections.map((collection) => collection.id))
  return {
    books: books.filter((book) =>
      book.collectionId === null ? book.spaceId === spaceId : ids.has(book.collectionId)
    ),
    collections: visibleCollections,
  }
}

/**
 * 合集关键字过滤（不修改入参，返回新数组）。
 * 合集标题命中，或集内任意书名命中，即保留该合集——搜索集内书时不丢失入口。
 * @param collections 待过滤合集
 * @param allBooks 全量图书（用于匹配集内书名）
 * @param keyword 关键字；空白时返回全部合集
 */
export function filterCollectionsByKeyword(
  collections: readonly Collection[],
  allBooks: readonly Book[],
  keyword: string
): Collection[] {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return [...collections]
  // 先单遍聚合「有书名命中的合集」，避免每个合集都全量扫描书列表
  const hit = new Set<number>()
  for (const book of allBooks) {
    // 与书库搜索同口径：标题 / 作者 / 系列名命中都要保留所属合集，
    // 否则“搜作者/系列能搜到书，却因合集被过滤掉而整本看不到”。
    if (book.collectionId != null && matchesKeyword(book, kw)) {
      hit.add(book.collectionId)
    }
  }
  return collections.filter((c) => c.title.toLowerCase().includes(kw) || hit.has(c.id))
}
