<template>
  <div
    ref="shellEl"
    class="library-shell"
    :class="{
      'spaces-open': shellOpen && activeCollectionId === null,
      'space-opening': animPhase === 'opening' && activeCollectionId === null,
      'space-closing': animPhase === 'closing',
      'space-animating': spaceAnimating,
      'space-fading-out': contentFx === 'out',
      'space-fading-in': contentFx === 'in',
      'space-vt': vtActive,
    }"
    @animationend="onShellAnimationEnd"
  >
    <!-- 空间侧栏：圆按钮展开后从左侧占宽滑出，网格随之右移重排 -->
    <div class="sidebar-slot" :inert="!sidebarVisible">
      <SpaceSidebar
        v-if="!activeCollection"
        :spaces="library.spaces"
        :active-id="library.activeSpaceId"
        :show-finished="hideFinishedOn"
        @close="setSpacesOpen(false)"
        @select="selectSpace"
      />
    </div>
    <div
      class="library-view"
      :style="{ '--sbw': scrollbarWidth + 'px' }"
    >
    <!-- 合集视图头部：返回 / 标题 / 数量 / 导入 / 从主页添加 / 重命名 / 解散 -->
    <header v-if="activeCollection" class="collection-head">
      <button class="ghost" @click="backHome">{{ t('common.back') }}</button>
      <div class="collection-head-info">
        <h1 class="collection-title">{{ displayTitle(activeCollection.title) }}</h1>
        <span class="collection-meta">
          {{ tp('library.collection.meta', collectionBooks.length) }}
        </span>
      </div>
      <!-- 导入入口收进头部（原独立工具行已移除）：合集内导入直接归属本合集 -->
      <button class="primary pill head-import" @click="onImportBookFolder">
        {{ t('library.import') }}
      </button>
      <button class="pill head-import" @click="onImportFiles">{{ t('library.importFiles') }}</button>
      <button class="ghost head-action" @click="addFromHome = true">
        {{ t('library.collection.addFromHome') }}
      </button>
      <button class="ghost head-action" @click="askRenameCollection">
        {{ t('library.collection.rename') }}
      </button>
      <button class="ghost danger-text" @click="askDissolve">
        {{ dissolveArmed ? t('library.collection.dissolveConfirm') : t('library.collection.dissolve') }}
      </button>
    </header>

    <!-- 工具行：搜索 / 导入（胶囊）/ 排序 / 新建合集 / 设置 -->
    <div v-if="!activeCollection" class="toolbar">
      <!-- 空间入口：椭圆小按钮，与工具栏同材质，位于搜索框左侧 -->
      <button
        type="button"
        class="space-entry"
        :class="{ active: library.activeSpaceId !== null }"
        :aria-label="t('space.title')"
        :aria-expanded="sidebarVisible"
        :title="t('space.title')"
        aria-controls="library-spaces"
        @click="toggleSpaces"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.6 20 8l-8 4.4L4 8l8-4.4Z"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linejoin="round"
          />
          <path
            d="m4 12 8 4.4L20 12M4 16l8 4.4L20 16"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <!-- 最近阅读入口：与空间按钮同尺寸同材质的椭圆形时钟图标，点击开合左缘抽屉 -->
      <button
        type="button"
        class="recent-entry"
        :class="{ active: recentOpen }"
        :aria-label="t('recent.title')"
        :aria-expanded="recentOpen"
        :title="t('recent.title')"
        aria-controls="library-recent"
        @click="toggleRecent"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.7" />
          <path
            d="M12 7.6V12l3.1 1.8"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <input
        v-model="library.keyword"
        class="search-input"
        type="text"
        :placeholder="t('library.search.placeholder')"
      />
      <!-- 导入入口与搜索框同一行左对齐：胶囊造型，与右侧排序组分离 -->
      <div class="import-group">
        <button class="primary pill" @click="onImportBookFolder">{{ t('library.import') }}</button>
        <button class="pill" @click="onImportFiles">{{ t('library.importFiles') }}</button>
      </div>
      <div class="toolbar-group">
        <SelectMenu
          v-model="library.sortBy"
          class="sort-select"
          :options="SORT_OPTIONS"
          :label="t('library.sort.label')"
        />
        <button class="order-btn" @click="toggleOrder">
          {{ library.sortOrder === 'asc' ? t('library.order.asc') : t('library.order.desc') }}
        </button>
        <span v-if="library.keyword" class="result-count">
          {{ resultSummary }}
        </span>
      </div>
      <button class="ghost" @click="creatingCollection = true">{{ t('library.newCollection') }}</button>
      <RouterLink class="settings-link" to="/settings">{{ t('library.settings') }}</RouterLink>
    </div>

    <!-- 最近阅读抽屉：浮在网格上方，不推挤工具栏与书列 -->
    <RecentReadingPanel
      v-if="!activeCollection"
      :open="recentOpen"
      :books="library.books"
      @close="recentOpen = false"
      @open-book="openRecentBook"
    />

    <section v-if="library.loading" class="state-tip">{{ t('library.loading') }}</section>

    <!-- 合集视图：左侧集内书（名称升序，× = 移出合集）+ 右侧“继续阅读”栏 -->
    <div v-else-if="activeCollection" class="collection-body">
      <div class="collection-main">
        <section ref="gridEl" class="book-grid" @scroll.passive="onGridScroll" @pointermove.passive="onGridPointerMove">
          <div class="scroll-shield" :class="{ active: gridScrolling }" aria-hidden="true" />
          <BookCard
            v-for="(book, index) in collectionBooks"
            :key="book.id"
            :book="book"
            :style="{ '--enter-delay': enterDelay(index, collectionBooks.length) }"
            :remove-label="t('library.collection.removeLabel')"
            @open="openBook"
            @remove="removeFromCollection"
            @rename="askRename"
            @move="askMove"
          />
          <p v-if="!collectionBooks.length" class="empty-inline">
            {{ t('library.collection.empty') }}
          </p>
        </section>
      </div>

      <aside class="collection-side">
        <h2 class="side-title">{{ t('library.collection.sideTitle') }}</h2>
        <div class="side-center">
          <ContinueReadingBook
            v-if="sideBook"
            :book="sideBook"
            :phase="sidePhase"
            @open="openBook"
          />
          <p v-else class="side-empty">{{ t('library.collection.noBooks') }}</p>
        </div>
        <div v-if="sideBook" class="side-nav">
          <button :disabled="sideSwitching || sideIndex <= 0" @click="shiftSideBook(-1)">
            {{ t('library.collection.prev') }}
          </button>
          <button
            :disabled="sideSwitching || sideIndex >= collectionBooks.length - 1"
            @click="shiftSideBook(1)"
          >
            {{ t('library.collection.next') }}
          </button>
        </div>
      </aside>
    </div>

    <!-- 主页：合集卡片始终排在图书卡片之前，两类各自走当前排序偏好 -->
    <section
      v-else-if="ungroupedBooks.length || visibleCollections.length"
      ref="gridEl"
      class="book-grid"
      @scroll.passive="onGridScroll"
      @pointermove.passive="onGridPointerMove"
    >
      <div class="scroll-shield" :class="{ active: gridScrolling }" aria-hidden="true" />
      <CollectionCard
        v-for="(c, index) in visibleCollections"
        :key="'c' + c.id"
        :collection="c"
        :books="booksInCollection(c.id)"
        :style="{ '--enter-delay': enterDelay(index, visibleCollections.length) }"
        @open="openCollection"
      />
      <BookCard
        v-for="(book, index) in ungroupedBooks"
        :key="book.id"
        :book="book"
        :style="{ '--enter-delay': enterDelay(index, ungroupedBooks.length) }"
        @open="openBook"
        @remove="askRemove"
        @rename="askRename"
        @move="askMove"
      />
    </section>

    <!-- 全部被「看完自动隐藏」收走：这条空态必须和「库是空的」分开，
         否则用户会以为书被删了 -->
    <section v-else-if="allHiddenByFinished" class="state-tip empty">
      <p>{{ t('library.empty.allFinished') }}</p>
      <div class="empty-actions">
        <button class="btn-primary" @click="goFinishedSpace">{{ t('library.empty.viewFinished') }}</button>
      </div>
    </section>

    <!-- 「已看完」空间本身为空：与「隐藏收走」「库为空」都分开 -->
    <section v-else-if="isFinishedSpace" class="state-tip empty">
      <p>{{ library.keyword ? t('library.empty.noMatch') : t('space.finishedEmpty') }}</p>
    </section>

    <section v-else class="state-tip empty">
      <p>{{
        library.keyword
          ? t('library.empty.noMatch')
          : typeof library.activeSpaceId === 'number'
            ? t('space.empty')
            : t('library.empty.title')
      }}</p>
      <div v-if="!library.keyword" class="empty-actions">
        <button class="btn-primary" @click="onImportBookFolder">{{ t('library.importPlain') }}</button>
        <button class="ghost" @click="onImportFiles">{{ t('library.importFiles') }}</button>
      </div>
    </section>

    <footer v-if="coverQueueState.pending > 0" class="cover-progress">
      {{
        t('library.coverGenerating', {
          done: coverQueueState.done + 1,
          total: coverQueueState.total,
          title: coverQueueState.currentTitle ?? '',
        })
      }}
    </footer>

    <transition name="toast-fade">
      <div v-if="toast" class="toast">{{ toast }}</div>
    </transition>

    <RemoveConfirmDialog
      v-if="pendingRemoveBook"
      :book="pendingRemoveBook"
      @cancel="pendingRemoveBook = null"
      @confirm="confirmRemove"
    />

    <MissingFileDialog
      v-if="missingBook"
      :book="missingBook"
      @cancel="missingBook = null"
      @relink="relinkMissing"
      @remove="removeMissing"
    />

    <TextPromptDialog
      v-if="renamingBook"
      :title="t('library.rename.title')"
      :initial-value="renamingBook.title"
      :placeholder="t('library.rename.placeholder')"
      @cancel="renamingBook = null"
      @confirm="confirmRename"
    />

    <!-- 新建合集 -->
    <TextPromptDialog
      v-if="creatingCollection"
      :title="t('library.newCollection.title')"
      initial-value=""
      :placeholder="t('library.newCollection.placeholder')"
      @cancel="creatingCollection = false"
      @confirm="confirmCreateCollection"
    />

    <!-- 重命名合集：复用文本输入对话框，与新建合集同一交互 -->
    <TextPromptDialog
      v-if="renamingCollection"
      :title="t('library.collection.renameTitle')"
      :initial-value="renamingCollection.title"
      :placeholder="t('library.collection.renamePlaceholder')"
      @cancel="renamingCollection = null"
      @confirm="confirmRenameCollection"
    />

    <!-- 移入合集 -->
    <CollectionPickerDialog
      v-if="movingBook"
      :book="movingBook"
      :collections="library.collections"
      :books="library.books"
      @close="movingBook = null"
      @select="confirmMove"
      @create="confirmCreateAndMove"
    />

    <!-- 从主页多选添加到当前合集 -->
    <AddBooksDialog
      v-if="activeCollection && addFromHome"
      :books="addBookCandidates"
      :collection-title="activeCollection.title"
      @close="addFromHome = false"
      @confirm="confirmAddFromHome"
    />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onActivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Book, Collection, SortBy, SpaceSelection } from '../../shared/types'
