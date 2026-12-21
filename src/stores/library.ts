import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type {
  Book,
  Collection,
  SortBy,
  SortOrder,
  Space,
  SpaceBatchAssignment,
  SpaceSelection,
} from '../../shared/types'
import { ipc } from '../services/ipc'
import { appLocale } from '../i18n'
import {
  filterCollectionsByKeyword,
  filterLibraryBySpace,
  matchesKeyword,
  sortBooks,
  sortCollections,
} from '../services/libraryList'

const SORT_PREF_KEY = 'ireader.sort'
const ACTIVE_SPACE_KEY = 'ireader.activeSpaceId'
const SORT_BY_VALUES: SortBy[] = ['addedAt', 'title']

/** 从 localStorage 恢复上次排序设置（损坏 / 旧值一律回退默认） */
function loadSortPref(): { sortBy: SortBy; sortOrder: SortOrder } {
  try {
    const raw = localStorage.getItem(SORT_PREF_KEY)
    if (raw) {
      const p = JSON.parse(raw) as { sortBy?: SortBy; sortOrder?: SortOrder }
      return {
        sortBy: SORT_BY_VALUES.includes(p.sortBy as SortBy) ? (p.sortBy as SortBy) : 'addedAt',
        sortOrder: p.sortOrder === 'asc' ? 'asc' : 'desc',
      }
    }
  } catch {
    // 解析失败回退默认
  }
  return { sortBy: 'addedAt', sortOrder: 'desc' }
}

/** 恢复上次选中的空间；数字是否存在由首次文库刷新校验，「已看完」是否可用由设置开关决定 */
function loadActiveSpaceId(): SpaceSelection {
  try {
    const raw = localStorage.getItem(ACTIVE_SPACE_KEY)
    if (raw === 'finished') return 'finished'
    if (raw) {
      const id = Number(raw)
      if (Number.isSafeInteger(id) && id > 0) return id
    }
  } catch {
    // 读取失败回到「全部文件」
  }
  return null
}

