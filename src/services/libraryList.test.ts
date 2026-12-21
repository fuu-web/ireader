import { describe, expect, it } from 'vitest'
import type { Book, Collection } from '../../shared/types'
import {
  compareTitles,
  filterCollectionsByKeyword,
  filterLibraryBySpace,
  matchesKeyword,
  sortBooks,
  sortCollections,
  titleCollator,
} from './libraryList'

/** 构造测试用图书：只关心排序相关字段，其余取最小默认值 */
function book(overrides: Partial<Book> & Pick<Book, 'id' | 'title'>): Book {
  return {
    filePath: `C:/books/${overrides.id}.cbz`,
    format: 'cbz',
    fileSize: 0,
    totalPages: 10,
    coverUrl: null,
    addedAt: 0,
    lastOpenedAt: null,
    collectionId: null,
    spaceId: null,
    author: null,
    series: null,
    volume: null,
    missing: false,
    progress: null,
    ...overrides,
  }
}

function collection(id: number, title: string, createdAt: number, spaceId: number | null = null): Collection {
  return { id, title, createdAt, spaceId }
}

const titles = (list: readonly { title: string }[]) => list.map((item) => item.title)
const ids = (list: readonly { id: number }[]) => list.map((item) => item.id)

describe('sortBooks - 书名', () => {
  const books = [
    book({ id: 1, title: '伽马' }),
    book({ id: 2, title: '阿尔法' }),
    book({ id: 3, title: '贝塔' }),
  ]

  it('升序按中文拼音排列', () => {
    expect(titles(sortBooks(books, 'title', 'asc'))).toEqual(['阿尔法', '贝塔', '伽马'])
  })

  it('降序为升序的逆序', () => {
    expect(titles(sortBooks(books, 'title', 'desc'))).toEqual(['伽马', '贝塔', '阿尔法'])
  })
})

describe('sortBooks - 添加时间', () => {
  const books = [
    book({ id: 1, title: 'A', addedAt: 300 }),
    book({ id: 2, title: 'B', addedAt: 100 }),
    book({ id: 3, title: 'C', addedAt: 200 }),
  ]

  it('升序按添加时间从早到晚', () => {
    expect(ids(sortBooks(books, 'addedAt', 'asc'))).toEqual([2, 3, 1])
  })

  it('降序按添加时间从晚到早', () => {
    expect(ids(sortBooks(books, 'addedAt', 'desc'))).toEqual([1, 3, 2])
  })

  it('排序完全不受最近打开时间影响——这是返回定位能钉住的前提', () => {
    const list = [
      book({ id: 1, title: 'A', addedAt: 300, lastOpenedAt: 100 }),
      book({ id: 2, title: 'B', addedAt: 100, lastOpenedAt: 999999 }),
    ]
    // 无论升序降序，最近打开时间都不参与比较
    expect(ids(sortBooks(list, 'addedAt', 'asc'))).toEqual([2, 1])
    expect(ids(sortBooks(list, 'addedAt', 'desc'))).toEqual([1, 2])
    expect(ids(sortBooks(list, 'title', 'asc'))).toEqual([1, 2])
  })
})

describe('sortCollections - 书名', () => {
  const collections = [collection(1, '伽马', 1), collection(2, '阿尔法', 2)]

  it('升序按中文拼音排列', () => {
    expect(titles(sortCollections(collections, 'title', 'asc'))).toEqual(['阿尔法', '伽马'])
  })

  it('降序为升序的逆序', () => {
    expect(titles(sortCollections(collections, 'title', 'desc'))).toEqual(['伽马', '阿尔法'])
  })
})

describe('sortCollections - 添加时间（创建时间）', () => {
  const collections = [
    collection(1, '合集 A', 300),
    collection(2, '合集 B', 100),
    collection(3, '合集 C', 200),
  ]

  it('升序按创建时间从早到晚', () => {
    expect(ids(sortCollections(collections, 'addedAt', 'asc'))).toEqual([2, 3, 1])
  })

  it('降序按创建时间从晚到早', () => {
    expect(ids(sortCollections(collections, 'addedAt', 'desc'))).toEqual([1, 3, 2])
  })
})