import { useLibraryStore } from '../stores/library'
import { useSettingsStore } from '../stores/settings'
import { isFinished } from '../services/bookProgress'
import { IpcError, ipc } from '../services/ipc'
import { coverQueueState, enqueueCovers, removeFromQueue } from '../services/coverQueue'
import type { SelectOption } from '../services/selectMenu'
import SelectMenu from '../components/ui/SelectMenu.vue'
import BookCard from '../components/library/BookCard.vue'
import ContinueReadingBook from '../components/library/ContinueReadingBook.vue'
import SpaceSidebar from '../components/library/SpaceSidebar.vue'
import RecentReadingPanel from '../components/library/RecentReadingPanel.vue'
import CollectionCard from '../components/library/CollectionCard.vue'
import CollectionPickerDialog from '../components/library/CollectionPickerDialog.vue'
import { useDisplayTitle } from '../services/titleFilter'
import AddBooksDialog from '../components/library/AddBooksDialog.vue'
import RemoveConfirmDialog from '../components/library/RemoveConfirmDialog.vue'
import MissingFileDialog from '../components/library/MissingFileDialog.vue'
import TextPromptDialog from '../components/library/TextPromptDialog.vue'
import { appLocale, t, tp } from '../i18n'
import { localizeError } from '../i18n/errors'
import { compareTitles } from '../services/libraryList'
import { SIDE_CLOSE_MS, SIDE_ENTER_MS, type SideBookPhase } from '../services/sideBookTransition'
import { rememberAnchor, takeAnchor, type AnchorView } from '../services/returnAnchor'

const library = useLibraryStore()
const settings = useSettingsStore()
const router = useRouter()
// 合集页头标题与合集卡保持同一套「作品名过滤」，否则点进去名字会对不上
const displayTitle = useDisplayTitle()

/** 当前网格容器：主页与合集页是两个互斥的 section，同一个 ref 只绑到正在渲染的那个 */
const gridEl = ref<HTMLElement | null>(null)
/** onMounted 里要等一次数据，等回来时组件可能已经切走了 */
let disposed = false

/**
 * 滚动条宽度（px）：网格自身滚动，滚动条会吃掉内容右侧约 15px。
 * 顶部胶囊在滚动容器外面，若不加这个宽度就会比下面的卡片多伸出一截（右边"长出来"）。
 * 这里实测一次并写进 --sbw，胶囊的右边距用它补偿。
 */
const scrollbarWidth = ref(0)
function measureScrollbar(): void {
  const grid = document.querySelector<HTMLElement>('.book-grid')
  scrollbarWidth.value = grid ? grid.offsetWidth - grid.clientWidth : 0
}

/**
 * 滚动中标记：滚动时卡片一律不响应指针（pointer-events: none + transition: none，见 style.css）。
 * 鼠标停在网格上滚动时，卡片会依次从指针底下经过，每张都被判成 hover——
 * 上浮 6px、放大 3.5%、标题胶囊长开，看起来就是「图片自己在动、忽大忽小」。
 * 释放条件是双闸门：滚动停 ≥150ms，且停下之后鼠标真的动过。
 * 只用定时器的话，滚轮两格之间常见的 >120ms 间隙会让 hover 复活，
 * 下一格又把它打回去——卡片跟着滚轮一格一格地弹跳。
 *
 * scroll-hold：光释放 hover 还不够——指针下那张卡会当场下沉 6px（合集卡后排封面
 * 再滑 3px，两类卡动作不一致）。所以每轮滚动的第一帧，把当时悬停的卡用 .scroll-hold
 * 冻结成悬停外观（样式与 :hover 完全同值），滚动全程零位移；解冻后 :hover 无缝接管。
 */
const gridScrolling = ref(false)
let gridScrollTimer: ReturnType<typeof setTimeout> | null = null
let lastScrollAt = 0
let lastPointerMoveAt = 0
let heldCard: Element | null = null

function onGridScroll(): void {
  lastScrollAt = performance.now()
  if (!gridScrolling.value) {
    // 必须赶在 is-scrolling 生效前查 :hover——pointer-events:none 之后就查不到了
    if (heldCard) {
      heldCard.classList.remove('scroll-hold')
      heldCard = null
    }
    const hovered = gridObserved?.querySelector('.tilt-card:hover') ?? null
    if (hovered) {
      hovered.classList.add('scroll-hold')
      heldCard = hovered
    }
  }
  gridScrolling.value = true
  // 防抖：滚动期间每次都把 150ms 计时重新推后（setTimeout 没有 refresh 方法，之前这里直接抛 TypeError）
  if (gridScrollTimer) clearTimeout(gridScrollTimer)
  gridScrollTimer = setTimeout(() => {
    gridScrollTimer = null
    // 停下后鼠标已经动过 → 立即结束滚动抑制；冻结卡留到下一次 pointermove 再解冻
    if (lastPointerMoveAt > lastScrollAt) gridScrolling.value = false
  }, 150)
}