export const useLibraryStore = defineStore('library', () => {
  const books = ref<Book[]>([])
  const collections = ref<Collection[]>([])
  const spaces = ref<Space[]>([])
  const activeSpaceId = ref<SpaceSelection>(loadActiveSpaceId())
  const keyword = ref('')
  const sortPref = loadSortPref()
  const sortBy = ref<SortBy>(sortPref.sortBy)
  const sortOrder = ref<SortOrder>(sortPref.sortOrder)
  const loading = ref(false)
  let refreshSequence = 0
  let pendingForeground = 0
  let unsubscribe: (() => void) | null = null

  // 切换后立即保存，避免选中后马上关窗口丢失；null 直接移除键
  watch(
    activeSpaceId,
    (id) => {
      try {
        if (id === null) localStorage.removeItem(ACTIVE_SPACE_KEY)
        else localStorage.setItem(ACTIVE_SPACE_KEY, String(id))
      } catch {
        // 写入失败只影响下次恢复，本次会话照常
      }
    },
    { flush: 'sync' }
  )

  // 排序设置变化时持久化，下次启动恢复（v-model 直改 store ref 也走这里）
  watch([sortBy, sortOrder], () => {
    try {
      localStorage.setItem(
        SORT_PREF_KEY,
        JSON.stringify({ sortBy: sortBy.value, sortOrder: sortOrder.value })
      )
    } catch {
      // 写入失败不影响功能
    }
  })

  /** 当前自定义空间范围（「全部文件」/「已看完」返回全库，后者由视图按进度派生） */
  const spaceLibrary = computed(() => {
    const id = activeSpaceId.value
    if (typeof id !== 'number') return { books: books.value, collections: collections.value }
    return filterLibraryBySpace(books.value, collections.value, id)
  })

  const filteredBooks = computed(() => {
    const kw = keyword.value.trim().toLowerCase()
    // 搜索命中标题 / 作者 / 系列名：只看标题时，同一个系列的十几卷必须靠卷号逐个找
    const list = kw
      ? spaceLibrary.value.books.filter((b) => matchesKeyword(b, kw))
      : spaceLibrary.value.books
    // 传界面语言：切语言时 computed 自动重排为对应 collation
    return sortBooks(list, sortBy.value, sortOrder.value, appLocale.value)
  })

  /** 主页合集卡：关键字命中合集名或集内书名时保留，并按当前排序偏好排列 */
  const sortedCollections = computed(() =>
    sortCollections(
      filterCollectionsByKeyword(spaceLibrary.value.collections, spaceLibrary.value.books, keyword.value),
      sortBy.value,
      sortOrder.value,
      appLocale.value
    )
  )

  /** silent=true 时不触发整页 loading（用于后台事件驱动的刷新） */
  async function refresh(options: { silent?: boolean } = {}) {
    const sequence = ++refreshSequence
    if (!options.silent) {
      pendingForeground++
      loading.value = true
    }
    try {
      const [nextBooks, nextCollections, nextSpaces] = await Promise.all([
        ipc.library.list(),
        ipc.collection.list(),
        ipc.space.list(),
      ])
      // 并发刷新只让最新一次落地，避免旧响应把新数据覆盖回去
      if (sequence !== refreshSequence) return
      books.value = nextBooks
      collections.value = nextCollections
      spaces.value = nextSpaces
      // 选中空间被删除 → 回退「全部文件」
      if (
        typeof activeSpaceId.value === 'number' &&
        !nextSpaces.some((space) => space.id === activeSpaceId.value)
      ) {
        activeSpaceId.value = null
      }
    } finally {
      if (!options.silent) loading.value = --pendingForeground > 0
    }
  }

  // —— 空间 ——
  async function createSpace(title: string) {
    const created = await ipc.space.create(title)
    await refresh({ silent: true })
    return created
  }

  async function renameSpace(id: number, title: string) {
    const updated = await ipc.space.rename(id, title)
    await refresh({ silent: true })
    return updated
  }

  async function removeSpace(id: number) {
    await ipc.space.remove(id)
    if (activeSpaceId.value === id) activeSpaceId.value = null
    await refresh({ silent: true })
  }

  async function assignSpaces(assignment: SpaceBatchAssignment) {
    await ipc.space.assignMany(assignment)
    await refresh({ silent: true })
  }

  // —— 合集 ——
  async function createCollection(title: string, spaceId?: number | null): Promise<Collection> {
    // 未显式指定时归入当前空间（「全部文件」/「已看完」下不挂空间）
    const target =
      spaceId !== undefined
        ? spaceId
        : typeof activeSpaceId.value === 'number'
          ? activeSpaceId.value
          : null
    const created = await ipc.collection.create(title, target)
    collections.value = [created, ...collections.value]
    return created
  }

  /** 重命名合集：只 patch 命中的标题，保留对象既有字段（collection:list 返回 DB 行，整条替换会丢结构） */
  async function renameCollection(id: number, title: string) {
    const updated = await ipc.collection.rename(id, title)
    collections.value = collections.value.map((c) =>
      c.id === id ? { ...c, title: updated.title } : c
    )
  }

  /** 解散合集：成员书回到未分组并继承合集空间，统一从主进程重新取一次快照 */
  async function dissolveCollection(id: number) {
    await ipc.collection.remove(id)
    await refresh({ silent: true })
  }

  /** 移动书至合集（collectionId = null 移回未分组）；归属随动由主进程事务完成，这里拉最新快照 */
  async function moveToCollection(bookIds: number[], collectionId: number | null) {
    await ipc.library.moveToCollection(bookIds, collectionId)
    await refresh({ silent: true })
  }

  async function importPaths(
    paths: string[],
    collectionId?: number | null,
    spaceId?: number | null
  ) {
    const result = await ipc.library.import(paths, collectionId, spaceId)
    await refresh()
    return result
  }

  async function remove(bookId: number, deleteFile = false) {
    await ipc.library.remove(bookId, deleteFile)
    books.value = books.value.filter((b) => b.id !== bookId)
  }

  /**
   * 批量移除：本地只做集合过滤；library:changed 仍会驱动其他视图 silent refresh。
   * @returns 实际移除的书 id（部分书可能已被别处删除）
   */
  async function removeMany(bookIds: number[], deleteFile = false): Promise<number[]> {
    const { removed } = await ipc.library.removeMany(bookIds, deleteFile)
    const idSet = new Set(removed)
    books.value = books.value.filter((b) => !idSet.has(b.id))
    return removed
  }

  async function rename(bookId: number, title: string) {
    const updated = await ipc.library.rename(bookId, title)
    const idx = books.value.findIndex((b) => b.id === bookId)
    if (idx !== -1) books.value[idx] = updated
  }

  async function relink(bookId: number, newPath: string) {
    const updated = await ipc.library.relink(bookId, newPath)
    const idx = books.value.findIndex((b) => b.id === bookId)
    if (idx !== -1) books.value[idx] = updated
  }

  /**
   * 背景事件合并窗口：coverReady 每生成一张封面就发一次，
   * 首次导入几百本时逐条全量刷新 = 几百次「全库重查 + 全组件重渲染」，
   * 主进程与渲染层互相挤兑。300ms 内的多条合并成一次 silent refresh。
   */
  let coalesceTimer: ReturnType<typeof setTimeout> | null = null
  function scheduleCoalescedRefresh() {
    if (coalesceTimer) return
    coalesceTimer = setTimeout(() => {
      coalesceTimer = null
      void refresh({ silent: true })
    }, 300)
  }

  /**
   * 订阅 library:changed。整个应用只有 App.vue 持有这一个订阅（应用级生命周期）；
   * 页面级组件不要调用 unsubscribeChanges()，否则会把其它页面（尤其是 KeepAlive 的文库页）
   * 的监听一起摘掉。函数本身保持幂等，供启动和意外重挂载兜底。
   */
  function subscribeChanges() {
    if (unsubscribe) return
    unsubscribe = ipc.library.onChanged((payload) => {
      // 结构变化（增 / 删 / 改名移动更新 / 空间归属）立即刷新，保证列表与空间归属即时一致
      if (
        payload.type === 'added' ||
        payload.type === 'removed' ||
        payload.type === 'updated' ||
        payload.type === 'spaceChanged'
      ) {
        void refresh({ silent: true })
        return
      }
      // 封面就绪：直接把这张封面补到对应书卡上，立刻可见。
      // 不再只靠 300ms 合并全量刷新——导入几百本时封面逐张就绪，全量刷新互相挤兑、
      // 旧快照还可能把刚补上的封面盖回去，表现就是「封面迟迟不出来，下次导入才显示」。
      if (payload.type === 'coverReady') {
        const covers = payload.covers
        if (covers && covers.length) {
          // 作废可能在途的旧快照刷新，避免它落地时把刚补上的封面又盖回 null
          refreshSequence++
          const byId = new Map(covers.map((c) => [c.id, c]))
          books.value = books.value.map((b) => {
            const c = byId.get(b.id)
            if (!c) return b
            return { ...b, coverUrl: c.coverUrl, totalPages: c.totalPages || b.totalPages }
          })
          // 封面落库只改 cover_path / total_pages，已由本次 patch 覆盖，无需再做全量刷新
          return
        }
      }
      scheduleCoalescedRefresh()
    })
  }

  /** 仅由 App.vue 在应用卸载时调用；不要从页面 onUnmounted 里调用 */
  function unsubscribeChanges() {
    unsubscribe?.()
    unsubscribe = null
    if (coalesceTimer) {
      clearTimeout(coalesceTimer)
      coalesceTimer = null
    }
  }

  return {
    books,
    collections,
    spaces,
    activeSpaceId,
    keyword,
    sortBy,
    sortOrder,
    loading,
    spaceLibrary,
    filteredBooks,
    sortedCollections,
    refresh,
    createSpace,
    renameSpace,
    removeSpace,
    assignSpaces,
    importPaths,
    remove,
    removeMany,
    rename,
    relink,
    createCollection,
    renameCollection,
    dissolveCollection,
    moveToCollection,
    subscribeChanges,
    unsubscribeChanges,
  }
})