describe('排序不修改入参且同值稳定', () => {
  it('返回新数组，入参顺序不变', () => {
    const books = [
      book({ id: 1, title: 'B', addedAt: 100 }),
      book({ id: 2, title: 'A', addedAt: 100 }),
    ]
    const sorted = sortBooks(books, 'title', 'asc')
    expect(sorted).not.toBe(books)
    expect(ids(sorted)).toEqual([2, 1])
    expect(ids(books)).toEqual([1, 2])
  })

  it('排序键相同时保持入参顺序', () => {
    const books = [
      book({ id: 1, title: 'A', addedAt: 100 }),
      book({ id: 2, title: 'B', addedAt: 100 }),
      book({ id: 3, title: 'C', addedAt: 100 }),
    ]
    expect(ids(sortBooks(books, 'addedAt', 'desc'))).toEqual([1, 2, 3])

    const collections = [collection(1, '甲', 100), collection(2, '乙', 100)]
    expect(ids(sortCollections(collections, 'addedAt', 'asc'))).toEqual([1, 2])
  })

  it('合集排序不修改入参', () => {
    const collections = [collection(1, '乙', 100), collection(2, '甲', 200)]
    const sorted = sortCollections(collections, 'addedAt', 'desc')
    expect(sorted).not.toBe(collections)
    expect(ids(collections)).toEqual([1, 2])
  })
})

describe('compareTitles / titleCollator', () => {
  it('按传入语言比较书名', () => {
    expect(compareTitles('a', 'b', 'en')).toBeLessThan(0)
    expect(compareTitles('b', 'a', 'en')).toBeGreaterThan(0)
    expect(compareTitles('Same', 'Same', 'ja')).toBe(0)
  })

  it('同语言复用排序器实例，不同语言各自独立', () => {
    expect(titleCollator('en')).toBe(titleCollator('en'))
    expect(titleCollator('en')).not.toBe(titleCollator('ja'))
  })
})

describe('sortBooks / sortCollections - 按界面语言排序', () => {
  it('英文界面按字母序排列且升降序对称', () => {
    const books = [
      book({ id: 1, title: 'charlie' }),
      book({ id: 2, title: 'alpha' }),
      book({ id: 3, title: 'bravo' }),
    ]
    expect(titles(sortBooks(books, 'title', 'asc', 'en'))).toEqual(['alpha', 'bravo', 'charlie'])
    expect(titles(sortBooks(books, 'title', 'desc', 'en'))).toEqual([
      'charlie',
      'bravo',
      'alpha',
    ])
  })

  it('日文界面按假名序排列', () => {
    const books = [
      book({ id: 1, title: 'さくら' }),
      book({ id: 2, title: 'あさ' }),
      book({ id: 3, title: 'かき' }),
    ]
    expect(titles(sortBooks(books, 'title', 'asc', 'ja'))).toEqual(['あさ', 'かき', 'さくら'])
  })

  it('合集排序同样使用传入语言', () => {
    const collections = [
      collection(1, 'beta', 1),
      collection(2, 'alpha', 2),
      collection(3, 'Gamma', 3),
    ]
    expect(titles(sortCollections(collections, 'title', 'asc', 'en'))).toEqual([
      'alpha',
      'beta',
      'Gamma',
    ])
  })

  it('不传语言时保持中文默认行为', () => {
    const books = [book({ id: 1, title: '贝塔' }), book({ id: 2, title: '阿尔法' })]
    expect(titles(sortBooks(books, 'title', 'asc'))).toEqual(['阿尔法', '贝塔'])
  })
})

describe('filterCollectionsByKeyword', () => {
  const collections = [collection(1, '我的收藏', 0), collection(2, '其他合集', 0)]
  const books = [
    book({ id: 1, title: '海贼王', collectionId: 1 }),
    book({ id: 2, title: '火影忍者', collectionId: 2 }),
    book({ id: 3, title: '未分组书', collectionId: null }),
  ]

  it('合集标题命中时保留', () => {
    expect(ids(filterCollectionsByKeyword(collections, books, '收藏'))).toEqual([1])
  })

  it('集内书名命中时保留所属合集', () => {
    expect(ids(filterCollectionsByKeyword(collections, books, '海贼'))).toEqual([1])
    expect(ids(filterCollectionsByKeyword(collections, books, '火影'))).toEqual([2])
  })

  it('集内书的作者 / 系列名命中时也保留所属合集（与书库搜索同口径）', () => {
    const withMeta = [
      book({ id: 10, title: '海贼王', collectionId: 1, author: '尾田荣一郎', series: 'ONE PIECE' }),
      book({ id: 11, title: '火影忍者', collectionId: 2, author: '岸本齐史', series: 'NARUTO' }),
    ]
    expect(ids(filterCollectionsByKeyword(collections, withMeta, '尾田'))).toEqual([1])
    expect(ids(filterCollectionsByKeyword(collections, withMeta, 'naruto'))).toEqual([2])
    // 只命中的是组内书时，合集仍应保留入口；未命中组的书不会误留
    expect(ids(filterCollectionsByKeyword(collections, withMeta, '不存在的词'))).toEqual([])
  })

  it('空关键字或纯空格时返回全部合集', () => {
    expect(ids(filterCollectionsByKeyword(collections, books, ''))).toEqual([1, 2])
    expect(ids(filterCollectionsByKeyword(collections, books, '   '))).toEqual([1, 2])
  })

  it('关键字大小写不敏感且忽略首尾空格', () => {
    const list = [collection(1, 'One Piece 合集', 0), collection(2, '火影', 0)]
    expect(ids(filterCollectionsByKeyword(list, [], ' one '))).toEqual([1])
  })

  it('返回新数组，不修改入参', () => {
    const result = filterCollectionsByKeyword(collections, books, '')
    expect(result).not.toBe(collections)
    expect(ids(collections)).toEqual([1, 2])
  })
})