function onGridPointerMove(): void {
  lastPointerMoveAt = performance.now()
  if (gridScrolling.value && !gridScrollTimer && lastPointerMoveAt - lastScrollAt >= 150) {
    gridScrolling.value = false
  }
  // 滚动结束后的第一次真实指针移动才解冻：指针仍停在冻结卡上时 :hover 已无缝接管，
  // 移开了则卡片沿恢复的过渡自然回落——两种情况都没有滚动开始时的瞬间下沉
  if (!gridScrolling.value && heldCard) {
    heldCard.classList.remove('scroll-hold')
    heldCard = null
  }
}

/** 网格尺寸一变就重测（内容少时没有滚动条、书多时才出现，靠 ResizeObserver 捕捉） */
let gridObserver: ResizeObserver | null = null
let gridObserved: HTMLElement | null = null

/**
 * 观察当前网格。网格由 v-else-if 控制，数据未就绪时可能还没渲染，
 * 因此找不到就隔 50ms 再试（最多 20 次，约 1s），避免首屏测量落空。
 */
function observeActiveGrid(attempt = 0): void {
  const grid = document.querySelector<HTMLElement>('.book-grid')
  if (!grid) {
    if (attempt < 20) window.setTimeout(() => observeActiveGrid(attempt + 1), 50)
    return
  }
  if (gridObserved !== grid) {
    gridObserved = grid
    gridObserver?.observe(grid)
  }
  measureScrollbar()
}
const route = useRoute()

// 排序下拉选项：只剩两个不会因「打开一本书」而变化的键
// （最近打开会让书跳位，和「返回原位」互斥，已移除）
const SORT_OPTIONS = computed<SelectOption<SortBy>[]>(() => [
  { value: 'addedAt', label: t('library.sort.added') },
  { value: 'title', label: t('library.sort.title') },
])

// —— 通知条 ——
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
function showToast(message: string) {
  toast.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 3500)
}

/** 刷新后把待生成封面的书加入队列（同时覆盖启动时上次未完成的生成） */
async function refreshAndQueueCovers() {
  await library.refresh()
  enqueueCovers(library.books)
}

// 静默扫描/后台事件刷新书库后：把新增或封面失效的书补进封面队列（无需用户手动切页触发）
watch(
  () => library.books,
  (books) => {
    if (!disposed) enqueueCovers(books)
  }
)

// 队列结束兜底对账：正常情况下 coverReady 已逐张 patch 到 store，这里再拉一次最终快照，
// 避免极端时序下某张封面/页数事件丢失后要等手动切页或重启才补齐。
watch(
  () => coverQueueState.pending,
  (pending, previous) => {
    if (!disposed && previous > 0 && pending === 0) void library.refresh({ silent: true })
  }
)

onMounted(async () => {
  // 从 URL 恢复合集视图：阅读器返回时携带 ?collection=<id>（阅读器 goBack 写入）
  const q = route.query.collection
  if (typeof q === 'string' && q && Number.isFinite(Number(q))) {
    activeCollectionId.value = Number(q)
  }
  // 书库变更订阅由 App 统一持有（管理页卸载不会再把文库页监听摘掉）；这里只挂量尺和窗口监听
  // 侧栏展开/收起动画期间暂停滚动条重测：ResizeObserver 每帧回调若同步读 offsetWidth/clientWidth
  // 会强制整页立即重排（每帧多一次强制 layout），动画结束后统一补测一次即可
  gridObserver = new ResizeObserver(() => {
    if (spaceAnimating.value) return
    measureScrollbar()
  })
  window.addEventListener('resize', measureScrollbar)
  // 返回定位方案 a：先等列表数据（含刚写库的阅读进度）落地再出第一帧。
  // 不等的话会先画出旧列表，200ms 后那本书被「看完自动隐藏」收走、整片塌一格，
  // 锚点还原就白做了。
  await refreshAndQueueCovers()
  if (disposed) return
  await nextTick()
  restoreAnchor()
  void nextTick(observeActiveGrid)
  // 首屏挂载完成后才开启卡片错峰入场：避免把首屏渲染误当成某次切换
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      enterDone = true
    })
  })
})

/** 保活组件首次挂载时 onActivated 也会触发一次：那次跳过（onMounted 已完成初始化） */
let firstActivation = true

/**
 * 从阅读器 / 设置 / 统计等页返回文库：实例与 DOM 都还在，不重新挂载 900+ 卡片。
 * 只做一次 silent 刷新（进度、封面、空间归属等变化落到现有卡片上）并按锚点归位。
 */
onActivated(() => {
  if (firstActivation) {
    firstActivation = false
    return
  }
  if (disposed) return
  void (async () => {
    try {
      // silent：不置 loading、不销毁网格 DOM，返回瞬间直接是旧画面，只做最小 patch
      await library.refresh({ silent: true })
      enqueueCovers(library.books)
    } catch {
      // 刷新失败保留现有列表，不白屏
    }
    if (disposed) return
    await nextTick()
    restoreAnchor()
    observeActiveGrid()
  })()
})

onUnmounted(() => {
  disposed = true
  clearSpaceTimers()
  if (spaceSwitchTimer) clearTimeout(spaceSwitchTimer)
  spaceSwitchTimer = null
  window.removeEventListener('resize', measureScrollbar)
  gridObserver?.disconnect()
  gridObserver = null
  gridObserved = null
  if (gridScrollTimer) clearTimeout(gridScrollTimer)
  if (heldCard) {
    heldCard.classList.remove('scroll-hold')
    heldCard = null
  }
  clearSideTimers()
})

// —— 空间侧栏：圆按钮只是入口，展开/收起上游原版侧栏（占宽、网格右移） ——
const shellEl = ref<HTMLElement | null>(null)
/** 期望状态（按钮 aria-expanded / inert 用） */
const spacesOpen = ref(false)
/** 最近阅读抽屉（导航栏时钟图标开合；与空间侧栏互斥，浮在网格上方不占宽） */
const recentOpen = ref(false)
/** 实际落定的布局状态：只有它为 true 时 .library-view 才让出侧栏宽度（静止布局与原来完全一致） */
const shellOpen = ref(false)
/**
 * 动画相位（合成层动画，网格只在起止落定一次布局，不逐帧重排）：
 * - opening：立即落定窄布局（让出侧栏宽度），内容从 translateX(-220px) 滑回 0、侧栏从 -100% 滑入；
 *   结束时位移正好为 0，无二次跳变
 * - closing：侧栏滑出，内容先淡出 70ms（期间仍是窄布局），在透明度 0 时切回宽布局再淡入（140ms）；
 *   宽布局的一次性重排藏在淡出谷底，结束后不会出现“卡一下再突然补全”
 */
const animPhase = ref<'idle' | 'opening' | 'closing' | 'vt'>('idle')
const spaceAnimating = computed(() => animPhase.value !== 'idle')
/** 收起时内容淡出 → 切宽布局 → 淡入（仅降级路径 closing 用；opening 走横向滑入） */
const contentFx = ref<'idle' | 'out' | 'in'>('idle')
/** 收起走内核画面过渡（View Transitions）时为根节点挂 view-transition-name */
const vtActive = ref(false)
/** 收起时淡出时长：在谷底切换布局（降级路径用） */
const CLOSE_FADE_OUT_MS = 80
let spaceMidTimer: ReturnType<typeof setTimeout> | null = null
let spaceAnimTimer: ReturnType<typeof setTimeout> | null = null
let vtFallbackTimer: ReturnType<typeof setTimeout> | null = null
/** 动画代次：每次开关 +1；迟到的画面过渡 finished 回调凭代次判断自己是否已被打断 */
let spaceAnimToken = 0

/** 内核 View Transitions 最小类型（避免依赖不同 TS 版本的 DOM 声明） */
interface ViewTransitionHandle {
  finished: Promise<void>
}
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionHandle
}

/** 内核支持画面过渡且用户未开启「减弱动态效果」时启用 */
function canUseViewTransition(): boolean {
  if (typeof document === 'undefined') return false
  if (typeof (document as ViewTransitionDocument).startViewTransition !== 'function') return false
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  }
  return true
}

function clearSpaceTimers(): void {
  if (spaceMidTimer) {
    clearTimeout(spaceMidTimer)
    spaceMidTimer = null
  }
  if (spaceAnimTimer) {
    clearTimeout(spaceAnimTimer)
    spaceAnimTimer = null
  }
  if (vtFallbackTimer) {
    clearTimeout(vtFallbackTimer)
    vtFallbackTimer = null
  }
}

function finishSpaceAnimation(): void {
  clearSpaceTimers()
  if (animPhase.value === 'idle' && !vtActive.value) return
  shellOpen.value = spacesOpen.value
  animPhase.value = 'idle'
  contentFx.value = 'idle'
  vtActive.value = false
  // 动画结束后只补测一次滚动条（等样式恢复后的下一帧再量，避免同步强制重排）
  requestAnimationFrame(() => measureScrollbar())
}

/** .library-view 的位移动画结束（侧栏自身动画会冒泡过滤掉） */
function onShellAnimationEnd(event: AnimationEvent): void {
  if (event.target !== shellEl.value?.querySelector('.library-view')) return
  // 用动画名收尾：收起时淡出（view-fade-out）结束于谷底，不能当成终点；必须等淡入结束。
  // scoped 样式会给 keyframes 名追加哈希后缀，这里只比前缀。
  if (animPhase.value === 'opening' && event.animationName.startsWith('view-push-open')) {
    finishSpaceAnimation()
  } else if (animPhase.value === 'closing' && event.animationName.startsWith('view-fade-in')) {
    finishSpaceAnimation()
  }
}

function setSpacesOpen(open: boolean): void {
  if (open && recentOpen.value) recentOpen.value = false
  if (spacesOpen.value === open) return
  const wasAnimating = animPhase.value !== 'idle' || vtActive.value
  clearSpaceTimers()
  // 上一次动画没播完又点：先把旧动画直接落定，再开始新方向，避免卡在半透明/半位移
  if (wasAnimating) {
    shellOpen.value = spacesOpen.value
    animPhase.value = 'idle'
    contentFx.value = 'idle'
    vtActive.value = false
  }
  const token = ++spaceAnimToken
  spacesOpen.value = open
  if (open) {
    // 展开：窄布局立即落定，内容从左侧 -220px 滑回 0，侧栏从 -100% 滑入（保持已验证的展开动画）
    shellOpen.value = true
    animPhase.value = 'opening'
    contentFx.value = 'idle'
    spaceAnimTimer = setTimeout(finishSpaceAnimation, 240)
    return
  }
  // 收起：优先用内核画面过渡（旧/新两帧叠化 + 侧栏滑出）；不支持时退回淡出淡入
  if (canUseViewTransition()) {
    startCloseViewTransition(token)
    return
  }
  // 兜底路径（不支持画面过渡 / 减弱动态效果）：窄布局淡出 → 谷底切宽布局 → 淡入
  startCloseFadeFallback()
}

/** 收起降级方案：保持窄布局淡出 80ms，切宽布局后淡入 140ms */
function startCloseFadeFallback(): void {
  animPhase.value = 'closing'
  contentFx.value = 'out'
  spaceMidTimer = setTimeout(() => {
    spaceMidTimer = null
    shellOpen.value = false
    contentFx.value = 'in'
  }, CLOSE_FADE_OUT_MS)
  spaceAnimTimer = setTimeout(finishSpaceAnimation, 280)
}

/**
 * 收起首选：内核 View Transitions —— 旧帧（窄 + 侧栏）与新帧（宽 + 无侧栏）同时存在并交叉溶解，
 * 中间没有空白帧；侧栏旧帧单独滑出。新帧布局只在这一个更新里重排一次，动画全程在合成器上播。
 */
function startCloseViewTransition(token: number): void {
  animPhase.value = 'vt'
  contentFx.value = 'idle'
  vtActive.value = true
  void nextTick(() => {
    if (animPhase.value !== 'vt' || token !== spaceAnimToken) return
    const doc = document as ViewTransitionDocument
    if (typeof doc.startViewTransition !== 'function') {
      vtActive.value = false
      startCloseFadeFallback()
      return
    }
    try {
      const transition = doc.startViewTransition(async () => {
        // 动画中途被其它操作打断：不要再改状态，交给新流程处理
        if (animPhase.value !== 'vt' || token !== spaceAnimToken) return
        shellOpen.value = false
        spacesOpen.value = false
        await nextTick()
      })
      const settle = (): void => {
        // 过期过渡（已被新的开关打断）不得覆盖新动画的状态
        if (token !== spaceAnimToken) return
        finishSpaceAnimation()
      }
      transition.finished.then(settle, settle)
      // 兜底：极端情况下 finished 迟迟不落也要恢复交互
      vtFallbackTimer = setTimeout(settle, 700)
    } catch {
      vtActive.value = false
      startCloseFadeFallback()
    }
  })
}

function toggleSpaces(): void {
  setSpacesOpen(!spacesOpen.value)
}

/** 开合最近阅读抽屉：打开时若空间侧栏正在展开/已展开，先收起侧栏避免左侧叠压 */
function setRecentOpen(open: boolean): void {
  if (recentOpen.value === open) return
  recentOpen.value = open
  if (open && (spacesOpen.value || animPhase.value !== 'idle' || vtActive.value)) {
    setSpacesOpen(false)
  }
}

function toggleRecent(): void {
  setRecentOpen(!recentOpen.value)
}

/** 从最近阅读点开某本书：先收起抽屉，再走统一的缺失拦截 + 打开流程 */
function openRecentBook(bookId: number): void {
  recentOpen.value = false
  openBook(bookId)
}

function selectSpace(id: SpaceSelection) {
  library.activeSpaceId = id
}

// —— 导入（主页导入到当前空间；合集视图内导入直接归属当前合集） ——
/** 主页独立导入的目标空间：仅自定义空间生效；「全部文件」/「已看完」下不挂空间 */
function homeImportSpaceId(): number | null {
  return typeof library.activeSpaceId === 'number' ? library.activeSpaceId : null
}

// 「导入书籍」选文件夹：一个文件夹 = 一本漫画；选中总目录则其下每本都导入
async function onImportBookFolder() {
  const dirs = await ipc.dialog.pickFolder()
  if (dirs && dirs.length) {
    await importAndReport(
      dirs,
      activeCollectionId.value,
      activeCollectionId.value === null ? homeImportSpaceId() : null
    )
  }
}

// 「导入文件」选单本文件：PDF / EPUB / ZIP / CBZ / MOBI
async function onImportFiles() {
  const paths = await ipc.dialog.pickBookFiles()
  if (paths && paths.length) {
    await importAndReport(
      paths,
      activeCollectionId.value,
      activeCollectionId.value === null ? homeImportSpaceId() : null
    )
  }
}

async function importAndReport(
  paths: string[],
  collectionId: number | null = null,
  spaceId: number | null = null
) {
  const result = await library.importPaths(paths, collectionId, spaceId)
  enqueueCovers(result.added)
  const target = collectionId !== null ? library.collections.find((c) => c.id === collectionId) : null
  const count = result.added.length
  if (result.targetUnavailable) {
    showToast(t('space.importInterrupted', { count }))
    return
  }
  // 四组合：是否指定合集 × 是否有跳过
  if (target) {
    showToast(
      result.skipped
        ? tp('library.toast.importedToSkipped', count, { title: target.title, skipped: result.skipped })
        : tp('library.toast.importedTo', count, { title: target.title })
    )
    return
  }
  showToast(
    result.skipped
      ? tp('library.toast.importedSkipped', count, { skipped: result.skipped })
      : tp('library.toast.imported', count)
  )
}

// —— 从主页多选添加到当前合集 ——
const addFromHome = ref(false)

async function confirmAddFromHome(bookIds: number[]) {
  addFromHome.value = false
  const collection = activeCollection.value
  if (!collection || !bookIds.length) return
  await library.moveToCollection(bookIds, collection.id)
  showToast(tp('library.toast.addedToCollection', bookIds.length, { title: collection.title }))
}

// —— 打开（缺失拦截）——
function openBook(bookId: number) {
  const book = library.books.find((b) => b.id === bookId)
  if (book?.missing) {
    missingBook.value = book
    return
  }
  // 携带来源合集：返回时能回到合集视图而非主页
  rememberCurrentAnchor()
  router.push({
    path: `/reader/${bookId}`,
    query:
      activeCollectionId.value != null
        ? { cid: String(activeCollectionId.value) }
        : {},
  })
}