describe('matchesKeyword - 书库搜索统一口径', () => {
  const item = book({
    id: 1,
    title: 'ONE PIECE 海贼王',
    author: '尾田荣一郎',
    series: 'ONE PIECE',
  })

  it('标题 / 作者 / 系列名统一大小写不敏感匹配', () => {
    expect(matchesKeyword(item, '海贼')).toBe(true)
    expect(matchesKeyword(item, '尾田')).toBe(true)
    expect(matchesKeyword(item, '  one piece  ')).toBe(true)
    expect(matchesKeyword(item, 'naruto')).toBe(false)
  })

  it('空关键字视为命中（调用方只在非空搜索时使用）', () => {
    expect(matchesKeyword(item, '')).toBe(true)
    expect(matchesKeyword(item, '   ')).toBe(true)
  })
})

describe('filterLibraryBySpace - 空间范围筛选', () => {
  const collections = [
    collection(1, '空间 1 的合集', 1, 1),
    collection(2, '未分空间合集', 2, null),
    collection(3, '空间 2 的合集', 3, 2),
  ]
  const books = [
    book({ id: 10, title: '空间1独立书', spaceId: 1 }),
    book({ id: 11, title: '空间2独立书', spaceId: 2 }),
    book({ id: 12, title: '未归属独立书', spaceId: null }),
    // 合集成员：自身 spaceId 恒为 null，可见性跟随所属合集
    book({ id: 20, title: '合集1成员', collectionId: 1, spaceId: null }),
    book({ id: 21, title: '合集2成员', collectionId: 2, spaceId: null }),
    book({ id: 22, title: '合集3成员', collectionId: 3, spaceId: null }),
    // 脏数据：成员误带直接 spaceId 也必须跟随合集，不能因此漏进别的空间
    book({ id: 23, title: '合集2成员脏归属', collectionId: 2, spaceId: 1 }),
  ]

  it('null = 全部文件：返回全量副本', () => {
    const result = filterLibraryBySpace(books, collections, null)
    expect(ids(result.books)).toEqual(ids(books))
    expect(ids(result.collections)).toEqual(ids(collections))
    expect(result.books).not.toBe(books)
  })

  it('自定义空间只含自己的合集、独立文件及合集成员', () => {
    const s1 = filterLibraryBySpace(books, collections, 1)
    expect(ids(s1.collections)).toEqual([1])
    expect(ids(s1.books)).toEqual([10, 20])
    const s2 = filterLibraryBySpace(books, collections, 2)
    expect(ids(s2.collections)).toEqual([3])
    expect(ids(s2.books)).toEqual([11, 22])
  })

  it('空空间返回空结果', () => {
    const empty = filterLibraryBySpace(books, collections, 99)
    expect(empty.books).toEqual([])
    expect(empty.collections).toEqual([])
  })

  it('合集重新分配空间后，成员即时跟随', () => {
    const reassigned = collections.map((c) => (c.id === 1 ? { ...c, spaceId: 2 } : c))
    const s1 = filterLibraryBySpace(books, reassigned, 1)
    const s2 = filterLibraryBySpace(books, reassigned, 2)
    expect(s1.collections).toEqual([])
    expect(ids(s1.books)).toEqual([10])
    expect(ids(s2.collections)).toEqual([1, 3])
    expect(ids(s2.books)).toEqual([11, 20, 22])
  })
})