// —— 移除（二次确认，§6.2 deleteFile 需前端确认）——
const pendingRemoveBook = ref<Book | null>(null)

function askRemove(bookId: number) {
  pendingRemoveBook.value = library.books.find((b) => b.id === bookId) ?? null
}

async function confirmRemove(deleteFile: boolean) {
  const book = pendingRemoveBook.value
  pendingRemoveBook.value = null
  if (!book) return
  removeFromQueue(book.id)
  await library.remove(book.id, deleteFile)
  // 图片文件夹漫画按约定不删目录（防止误删整本素材），提示必须改成「文件夹已保留」
  const dirKept = deleteFile && book.format === 'dir'
  showToast(
    t(
      dirKept
        ? 'library.toast.removedDirFolderKept'
        : deleteFile
          ? 'library.toast.removedWithFile'
          : 'library.toast.removed',
      { title: book.title }
    )
  )
}

// —— 缺失重定位（§8.2：重新定位/移除/取消）——
const missingBook = ref<Book | null>(null)

async function relinkMissing() {
  const book = missingBook.value
  missingBook.value = null
  if (!book) return
  const paths = await ipc.dialog.pickBookFiles()
  if (!paths?.length) return
  await library.relink(book.id, paths[0])
  showToast(t('library.toast.relinked', { title: book.title }))
}

async function removeMissing() {
  const book = missingBook.value
  missingBook.value = null
  if (!book) return
  removeFromQueue(book.id)
  await library.remove(book.id)
  showToast(t('library.toast.removed', { title: book.title }))
}

// —— 重命名 ——
const renamingBook = ref<Book | null>(null)

function askRename(bookId: number) {
  renamingBook.value = library.books.find((b) => b.id === bookId) ?? null
}

async function confirmRename(title: string) {
  const book = renamingBook.value
  renamingBook.value = null
  if (!book) return
  await library.rename(book.id, title)
  showToast(t('library.toast.renamed', { title }))
}

// —— 排序方向 ——
function toggleOrder() {
  library.sortOrder = library.sortOrder === 'asc' ? 'desc' : 'asc'
}

// —— 合集视图与主页派生数据 ——
const activeCollectionId = ref<number | null>(null)
const activeCollection = computed(
  () => library.collections.find((c) => c.id === activeCollectionId.value) ?? null
)
/** 进入合集视图时侧栏隐藏（回来恢复原状态），避免挤压合集两栏布局 */
const sidebarVisible = computed(() => spacesOpen.value && activeCollectionId.value === null)

// 进入合集视图时若侧栏还在动画中：直接落定，避免 .library-view 残留位移/半透明
watch(activeCollectionId, (id) => {
  if (id === null) return
  clearSpaceTimers()
  ++spaceAnimToken
  if (animPhase.value !== 'idle' || vtActive.value) {
    shellOpen.value = spacesOpen.value
    animPhase.value = 'idle'
    contentFx.value = 'idle'
    vtActive.value = false
  }
})

/** 切换空间（含退出空间回到「全部文件」）：新内容淡入 + 轻微上移，取代瞬间硬切 */
const spaceSwitching = ref(false)
let spaceSwitchTimer: ReturnType<typeof setTimeout> | null = null

/** 切换空间：新列表先做一次淡入过渡，网格回到顶部；滚动条宽度移到下一帧再测，不阻塞切换当帧 */
watch(
  () => library.activeSpaceId,
  () => {
    spaceSwitching.value = false
    void nextTick(() => {
      spaceSwitching.value = true
      if (spaceSwitchTimer) clearTimeout(spaceSwitchTimer)
      spaceSwitchTimer = setTimeout(() => (spaceSwitching.value = false), 220)
    })
    requestAnimationFrame(() => {
      if (gridEl.value) gridEl.value.scrollTop = 0
      measureScrollbar()
    })
  },
  { flush: 'post' }
)

/** 「看完自动隐藏」关闭时，侧栏的「已看完」消失；若正停在那一项则回「全部文件」 */
watch(
  [() => settings.loaded, () => settings.settings.hideFinished],
  ([loaded, on]) => {
    // 设置尚未从主进程读回时默认值是 false：此时不能把上次记住的「已看完」误清掉
    if (!loaded) return
    if (!on && library.activeSpaceId === 'finished') library.activeSpaceId = null
  },
  { immediate: true }
)

/** 从主页向合集添加书籍的候选：未分组全量（不受当前空间/隐藏过滤影响） */
const addBookCandidates = computed(() =>
  library.filteredBooks.filter((b) => !b.collectionId)
)

// 主页 / 合集视图切换、书数变化都会改变网格是否需要滚动条，重测一次让胶囊右边距跟着走
watch(
  [activeCollectionId, () => library.books.length],
  async () => {
    await nextTick()
    observeActiveGrid()
  },
  { flush: 'post' }
)

/** 当前视图身份：主页 / 某个合集（不同合集的长度差一个月亮，位置不能互相借） */
function currentView(): { view: AnchorView; collectionId: number | null } {
  return activeCollectionId.value === null
    ? { view: 'home', collectionId: null }
    : { view: 'collection', collectionId: activeCollectionId.value }
}

/** 离开列表前记下当前滚了多远（打开书、进合集都走这里） */
function rememberCurrentAnchor(): void {
  const el = gridEl.value
  if (!el) return
  const { view, collectionId } = currentView()
  rememberAnchor(view, collectionId, library.keyword, el.scrollTop)
}

/**
 * 回到列表后把滚动量写回去。
 * 只要一个数就够：书被「看完自动隐藏」收走时，后面的整体前移正好一格，
 * 同一个 scrollTop 会让下一张正好站到原卡的位置上——「顺延到下一个」是布局送的结果，
 * 不用判断它是合集还是单本。
 */
function restoreAnchor(): void {
  const el = gridEl.value
  if (!el) return // 网格还没渲染（加载中 / 空态），没有可定位的地方
  const { view, collectionId } = currentView()
  const top = takeAnchor(view, collectionId, library.keyword)
  if (top === null) return // 没记过，或搜索词变了：保持默认顶部
  el.scrollTop = top
  // 封面与字体落定后 scrollHeight 会变，浏览器可能把 scrollTop 钳小，补一次
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const g = gridEl.value
      if (g) g.scrollTop = top
    })
  })
}

// 主页 ⇄ 合集：两个 section 互斥，DOM 会重建，位置得重新落一次
watch(
  activeCollectionId,
  async () => {
    // 进入合集视图时工具栏隐藏，最近阅读抽屉一并收起，避免浮在合集两栏上
    recentOpen.value = false
    await nextTick()
    restoreAnchor()
  },
  { flush: 'post' }
)

/** 「看完自动隐藏」开关：开启时侧栏出现「已看完」，主页收走已看完的书 */
const hideFinishedOn = computed(() => settings.settings.hideFinished === true)

/** 当前是否选中侧栏固定项「已看完」（按阅读进度实时派生，不落库、不改归属） */
const isFinishedSpace = computed(() => library.activeSpaceId === 'finished')

/**
 * 「看完自动隐藏」过滤是否生效：开关打开 + 当前不在搜索态 + 不在「已看完」空间自身。
 * 搜索时一律不过滤——搜已看完的书却搜不到，用户会以为书丢了。
 * 「已看完」空间本身就是收走内容的去处，不再二次过滤。
 */
const hideFinishedActive = computed(
  () => hideFinishedOn.value && !isFinishedSpace.value && !library.keyword.trim()
)

/**
 * 主页网格中的书：仅未分组，走用户排序偏好（filteredBooks 已排序）。
 * 看完的收起，但文件缺失的书例外——那本书要留在架上提醒你「文件没了」。
 * 在「已看完」空间里反过来：只列看完且未缺失的独立文件（与主页被收走的集合一一对应）。
 */
const ungroupedBooks = computed(() => {
  if (isFinishedSpace.value) {
    return library.filteredBooks.filter(
      (b) => !b.collectionId && !b.missing && isFinished(b)
    )
  }
  const list = library.filteredBooks.filter((b) => !b.collectionId)
  return hideFinishedActive.value ? list.filter((b) => b.missing || !isFinished(b)) : list
})

/** 搜索态结果提示：合集数 + 全库命中书数（含合集内），为零的侧不显示 */
const resultSummary = computed(() => {
  const parts: string[] = []
  const collectionCount = library.sortedCollections.length
  const bookCount = library.filteredBooks.length
  if (collectionCount) parts.push(tp('common.collectionCount', collectionCount))
  if (bookCount) parts.push(tp('common.bookCount', bookCount))
  return parts.length ? parts.join(' · ') : t('library.result.none')
})

/** 合集视图内的书：固定名称升序（与封面取书规则一致） */
const collectionBooks = computed(() =>
  library.books
    .filter((b) => b.collectionId === activeCollectionId.value)
    .sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
)

// —— 右侧“继续阅读”栏：默认显示合集内最近阅读的一本，
//    可用上一本/下一本在名称升序书单中移动焦点 ——
const sideCursor = ref<number | null>(null) // null = 跟随「最近阅读」

const sideDefaultIndex = computed(() => {
  let best = 0
  let bestAt = -1
  collectionBooks.value.forEach((b, i) => {
    if (b.lastOpenedAt != null && b.lastOpenedAt > bestAt) {
      bestAt = b.lastOpenedAt
      best = i
    }
  })
  return best
})

const sideIndex = computed(() => sideCursor.value ?? sideDefaultIndex.value)

const sideBook = computed(() => collectionBooks.value[sideIndex.value] ?? null)

// —— 换书过渡：旧书合上下沉 → 换焦点 → 新书上浮入场（组件只消费阶段） ——
const sidePhase = ref<SideBookPhase>('idle')
const sideSwitching = ref(false)

/** 一次性判定：与 CardTilt / StatCard / ReaderView 一致，不监听媒体变化 */
const reducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 过渡计时器：卸载时统一清空，避免销毁后仍写 ref */
const sideTimers = new Set<ReturnType<typeof setTimeout>>()

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sideTimers.delete(timer)
      resolve()
    }, ms)
    sideTimers.add(timer)
  })
}

function clearSideTimers(): void {
  for (const timer of sideTimers) clearTimeout(timer)
  sideTimers.clear()
}

async function shiftSideBook(delta: 1 | -1) {
  if (sideSwitching.value) return // 连点合并，避免动画堆叠
  const next = sideIndex.value + delta
  if (next < 0 || next >= collectionBooks.value.length) return
  if (reducedMotion) {
    sideCursor.value = next
    return
  }
  sideSwitching.value = true
  sidePhase.value = 'closing'
  await wait(SIDE_CLOSE_MS)
  sideCursor.value = next
  sidePhase.value = 'entering'
  await wait(SIDE_ENTER_MS)
  sidePhase.value = 'idle'
  sideSwitching.value = false
}

/** 合集分组成员单遍算完：原 booksInCollection 每张合集卡各 filter 一遍全库，
 *  几百本书 × 上百个作者自动合集时，每次重渲染都是 O(合集 × 书) */
const booksByCollection = computed(() => {
  const map = new Map<number, Book[]>()
  for (const b of library.books) {
    if (b.collectionId == null) continue
    const arr = map.get(b.collectionId)
    if (arr) arr.push(b)
    else map.set(b.collectionId, [b])
  }
  return map
})

function booksInCollection(collectionId: number): Book[] {
  return booksByCollection.value.get(collectionId) ?? []
}

/**
 * 主页合集卡：默认走排序结果；开启「看完自动隐藏」时，**集内全部看完**的合集才收起。
 * 只要还剩一本没看完，这张卡就留着——否则那本书等于找不到。
 * 空合集不隐藏（用户手建还没装书的合集，收起后就没法往里加了）。
 */
const finishedCollectionIds = computed(() => {
  const set = new Set<number>()
  for (const [id, books] of booksByCollection.value) {
    if (!books.length) continue
    if (books.every((b) => b.missing || isFinished(b))) set.add(id)
  }
  return set
})

const visibleCollections = computed(() => {
  const all = library.sortedCollections
  // 「已看完」空间：列集内全部看完的合集（与主页被收走的合集一一对应）
  if (isFinishedSpace.value) {
    return all.filter((c) => finishedCollectionIds.value.has(c.id))
  }
  if (!hideFinishedActive.value) return all
  return all.filter((c) => {
    const books = booksByCollection.value.get(c.id) ?? []
    if (!books.length) return true
    return !finishedCollectionIds.value.has(c.id)
  })
})

/** 全部被「看完自动隐藏」收走了：用来区分「书看完了」和「库里本来就没书」 */
const allHiddenByFinished = computed(() => {
  if (isFinishedSpace.value || !hideFinishedActive.value) return false
  if (visibleCollections.value.length || ungroupedBooks.value.length) return false
  return library.filteredBooks.length > 0 || library.sortedCollections.length > 0
})

/** 空态里的「去已看完看看」：清掉搜索词并切到「已看完」固定项（不关用户设置） */
function goFinishedSpace() {
  library.keyword = ''
  library.activeSpaceId = 'finished'
}

/** 入场错峰只在首次加载文库时播一次：之后切空间 / 筛选 / 返回都不重播，避免整屏卡片重新逐个弹出 */
let enterDone = false

/** 入场错峰：前 12 张逐档延迟；大列表（>120 项）与首帧之后直接零延迟 */
function enterDelay(index: number, total: number): string {
  if (enterDone || total > 120) return '0ms'
  return `${Math.min(index, 12) * 40}ms`
}

function openCollection(collectionId: number) {
  rememberCurrentAnchor() // 记首页的落点，从合集退回来时还得落回这张卡
  activeCollectionId.value = collectionId
  dissolveArmed.value = false
  sideCursor.value = null // 回到「最近阅读」焦点
  router.push({ query: { collection: String(collectionId) } })
}

function backHome() {
  activeCollectionId.value = null
  dissolveArmed.value = false
  router.push({ query: {} })
}

// —— 新建合集 ——
const creatingCollection = ref(false)

async function confirmCreateCollection(title: string) {
  creatingCollection.value = false
  await library.createCollection(title)
  showToast(t('library.toast.collectionCreated', { title }))
}

// —— 重命名合集（只改名称，成员与封面不受影响） ——
const renamingCollection = ref<Collection | null>(null)

function askRenameCollection() {
  renamingCollection.value = activeCollection.value
}

async function confirmRenameCollection(title: string) {
  const collection = renamingCollection.value
  renamingCollection.value = null
  if (!collection) return
  try {
    await library.renameCollection(collection.id, title)
    showToast(t('library.toast.collectionRenamed', { title }))
  } catch (e) {
    // 极端场景：对话框打开期间合集已在别处被解散，主进程回 INVALID_PARAMS
    showToast(e instanceof IpcError ? localizeError(e) : t('error.UNKNOWN'))
  }
}

// —— 移入合集 ——
const movingBook = ref<Book | null>(null)

function askMove(bookId: number) {
  movingBook.value = library.books.find((b) => b.id === bookId) ?? null
}

async function confirmMove(collectionId: number | null) {
  const book = movingBook.value
  movingBook.value = null
  if (!book) return
  await library.moveToCollection([book.id], collectionId)
  if (collectionId === null) {
    showToast(t('library.toast.movedToUngrouped', { title: book.title }))
    return
  }
  const target = library.collections.find((c) => c.id === collectionId)
  showToast(t('library.toast.movedToCollection', { title: book.title, collection: target?.title ?? '' }))
}

/** 对话框内“新建并移入”：先建合集再移动，一步完成 */
async function confirmCreateAndMove(title: string) {
  const book = movingBook.value
  movingBook.value = null
  if (!book) return
  const created = await library.createCollection(title, book.spaceId ?? null)
  await library.moveToCollection([book.id], created.id)
  showToast(t('library.toast.createdAndMoved', { title, book: book.title }))
}

// —— 合集视图内移出（轻操作，不弹确认） ——
async function removeFromCollection(bookId: number) {
  const book = library.books.find((b) => b.id === bookId)
  if (!book) return
  await library.moveToCollection([bookId], null)
  showToast(t('library.toast.movedToUngrouped', { title: book.title }))
}

// —— 解散合集（成员回未分组；二次点击确认防误触） ——
const dissolveArmed = ref(false)
let dissolveTimer: ReturnType<typeof setTimeout> | null = null

function askDissolve() {
  if (!dissolveArmed.value) {
    dissolveArmed.value = true
    if (dissolveTimer) clearTimeout(dissolveTimer)
    dissolveTimer = setTimeout(() => (dissolveArmed.value = false), 3000)
    return
  }
  if (dissolveTimer) clearTimeout(dissolveTimer)
  const collection = activeCollection.value
  const id = activeCollectionId.value
  dissolveArmed.value = false
  activeCollectionId.value = null
  router.push({ query: {} })
  if (collection && id !== null) {
    void library.dissolveCollection(id)
    showToast(t('library.toast.dissolved', { title: collection.title }))
  }
}
</script>

<style scoped>
/* 外壳：侧栏浮在左侧（绝对定位），.library-view 用 margin-left 让位；
   静止布局与原来完全一致，但展开/收起动画只动 transform / opacity，不逐帧重排网格 */
.library-shell {
  position: relative;
  display: block;
  height: 100vh;
  overflow: hidden;
  --sidebar-width: min(220px, 30vw);
  /* 整窗背景：主题纱罩 + 背景图（可用设置替换）+ 底色兜底（阅读页不受影响，自覆恒黑） */
  background: var(--page-veil), var(--page-bg-image) center / cover no-repeat, var(--bg);
  color: var(--text);
}

/* 落定后的展开态：内容让出侧栏宽度（与旧 grid 220px + 1fr 尺寸一致） */
.library-shell.spaces-open .library-view {
  margin-left: var(--sidebar-width);
}

.sidebar-slot {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  display: flex;
  width: var(--sidebar-width);
  padding: 12px 0 12px 12px;
  box-sizing: border-box;
  overflow: hidden;
  opacity: 0;
  transform: translateX(-100%);
  pointer-events: none;
}

.spaces-open .sidebar-slot {
  opacity: 1;
  transform: translateX(0);
  pointer-events: auto;
}

.sidebar-slot > * {
  width: calc(var(--sidebar-width) - 24px);
}

/* 收起走内核画面过渡时：给内容与侧栏各起一个名字，让它们分别被拍成旧/新快照 */
.library-shell.vt-space .library-view {
  view-transition-name: space-content;
}

.library-shell.vt-space .sidebar-slot {
  view-transition-name: space-sidebar;
}

/* 收起后的新状态里侧栏保持原位置只变透明：旧/新快照框一致，滑出动画完全由旧快照的伪元素负责 */
.library-shell.vt-space:not(.spaces-open) .sidebar-slot {
  transform: translateX(0);
  opacity: 0;
}

/* 展开：布局已是一次性落定的窄布局，内容从左侧 -220px 滑回原位（工具栏/网格一起右移到位）；侧栏滑入 */
.space-opening .library-view {
  animation: view-push-open 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.space-opening .sidebar-slot {
  animation: sidebar-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
  pointer-events: none;
}

/* 收起第一步：侧栏滑出；内容先保持窄布局淡出（谷底切宽布局，避免宽度“补全”硬跳） */
.space-closing .sidebar-slot {
  animation: sidebar-out 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
  pointer-events: none;
}

.space-fading-out .library-view {
  animation: view-fade-out 80ms ease-in both;
}

/* 收起第二步：宽布局已落定，内容从淡出谷底淡入（纯透明度 + 轻微上移，不逐帧重排） */
.space-fading-in .library-view {
  animation: view-fade-in 140ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

/* 仅在动画期间申请合成层提示，结束后释放，不长期占显存 */
.space-animating .library-view,
.space-animating .sidebar-slot {
  will-change: transform, opacity;
}

@keyframes view-push-open {
  from { transform: translateX(calc(-1 * var(--sidebar-width))); }
  to { transform: translateX(0); }
}

@keyframes view-fade-out {
  from { opacity: 1; transform: translateY(0); }
  to { opacity: 0; transform: translateY(2px); }
}

@keyframes view-fade-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes sidebar-in {
  from { transform: translateX(-100%); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}

@keyframes sidebar-out {
  from { transform: translateX(0); opacity: 1; }
  to { transform: translateX(-100%); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .space-opening .library-view,
  .space-opening .sidebar-slot,
  .space-closing .sidebar-slot,
  .space-fading-out .library-view,
  .space-fading-in .library-view {
    animation: none;
  }
}

/* —— 侧栏展开/收起动画期间：布局仍是原来的挤压，只暂停毛玻璃重采样与卡片命中计算 ——
   200ms 内换成近似同色的半透明底（视觉几乎无差），结束后立刻恢复玻璃模糊；
   书卡禁止命中，避免网格移动时指针底下卡片反复触发 hover/tilt 过渡抢主线程 */
.library-shell.space-animating .toolbar {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  background: var(--anim-panel-bg);
}

.library-shell.space-animating :deep(.space-sidebar) {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
  background: var(--anim-panel-bg);
}

.library-shell.space-animating .book-grid {
  pointer-events: none;
}

/* 切换 / 退出空间时的内容过渡：只做透明度与 6px 位移，进入新空间不再硬切 */
.space-switching .library-view > .book-grid,
.space-switching .library-view > .state-tip {
  animation: space-content-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes space-content-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .space-switching .library-view > .book-grid,
  .space-switching .library-view > .state-tip {
    animation: none;
  }
}

.library-view {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  color: var(--text);
}

/* —— 合集视图两栏布局：左网格 + 右“继续阅读”栏 ——
   book-grid 原先直接是 .library-view 的 flex 子项（flex:1 占满视口剩余并自滚动）；
   插入 body/main 两层后必须把 flex 高度链逐层传下去（flex:1 + min-height:0），
   否则网格的 flex:1 失去参照而坍缩，一本书都看不见 */
/* 合集视图：网格自己滚（和原来一样），滚动条被推到窗口最右边；
   右侧栏绝对定位，完全不参与滚动 */
.collection-body {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}

.collection-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* 合集内的网格：右边留出右侧栏的位置，卡片比主页略小一档（取中间值） */
.collection-main .book-grid {
  padding-right: 352px;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
}

.collection-side {
  /* 固定在右侧：不随网格滚动，书也就不会跟着动。
     项目没有全局 border-box，这里必须显式声明，否则 padding 会把 320px 撑到 366px，压住最后一列 */
  box-sizing: border-box;
  position: absolute;
  top: 16px;
  right: 16px;
  bottom: 16px;
  width: 320px;
  /* 悬浮玻璃卡片：四周留白，不再贴窗口边缘（原来贴右贴底 + 左侧分隔线） */
  margin: 0;
  padding: 20px 22px;
  border: 1px solid var(--glass-border-soft);
  border-radius: 16px;
  background: var(--glass-bg-strong);
  -webkit-backdrop-filter: blur(22px) saturate(170%);
  backdrop-filter: blur(22px) saturate(170%);
  box-shadow: var(--glass-shadow-strong), inset 0 1px 0 var(--glass-highlight);
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.side-title {
  align-self: flex-start;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* 中间区：立体书 + 书名垂直居中 */
.side-center {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

/* 右栏加宽后，立体书跟着放大一档（只影响合集视图里这一处） */
.side-center :deep(.book-book) {
  transform: scale(1.05);
}

/* 立体书的视觉与交互已迁至 components/library/ContinueReadingBook.vue
   （3D 硬皮封面 + 内页当前阅读页缩略图），此处只保留版式容器 */

.side-nav {
  display: flex;
  justify-content: center;
  gap: 10px;
  margin-top: 0;
  flex-shrink: 0;
}

.side-nav button {
  font-size: 12.5px;
  padding: 5px 12px;
  white-space: nowrap;
}

.side-nav button:disabled {
  opacity: 0.4;
  cursor: default;
}

.side-empty {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--text-muted);
}

/* 窄屏让位给书网格 */
@media (max-width: 860px) {
  .collection-side {
    display: none;
  }
}

/* —— 合集视图头部：布局与标题字号走全局 .collection-head / .collection-title（style.css），
   此处只保留合集页独有的元素排版差异 —— */
.collection-head-info {
  flex: 1;
  min-width: 0;
  display: flex;
  /* meta 与标题垂直中心对齐（参考设置页页头元素的对齐方式），不再按基线对齐 */
  align-items: center;
  gap: 12px;
}

.collection-title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.collection-meta {
  font-size: 12px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.danger-text {
  color: var(--danger);
  flex-shrink: 0;
}

/* 页头右侧动作按钮：与标题争空间时不被压缩变形，间距由 .collection-head 的 gap 统一控制 */
.head-action {
  flex-shrink: 0;
}

.danger-text:hover {
  color: var(--danger-hover);
}

.collection-head {
  /* 头部塞进了导入按钮组：缩紧间距避免挤压标题 */
  gap: 12px;
  /* 右缘与右侧栏对齐（右栏 margin-right 16px） */
  margin-right: 16px;
}

/* 头部的导入胶囊：比文库工具栏那两颗略小一档 */
.head-import {
  padding: 6px 14px;
  font-size: 13px;
  flex-shrink: 0;
}

/* —— 工具行：悬浮胶囊玻璃条（灵动岛那种连续曲率圆角） —— */
/* 悬浮胶囊：不占流，书卡从它下面滚过去，透过玻璃能看见（这就是「半遮」的感觉） */
.toolbar {
  position: absolute;
  z-index: 10;
  top: 12px;
  /* 口径 A（以内容最外沿为准）：合集后排封面左上各探出 12px，内容最外沿是 28px；
     栏两端各外扩 12px 与最外沿齐平并保持左右等长，纯书行时栏比封面外沿各宽 12px。
     右侧仍再让出滚动条宽度，否则胶囊会比卡片多伸出 15px */
  left: 28px;
  right: calc(28px + var(--sbw, 0px));
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  padding: 8px 18px;
  border: 1px solid var(--glass-border);
  border-radius: 22px;
  corner-shape: squircle;
  background: var(--glass-panel-bg);
  -webkit-backdrop-filter: blur(36px) saturate(200%);
  backdrop-filter: blur(36px) saturate(200%);
  box-shadow: var(--glass-shadow), inset 0 1px 0 var(--glass-highlight);
}

/* 首行即工具栏：Mac 隐藏标题栏后需给红绿灯留出左侧避让 */
:global(.platform-mac) .toolbar {
  padding-left: 84px;
}

/* 空间入口：小椭圆按钮，与玻璃胶囊同材质，位于搜索框左侧 */
.space-entry,
.recent-entry {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--glass-border-soft);
  border-radius: 999px;
  background: var(--glass-bg);
  color: var(--text-secondary);
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
}

.space-entry svg,
.recent-entry svg {
  width: 17px;
  height: 17px;
}

.space-entry:hover,
.recent-entry:hover {
  background: var(--glass-bg-hover);
  color: var(--text);
}

.space-entry.active,
.recent-entry.active {
  color: var(--brand);
  border-color: color-mix(in srgb, var(--brand) 50%, transparent);
  background: var(--glass-bg-hover);
}

.space-entry:focus-visible,
.recent-entry:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.search-input {
  /* 搜索框吃掉中间空白，避免胶囊两端各一坨控件、中间一大段空 */
  flex: 1;
  min-width: 180px;
  max-width: none;
  border-radius: 12px;
}

/* 导入入口：紧贴搜索框右侧，胶囊造型 */
.import-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.pill {
  border-radius: 999px;
  padding: 7px 18px;
  white-space: nowrap;
}

.toolbar-group {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.sort-select {
  /* 触发器的 min-width 由组件读取该变量（默认 160px），工具栏保持紧凑 */
  --select-min-width: 108px;
}

.order-btn {
  font-size: 12.5px;
  padding: 6px 10px;
  color: var(--text-secondary);
  border-radius: 12px;
}

/* 右侧两个文字入口也给同样的圆角，和框式控件对齐（不再一个圆一个方） */
.ghost,
.settings-link {
  border-radius: 12px;
}

.result-count {
  font-size: 12px;
  color: var(--text-muted);
  min-width: 40px;
}

.settings-link {
  font-size: 13.5px;
  color: var(--text-secondary);
  text-decoration: none;
  padding: 7px 12px;
  border-radius: var(--radius);
  transition: background-color 0.15s ease, color 0.15s ease;
}

.settings-link:hover {
  background: var(--surface-2);
  color: var(--text);
}

/* —— 状态与网格 —— */
.state-tip {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color: var(--text-muted);
  font-size: 14px;
}

.state-tip p {
  margin: 0;
}

.empty-actions {
  display: flex;
  gap: 10px;
}

/* 首页网格：顶部留出悬浮胶囊的位置，滚动时内容从胶囊下面穿过 */
.library-view > .book-grid {
  padding-top: 86px;
}

.book-grid {
  flex: 1;
  overflow-y: auto;
  /* 滚动屏蔽层的定位基准（见 .scroll-shield） */
  position: relative;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  /* 32px 行/列间距是合集卡的视觉基准：合集后排封面向左上探出 12px，
     两者相减后相邻合集之间保留 20px 可见背景，一排合集不会被看成连成一片。
     auto-fill + minmax(160px,1fr) 下 gap 变大意味着总间距占宽增加，列数仍为 6 列，
     代价是每列的 1fr 被摊薄：列宽从 ≈178px 收窄到 ≈168px，封面同比缩小约 5.6% */
  gap: 32px;
  padding: 24px 40px;
  /* 卡片按自身内容高度排列，避免同行等高拉伸出底部空白 */
  align-items: start;
  /* 容器被 flex:1 撑满视口高度时，默认 align-content:stretch 会把多余空间
     摊给每条行轨道，行高被拉长、卡片停在行顶，视觉上像行间距巨大；
     改为 start 让行轨道只占内容高度，从顶部紧密排列 */
  align-content: start;
}

/* 滚动屏蔽层：滚动期间挡住整个网格的指针命中，防止鼠标停着不动时，
   卡片从指针底下依次经过而逐个触发 hover（观感就是「图片自己在动」）。
   以前是给 246 张卡逐个切 pointer-events/transition（实测切一次 50–105ms，
   每轮滚动开始和结束都要卡一下），现在只切这一个节点的 display，成本≈0。
   绝对定位的网格子项不参与轨道排布，不会占掉一格 */
.scroll-shield {
  position: absolute;
  inset: 0;
  z-index: 60;
  display: none;
}

.scroll-shield.active {
  display: block;
}

.cover-progress {
  padding: 8px 40px;
  font-size: 12px;
  color: var(--text-secondary);
  background: var(--surface);
  border-top: 1px solid var(--border);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.empty-inline {
  grid-column: 1 / -1;
  margin: 0;
  padding: 48px 0;
  text-align: center;
  font-size: 14px;
  color: var(--text-muted);
}

.toast {
  position: fixed;
  top: 20px;
  right: 20px;
  z-index: 200;
  padding: 10px 18px;
  border-radius: var(--radius);
  background: var(--toast-bg);
  color: var(--toast-text);
  font-size: 13px;
  box-shadow: var(--shadow-md);
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.25s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
}
</style>

<style>
/* 非 scoped：View Transitions 的伪元素挂在 document 根上，scoped 选择器打不到。
   收起时旧帧（窄排版 + 侧栏）与新帧（宽排版）同时存在并交叉溶解，中间没有空白帧。
   侧栏旧帧单独向左滑出；内容旧帧微左移淡出、新帧轻微上移淡入。 */
::view-transition-group(space-content),
::view-transition-group(space-sidebar) {
  animation-duration: 230ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}

::view-transition-old(space-sidebar) {
  animation: vt-sidebar-out 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

::view-transition-new(space-sidebar) {
  animation: none;
  opacity: 0;
}

::view-transition-old(space-content) {
  animation: vt-content-out 230ms ease both;
}

::view-transition-new(space-content) {
  animation: vt-content-in 230ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes vt-sidebar-out {
  from {
    transform: translateX(0);
    opacity: 1;
  }
  to {
    transform: translateX(-105%);
    opacity: 0;
  }
}

@keyframes vt-content-out {
  from {
    opacity: 1;
    transform: translateX(0);
  }
  to {
    opacity: 0;
    transform: translateX(-14px);
  }
}

@keyframes vt-content-in {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  ::view-transition-group(*),
  ::view-transition-old(*),
  ::view-transition-new(*) {
    animation-duration: 0s !important;
  }
}
</style>
