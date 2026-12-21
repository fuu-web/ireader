<template>
  <!-- 形态分流：文字型 EPUB 走独立阅读器；其余（PDF/CBZ/MOBI/图片型 EPUB）走下方 canvas 管线。
       readerKind 未解析（首帧）时只渲染加载层，绝不让 pdf.js 在错误的书上抢跑 -->
  <EpubReaderView v-if="readerKind === 'epubText'" :book-id="routeBookId" />
  <div
    v-else
    ref="rootEl"
    class="reader-view"
    @wheel="onWheel"
    @mousemove="onMouseMove"
    @mousedown="onMouseDown"
    @mouseup="onMouseUp"
  >
    <header class="top-bar" :class="{ visible: barsVisible }">
      <button class="icon-btn" @click="goBack">{{ t('common.back') }}</button>
      <span class="title">{{ bookTitle }}</span>
      <button
        class="book-nav"
        :disabled="prevBookId == null"
        :aria-label="t('reader.prevBookTitle')"
        @click="switchBook(-1)"
      >
        {{ t('reader.prevBook') }}
      </button>
      <button
        class="book-nav"
        :disabled="nextBookId == null"
        :aria-label="t('reader.nextBookTitle')"
        @click="switchBook(1)"
      >
        {{ t('reader.nextBook') }}
      </button>
      <div class="controls">
        <button @click="reader.setMode(reader.mode === 'single' ? 'double' : 'single')">
          {{ reader.mode === 'single' ? t('reader.single') : t('reader.double') }}
        </button>
        <!-- 单本封面单独成页：单页模式该值无视觉效果，故仅双页渲染；文字即当前生效态 -->
        <button
          v-if="reader.mode === 'double'"
          class="cover-single"
          @click="reader.setCoverSinglePage(!reader.coverSinglePage)"
        >
          {{ reader.coverSinglePage ? t('reader.coverSolo') : t('reader.coverPair') }}
        </button>
        <SelectMenu
          class="direction-select"
          :model-value="reader.isAutoLayout ? 'auto' : reader.direction"
          :options="DIRECTION_OPTIONS"
          :label="t('reader.direction')"
          @change="onDirectionSelect"
          @open="pinBars"
          @close="unpinBars"
          @trigger-enter="openDirectionTip"
          @trigger-leave="closeTip"
        />
        <div class="zoom-wrap">
          <SelectMenu
            class="zoom-select"
            :model-value="reader.zoomMode"
            :options="ZOOM_MODE_OPTIONS"
            :label="t('reader.zoom')"
            @change="onZoomSelect"
            @open="onZoomMenuOpen"
            @close="unpinBars"
            @trigger-enter="openZoomTip"
            @trigger-leave="closeTip"
          />
          <!-- 缩放相关的小字提示（长条页退化 / ttb 固定适宽）：贴在菜单正下方，4s 自动消失 -->
          <Transition name="zoom-note">
            <p v-if="zoomNote" class="zoom-note">{{ zoomNote }}</p>
          </Transition>
        </div>
        <!-- AI 框选翻译：按钮 + 动作下拉（全部隐藏 / 全部折叠 / 全部展开） -->
        <AiReaderMenu
          ref="aiMenuRef"
          :ready="aiReady"
          :active="ai.selecting"
          :has-records="hasAiRecords"
          :hidden-all="ai.hiddenAll"
          :page-busy="ai.pageBusy !== null"
          @toggle="onAiButton"
          @translate-page="onTranslateWholePage"
          @hide-all="onAiHideAll"
          @collapse-all="onAiCollapseAll"
          @expand-all="onAiExpandAll"
          @open="onAiMenuOpen"
          @close="onAiMenuClose"
          @trigger-enter="openAiTip"
          @trigger-leave="closeTip"
        />
        <button
          :aria-label="t('reader.fullscreen')"
          @click="toggleFullscreen"
          @pointerenter="openFullscreenTip"
          @pointerleave="closeTip"
          @focus="openFullscreenTip"
          @blur="closeTip"
        >⛶</button>
      </div>
    </header>

    <div ref="pageAreaEl" class="page-area" :class="{ 'is-vertical': isVertical }">
      <!-- 打开失败：补「重试」，与「返回文库」并列 -->
      <div v-if="loadError" class="state-tip">
        <p>{{ t('reader.loadFailed', { message: loadError }) }}</p>
        <div class="state-actions">
          <button @click="retryOpen">{{ t('common.retry') }}</button>
          <button @click="goBack">{{ t('reader.backToLibrary') }}</button>
        </div>
      </div>
      <!-- 连续 3 页失败：顶部玻璃提示（本次会话关掉后不再弹） -->
      <Transition name="broken">
        <div v-if="brokenBanner" class="broken-banner" role="status">
          <span class="broken-text">{{ t('reader.partialBroken') }}</span>
          <button @click="retryAllFailed">{{ t('common.retry') }}</button>
          <button class="broken-close" :aria-label="t('common.close')" @click="dismissBroken">
            ✕
          </button>
        </div>
      </Transition>
      <!-- 上→下：纵向连续滚动，不播翻页动画，行间固定间隙 -->
      <VerticalScrollView
        v-if="!loadError && isVertical && verticalSource && reader.doc"
        ref="verticalRef"
        :rows="verticalRows"
        :initial-page="initialVerticalPage"
        :initial-offset="reader.anchorOffset"
        :sizing="verticalSizing"
        :source="verticalSource"
        :ai-book-title="aiBookTitle"
        :ai-selectable="ai.selecting"
        :ai-visible="!aiOverlayHidden"
        :ai-page-offset="0"
        @page-change="onVerticalPageChange"
        @offset="reader.setAnchorOffset"
        @turn="verticalStep"
      />
      <template v-else-if="!loadError && reader.doc">
        <!-- margin:auto：内容小于视口时居中，超出视口时可滚动到边缘 -->
        <div ref="pageContentEl" class="page-content">
          <div
            v-for="(page, i) in currentDisplayPages"
            :key="i"
            class="page-wrap"
          >
            <!-- key 用索引：单双页切换时同位置 canvas 复用同一 DOM，配合 pdf 层的自动取消正确工作 -->
            <canvas :ref="(el) => setCanvasRef(i, el)" />
            <!-- 单页失败占位：只盖这一页，翻页 / 其它页照常 -->
            <div v-if="failedPages.has(page)" class="page-failed">
              <span class="page-failed-icon" aria-hidden="true">⚠</span>
              <p>{{ t('reader.pageLoadFailed', { page }) }}</p>
              <button @click.stop="retryPage(page)">{{ t('common.retry') }}</button>
            </div>
            <!-- AI 译文覆盖层：与页盒同尺寸，按真实页码命中本页记录 -->
            <AiTranslationLayer
              :page="page"
              :book-title="bookTitle"
              :selectable="ai.selecting"
              :visible="!aiOverlayHidden"
            />
          </div>
        </div>
        <div class="hotzone hotzone-left" @click="onHotzoneClick('left')" />
        <div class="hotzone hotzone-right" @click="onHotzoneClick('right')" />
      </template>
      <!-- 打开中 / 首帧未上屏：居中玻璃胶囊（不遮画面以外的信息，<8s 只报进度） -->
      <div v-if="showLoadOverlay" class="load-overlay">
        <div class="load-card">
          <p class="load-title">{{ loadTitle }}</p>
          <div class="load-bar" :class="{ 'is-indeterminate': loadFraction === null }">
            <i :style="loadFraction === null ? undefined : { width: `${loadPercent}%` }" />
          </div>
          <p v-if="slowOpen" class="load-note">{{ t('reader.epubStillWorking') }}</p>
          <div v-if="verySlowOpen" class="load-actions">
            <button @click="retryOpen">{{ t('common.retry') }}</button>
            <button @click="goBack">{{ t('reader.backToLibrary') }}</button>
          </div>
        </div>
      </div>
    </div>

    <!-- 连续框选状态提示：不提示的话，用户框完一处会以为已退出，点页面就多出一个空框 -->
    <Transition name="zoom-note">
      <div v-if="ai.selecting && !loadError" class="ai-select-hint">
        <span class="ai-select-dot" aria-hidden="true" />
        {{ t('ai.selectingHint') }}
      </div>
    </Transition>

    <footer class="bottom-bar" :class="{ visible: barsVisible }">
      <span class="page-indicator">{{ currentPageLabel }} / {{ reader.numPages }}</span>
      <button
        class="nav-btn"
        :disabled="reader.currentIndex <= 0"
        @click="onNavStep(-1)"
      >
        {{ t('reader.prevPage') }}
      </button>
      <input
        class="page-slider"
        type="range"
        min="0"
        :max="Math.max(0, reader.spreads.length - 1)"
        :value="reader.currentIndex"
        @input="onSlide"
        @change="onSlideEnd"
      />
      <!-- 拖动预览：长图一页占多屏，纯数字页码在拖动时完全没有参考价值 -->
      <div v-if="previewSrc" class="page-preview" aria-hidden="true">
        <img :src="previewSrc" alt="" />
        <span>{{ previewPage }} / {{ reader.numPages }}</span>
      </div>
      <button
        class="nav-btn"
        :disabled="reader.currentIndex >= reader.spreads.length - 1"
        @click="onNavStep(1)"
      >
        {{ t('reader.nextPage') }}
      </button>
    </footer>

    <!-- 选词 / 未启用提示：底部上方居中胶囊，自动淡出 -->
    <div v-if="aiNotice" class="ai-notice">{{ aiNotice }}</div>

    <!-- 提示浮层：Teleport 到 body，顶栏毛玻璃的固定包含块不影响坐标；同一视图只挂一个实例 -->
    <CardTip
      :visible="tipAnchor !== null"
      :anchor="tipAnchor"
      :text="tipText"
      :placement="tipPlacement"
      :align="tipAlign"
      @dismiss="closeTip"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Direction, ZoomMode } from '../../shared/types'
import { useReaderStore } from '../stores/reader'
import { useLibraryStore } from '../stores/library'
import { useSettingsStore } from '../stores/settings'
import { ipc } from '../services/ipc'
import { findSpreadIndexByPage } from '../services/spread'
import { getFromCache, putToCache, removeFromCache, clearCache } from '../services/pageCache'
import {
  probePageSizes,
  SMART_LONG_PAGE_RATIO,
  type PageSize,
} from '../services/pageSize'
import { isLongPage, planSmartPair } from '../services/smartFit'
import { imagePageUrl } from '../services/imagePage'
import { getPdfPageThumb } from '../services/pageThumbnail'
import type { SelectOption } from '../services/selectMenu'
import SelectMenu from '../components/ui/SelectMenu.vue'
import CardTip from '../components/ui/CardTip.vue'
import VerticalScrollView from '../components/reader/VerticalScrollView.vue'
import { useHoverTip } from '../components/ui/useHoverTip'
import {
  cancelPageRender,
  renderPageToCanvas,
  type PageDocument,
  type RenderPageOptions,
} from '../services/pageRenderer'
import { BURST_SETTLE_MS, canReplayBurst, PDF_ANIM_BUDGET_MS, TurnPolicy } from '../services/turnPolicy'
import { resolveReaderKind, type ReaderKind } from '../services/readerKind'
import { createPageDocumentSource } from '../services/verticalSource'
import type { VerticalPageSource, VerticalRow, VerticalSizing } from '../services/verticalLayout'
import { cancelTurnCurl, isTurnCurlActive, playTurnCurl } from '../services/turnAnimator'
import {
  attachTurnCover,
  doubleRaf,
  isTurnCoverActive,
  removeTurnCover,
} from '../services/turnCover'
import { startTracking, stopTracking, setTrackingPaused } from '../services/readingTracker'
import {
  normalizeWheelDelta,
  stepShiftWheelScroll,
  stepWheelScroll,
  type WheelScrollState,
} from '../services/wheelScroll'
import EpubReaderView from './EpubReaderView.vue'
import AiTranslationLayer from '../components/reader/AiTranslationLayer.vue'
import AiReaderMenu from '../components/reader/AiReaderMenu.vue'
import { useAiNotice } from '../components/reader/useAiNotice'
import { appLocale, t } from '../i18n'
import { localizeError } from '../i18n/errors'
import { compareTitles } from '../services/libraryList'
import { useAiTranslationStore } from '../stores/aiTranslation'
import {
  exitFullscreen,
  exitedFullscreenRecently,
  isFullscreen,
  toggleFullscreen,
} from '../services/fullscreen'
import { resolveReaderEsc } from '../services/readerEsc'
import {
  dprKey,
  forceRepaint,
  renderTargetSize,
  SHARPNESS_FIX,
  watchDevicePixelRatio,
} from '../services/renderGeometry'
import { sampleReaderSharpness } from '../services/sharpnessProbe'

const route = useRoute()
const router = useRouter()
const reader = useReaderStore()
const library = useLibraryStore()
const settingsStore = useSettingsStore()
const ai = useAiTranslationStore()

/** 当前路由书 id（NaN 表示无有效参数，仅在 reader 路由下有意义） */
const routeBookId = computed(() => Number(route.params.bookId))
/**
 * 阅读器形态：null = 尚未解析（首帧只渲染加载层）。
 * 文字型 EPUB 走 EpubReaderView，其余一律走本视图的 canvas 管线（含图片型 EPUB）。
 */
const readerKind = ref<ReaderKind | null>(null)
/** 文字型 EPUB：本视图中所有「PDF 链」都必须让路的唯一判据 */
const isEpubText = computed(() => readerKind.value === 'epubText')

// 顶栏缩放下拉：custom 档位仅在生效时出现，标签带上实际百分比；
// 上→下连续滚动固定适宽（PRD R4b：ttb 只认适宽），其余档位置灰但仍展示，避免菜单项跳动
const ZOOM_MODE_OPTIONS = computed<SelectOption<ZoomMode>[]>(() => {
  const lockedToWidth = isVertical.value
  const options: SelectOption<ZoomMode>[] = [
    // 智能分辨：整页完整可见（单页 contain，双页合并盒共用 scale），首位是默认档
    { value: 'smart', label: t('reader.smartFit'), disabled: lockedToWidth },
    { value: 'fitWidth', label: t('reader.fitWidth') },
    { value: 'fitHeight', label: t('reader.fitHeight'), disabled: lockedToWidth },
    { value: 'original', label: t('reader.original'), disabled: lockedToWidth },
  ]
  if (reader.zoomMode === 'custom') {
    options.push({
      value: 'custom',
      label: t('reader.customZoom', { percent: Math.round(reader.zoomScale * 100) }),
      disabled: lockedToWidth,
    })
  }
  return options
})

// 阅读方向：四档（智能切换 / 左→右 / 右→左 / 上→下）
// 智能档只写「智能切换」四个字：顶栏空间紧，带上括号里的当前方向会挤掉相邻控件。
// 「现在是哪边」由两处承担——切换瞬间的小字提示，以及悬停提示里的「当前：上→下」。
type DirectionChoice = Direction | 'auto'

/** 方向的文案键必须是有限联合：用 string 再 as 断言，改键名时编译期不会报错，线上会直接显示键名 */
type AxisLabelKey = 'reader.dirLtr' | 'reader.dirRtl' | 'reader.dirTtb'

const AXIS_LABEL_KEY: Record<Direction, AxisLabelKey> = {
  ltr: 'reader.dirLtr',
  rtl: 'reader.dirRtl',
  ttb: 'reader.dirTtb',
}

const DIRECTION_OPTIONS = computed<SelectOption<DirectionChoice>[]>(() => [
  { value: 'auto', label: t('reader.dirAuto') },
  { value: 'ltr', label: t('reader.dirLtr') },
  { value: 'rtl', label: t('reader.dirRtl') },
  { value: 'ttb', label: t('reader.dirTtb') },
])

/** r 键循环顺序：ltr → rtl → ttb */
const DIRECTION_CYCLE: Direction[] = ['ltr', 'rtl', 'ttb']

const barsVisible = ref(false)
/**
 * 定时器句柄：浏览器的 setTimeout 返回值实现了 refresh()（重新开始计时），
 * 但 TS 的 DOM 类型里没有声明，这里补上可选签名。
 */
type RefreshableTimer = ReturnType<typeof setTimeout> & { refresh?: () => void }
let hideTimer: RefreshableTimer | null = null
/** 顶栏下拉展开期间锁定可见：鼠标在触发器上移动会反复触发 showBarsTemporarily，只清一次计时器不够 */
let barsPinned = false
/** AI 选词期间抑制工具栏：框选需要完整画面，这段时间任何唤出请求都丢弃 */
let barsSuppressedByAi = false

// —— 顶栏悬停提示：复用书卡的 CardTip 浮层，浮层 Teleport 到 body 不受顶栏毛玻璃包含块影响 ——
const { tipAnchor, tipText, tipPlacement, tipAlign, openTip, openTipAt, closeTip } = useHoverTip()

/** 顶栏图标按钮提示：向下展开、水平居中（上一本 / 下一本自带文字，不做提示） */
function openFullscreenTip(event: PointerEvent | FocusEvent) {
  openTip(event, t('reader.fullscreen'))
}

/** 下拉触发器提示：锚点由 SelectMenu 透出（组件内部已过滤触屏与不可见焦点） */
function openZoomTip(anchor: HTMLElement) {
  openTipAt(anchor, t('reader.zoom'))
}

// —— 缩放相关小字提示（菜单正下方，4s 自动消失）——
// 两种来源共用同一个槽位：长条页退化、ttb 固定适宽。不用 toast，避免盖住画面
const zoomNote = ref('')
let zoomNoteTimer: ReturnType<typeof setTimeout> | null = null

function showZoomNote(text: string): void {
  zoomNote.value = text
  if (zoomNoteTimer) clearTimeout(zoomNoteTimer)
  zoomNoteTimer = setTimeout(() => {
    zoomNoteTimer = null
    zoomNote.value = ''
  }, ZOOM_NOTE_MS)
}

/** 缩放下拉展开：ttb 下解释为什么只有「适宽」可选 */
function onZoomMenuOpen(): void {
  pinBars()
  if (isVertical.value) showZoomNote(t('reader.smartFitUnavailableTtb'))
}

function openDirectionTip(anchor: HTMLElement) {
  // 智能模式下顶栏只写「智能切换」四个字，当前实际方向放在悬停提示里——既不占空间，也不丢信息
  if (!reader.isAutoLayout) {
    openTipAt(anchor, t('reader.direction'))
    return
  }
  openTipAt(
    anchor,
    t('reader.directionCurrent', {
      dir: t(AXIS_LABEL_KEY[reader.effectiveDirection]),
    })
  )
}

/** AI 按钮提示：锚点由 AiReaderMenu 透出（不随顶栏按钮文字长度变化） */
function openAiTip(anchor: HTMLElement) {
  openTipAt(anchor, t('ai.readerHint'))
}

// 顶栏淡出后按钮已不可见：提示框同步收起，不悬浮在空处
watch(barsVisible, (visible) => {
  if (!visible) closeTip()
})

// —— AI 框选翻译：仅横向单/双页；状态全在 store，视图只负责入口与交互隔离 ——
/** AI 可用 = 总开关开启且选中了有效的模型配置 */
const aiReady = computed(() => {
  const settings = settingsStore.settings.ai
  return (
    settings.enabled &&
    settings.providers.some((p) => p.id === settings.activeProviderId)
  )
})
const hasAiRecords = computed(() => ai.records.length > 0)

/** 下拉组件句柄：进选词前需要强制收起已展开的菜单 */
const aiMenuRef = ref<InstanceType<typeof AiReaderMenu> | null>(null)

/** 底部提示胶囊：选词提示与「未启用」提示共用，自动淡出 */
const { text: aiNotice, show: showAiNotice, clear: clearAiNotice } = useAiNotice()

// 退出选词（再次点按钮 / Esc / 框选完成）统一收起提示并解除工具栏抑制（保持隐藏）
watch(
  () => ai.selecting,
  (on) => {
    if (!on) {
      clearAiNotice()
      exitAiSelectUi()
    }
  }
)

/** 进入 / 退出选词：进入即隐藏工具栏（选词期间不可唤出），退出后保持隐藏 */
function toggleAiSelect(): void {
  if (ai.selecting) {
    ai.endSelect()
    return
  }
  ai.beginSelect()
  enterAiSelectUi()
  showAiNotice(t('ai.selectHint'))
}

/** 按钮不做真 disabled：禁用态下需要能弹出「去配置」提示 */
function onAiButton(): void {
  if (!aiReady.value) {
    showAiNotice(t('ai.disabledTip'))
    return
  }
  toggleAiSelect()
}

/**
 * 整页翻译：把当前页整张图发出去，一次拿回多处文字的框与译文。
 * 只在横向视图可用——纵向视图的 canvas 在 VerticalScrollView 内部，这里取不到，
 * 硬取会翻出一个看不见的画布，发出去的是上一页的图。
 */
async function onTranslateWholePage(): Promise<void> {
  if (!aiReady.value) {
    showAiNotice(t('ai.disabledTip'))
    return
  }
  if (isVertical.value) {
    showAiNotice(t('ai.wholePageHorizontalOnly'))
    return
  }
  const page = reader.spreads[reader.currentIndex]?.firstPage
  const canvas = canvasEls.value[0]
  if (!page || !canvas) return
  try {
    const result = await ai.translateWholePage({ page, canvas, bookTitle: bookTitle.value })
    if (result.empty) showAiNotice(t('ai.wholePageEmpty'))
    else if (result.saved > 0) showAiNotice(t('ai.wholePageDone', { count: result.saved }))
  } catch (e) {
    showAiNotice(localizeError(e))
  }
}

// —— 动作下拉：弹层与关闭路径由 AiReaderMenu 自管，视图只接动作与顶栏 pin ——
/** 展开期间顶栏常显：鼠标在触发器上移动会反复触发 showBarsTemporarily，只清计时器不够 */
function onAiMenuOpen(): void {
  pinBars()
}

/** 所有关闭路径（选动作 / 点外部 / Esc）都汇到这里，解除 pin 并恢复自动隐藏 */
function onAiMenuClose(): void {
  unpinBars()
}

function onAiHideAll(): void {
  ai.hideAll()
}

function onAiCollapseAll(): void {
  void ai.collapseAll()
}

function onAiExpandAll(): void {
  void ai.expandAll()
}

/**
 * 译文覆盖层门控（单点）：渲染中与卷曲动画中一律不显示，之后当前页还要再停留
 * AI_OVERLAY_SETTLE_MS 才恢复显示——连翻时每轮渲染/动画都会重置计时，
 * 只有真正停手 20ms 才让译文框出现，避免框随动画在页面上闪现抖动。
 */
const AI_OVERLAY_SETTLE_MS = 20
/** 缩放小字提示驻留时长（长条页退化 / ttb 固定适宽） */
const ZOOM_NOTE_MS = 4000
/** smart 档位 resize 重算防抖：比常规档位更短（PRD 要求 ≤100ms 量级的重排响应） */
const SMART_RECALC_DEBOUNCE_MS = 120
/** 常规档位 resize 重算防抖：不卡与不抖的折中 */
const RESIZE_DEBOUNCE_MS = 200
/** 打开耗时分级：>8s 追加说明，>30s 给出重试 / 返回 */
const LOAD_SLOW_MS = 8000
const LOAD_VERY_SLOW_MS = 30000
/** 连续失败多少页后提示「本书部分页面无法加载」 */
const BROKEN_PAGE_STREAK = 3
/** 门控持有数：渲染与动画可能交错，计数归零才开始停留计时 */
let aiOverlayHolds = 0
/** 停留计时器：非空 = 仍在等当前页「稳住」 */
let aiOverlayTimer: ReturnType<typeof setTimeout> | null = null
/** 门控结果（响应式）：为真时译文框根本不渲染——只靠 opacity 淡出会留下「先渲染一帧再消失」的闪烁 */
const aiOverlayHidden = ref(false)

function syncAiOverlayFading(): void {
  const hidden = aiOverlayHolds > 0 || aiOverlayTimer !== null
  aiOverlayHidden.value = hidden
  rootEl.value?.classList.toggle('ai-overlay-fading', hidden)
}

function clearAiOverlaySettle(): void {
  if (aiOverlayTimer === null) return
  clearTimeout(aiOverlayTimer)
  aiOverlayTimer = null
}

/** 开始 / 重置停留计时：门控未撤时不计时（撤出时会重新起算） */
function startAiOverlaySettle(): void {
  clearAiOverlaySettle()
  if (aiOverlayHolds > 0) return
  aiOverlayTimer = setTimeout(() => {
    aiOverlayTimer = null
    syncAiOverlayFading()
  }, AI_OVERLAY_SETTLE_MS)
}

/** 进入门控：立刻淡出，并作废尚未到期的停留计时（新画面即将上屏） */
function holdAiOverlay(): void {
  aiOverlayHolds++
  clearAiOverlaySettle()
  syncAiOverlayFading()
}

/** 退出门控：计数归零后重新开始 100ms 停留计时 */
function releaseAiOverlay(): void {
  aiOverlayHolds = Math.max(0, aiOverlayHolds - 1)
  startAiOverlaySettle()
  syncAiOverlayFading()
}

/** 兜底：门控持有数意外失衡时直接撤掉门控，避免译文框永久隐身 */
function resetAiOverlayGate(): void {
  aiOverlayHolds = 0
  clearAiOverlaySettle()
  syncAiOverlayFading()
}

/** 播卷曲并把译文覆盖层一并门控：动画落定后才允许进入 100ms 停留计时 */
function playTurnCurlHoldingAi(options: Parameters<typeof playTurnCurl>[0]): void {
  holdAiOverlay()
  const curl = playTurnCurl(options)
  void curl.done.then(() => releaseAiOverlay())
}

const loadError = ref('')

// —— 打开态（T08）：首帧上屏前一直是「打开中」，胶囊盖在黑屏上，避免 >300ms 纯黑 ——
/** 首屏是否已有一帧内容上屏（false 时显示加载胶囊） */
const firstFramePainted = ref(false)
/** 本次打开已渲染的首屏页数 / 首屏总页数（确定进度，不做假百分比） */
const firstSpreadPainted = ref(0)
const firstSpreadTarget = ref(0)
const slowOpen = ref(false)
const verySlowOpen = ref(false)
let slowOpenTimer: ReturnType<typeof setTimeout> | null = null
let verySlowOpenTimer: ReturnType<typeof setTimeout> | null = null

/** 加载胶囊显示条件：形态未解析 / 文档未就绪 / 首帧未上屏，且没有落到错误页 */
const showLoadOverlay = computed(
  () => !loadError.value && (!readerKind.value || !reader.doc || !firstFramePainted.value)
)

/** 标题未知（冷启动书库未加载）时退回通用「加载中」，避免出现「正在打开《加载中…》」 */
const loadTitle = computed(() => {
  const title = bookTitle.value
  return title ? t('reader.epubOpening', { title }) : t('reader.loading')
})

/** 确定进度：首屏未知（页表阶段）返回 null ⇒ 走不确定扫光 */
const loadFraction = computed<number | null>(() => {
  if (firstSpreadTarget.value <= 0) return null
  return Math.min(1, firstSpreadPainted.value / firstSpreadTarget.value)
})
const loadPercent = computed(() =>
  loadFraction.value === null ? 0 : Math.max(4, Math.round(loadFraction.value * 100))
)

function startOpenWatch(): void {
  stopOpenWatch()
  slowOpen.value = false
  verySlowOpen.value = false
  slowOpenTimer = setTimeout(() => (slowOpen.value = true), LOAD_SLOW_MS)
  verySlowOpenTimer = setTimeout(() => (verySlowOpen.value = true), LOAD_VERY_SLOW_MS)
}

function stopOpenWatch(): void {
  if (slowOpenTimer) clearTimeout(slowOpenTimer)
  if (verySlowOpenTimer) clearTimeout(verySlowOpenTimer)
  slowOpenTimer = null
  verySlowOpenTimer = null
  slowOpen.value = false
  verySlowOpen.value = false
}

// —— 单页失败（T08）：只影响该页，不阻塞翻页 ——
const failedPages = ref<Set<number>>(new Set())
/** 连续失败计数：任一次成功即归零 */
let failureStreak = 0
const brokenBanner = ref(false)
/** 本次会话关掉后不再弹（内存标记，不落盘） */
let brokenBannerDismissed = false

/** 与 currentDisplayPages 按索引一一对应的 canvas 引用 */
const canvasEls = ref<(HTMLCanvasElement | null)[]>([])
/** 渲染序号：翻页时递增，旧的异步渲染循环据此自我中止 */
let renderSeq = 0
/** 渲染闸门：pdf.js 渲染任务不可取消，串行化避免连点时每轮输入都提交整组渲染 */
let renderChain: Promise<void> = Promise.resolve()
/** 预取序号：翻页后作废旧的邻组预取循环 */
let prefetchSeq = 0
const pageAreaEl = ref<HTMLElement | null>(null)
/** 滚轮手势状态：纵向与 Shift 共用；横向纯移动不写入该状态 */
let wheelScrollState: WheelScrollState = {
  edgeAccum: 0,
  turnedInGesture: false,
  lastEventAt: 0,
  lastDir: 0,
}

// —— 翻页动画（仿真纸张卷曲，turnAnimator 单例）——
/** 屏幕当前已绘制页组（动画基准）；null = 尚未绘制 */
let shown: { index: number; firstPage: number; navCount: number } | null = null
/** 请求世代号：新请求到达即递增，旧轮次在检查点退出 */
let turnGen = 0
/** 书本已打开并完成首帧渲染 */
let bookReady = false
const policy = new TurnPolicy()
// 连翻补播会话：连翻首帧快照 + 起点页，停手后补播唯一一次卷曲（与滑块松手补播同构）。
// 首帧快照同时充当「补播遮罩」：连翻期把阅读区冻结在起点画面，避免先闪目标页再播旧页卷曲
let burstFromSnap: HTMLCanvasElement | null = null
let burstFromViewport: boolean | null = null
let burstStartIndex: number | null = null
let burstSettleTimer: ReturnType<typeof setTimeout> | null = null
/** 会话级译文框门控是否已持有（遮罩期译文框不得浮在冻结画面上） */
let burstAiHeld = false
/** 停手后延迟预取：连翻期间主线程优先服务当前页 */
const PREFETCH_DELAY_MS = 150
/** 当前在飞预取画布：只作废 token 无法中止已提交的渲染，必须按画布取消 */
let prefetchCanvas: HTMLCanvasElement | null = null
/** 停手后延迟启动预取的计时器 */
let prefetchTimer: ReturnType<typeof setTimeout> | null = null
const rootEl = ref<HTMLElement | null>(null)
const pageContentEl = ref<HTMLElement | null>(null)

const reducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

const bookTitle = computed(
  () => library.books.find((b) => b.id === reader.bookId)?.title ?? ''
)

/** 纵向覆盖层书名：AI 未启用时传空（不挂覆盖层），避免每页白挂一个组件 */
const aiBookTitle = computed(() => (aiReady.value ? bookTitle.value : ''))

const currentDisplayPages = computed(
  () => reader.spreads[reader.currentIndex]?.displayOrder ?? []
)

const currentPageLabel = computed(
  () => reader.spreads[reader.currentIndex]?.firstPage ?? 0
)

// —— 上→下（ttb）：纵向连续滚动，全部交由 VerticalScrollView 接管 ——
// 用 effectiveDirection 而不是 direction：智能模式下 direction 只是横向页序口径，
// 真正决定「现在该用哪个视图」的是当前页所在段的轴
const isVertical = computed(() => reader.effectiveDirection === 'ttb')
const verticalRef = ref<InstanceType<typeof VerticalScrollView> | null>(null)

/**
 * 自动切换的可解释性：智能模式下跨段换轴时给一次小字提示。
 * 手动切方向不提示——那是用户自己点的，画面变了不需要解释；自动变的必须解释，否则会被当成 bug。
 * 复用缩放下拉的小字槽位（4s 自动消失），不弹 toast 遮挡画面。
 */
watch(isVertical, () => {
  if (!reader.isAutoLayout) return
  const axis =
    reader.effectiveDirection === 'ttb'
      ? t('reader.dirTtb')
      : reader.effectiveDirection === 'rtl'
        ? t('reader.dirRtl')
        : t('reader.dirLtr')
  showZoomNote(t('reader.autoSwitched', { dir: axis }))
})

/** 行 = 页组（已按左→右排序），与横向共用 buildSpreads */
const verticalRows = computed<VerticalRow[]>(() =>
  reader.spreads.map((s) => ({ firstPage: s.firstPage, pages: s.displayOrder }))
)

/** 初始定位页：取当前绘组首页（重开后恢复进度） */
const initialVerticalPage = computed(
  () => reader.spreads[reader.currentIndex]?.firstPage ?? 1
)

/** 缩放口径映射：上→下固定适宽（PRD R4b：ttb 只认适宽，其余档位不生效、也不改写用户选择） */
const verticalSizing = computed<VerticalSizing>(() => {
  if (isVertical.value) return { mode: 'widthScale', scale: 1 }
  // 横向不读本计算属性；保留穷尽分支以便新增档位时编译期报错
  switch (reader.zoomMode) {
    case 'smart':
    case 'fitWidth':
      return { mode: 'widthScale', scale: 1 }
    case 'custom':
      return { mode: 'custom', scale: reader.zoomScale }
    case 'original':
      return { mode: 'original' }
    case 'fitHeight':
      return { mode: 'fitHeight' }
  }
  const _exhaustive: never = reader.zoomMode
  return _exhaustive
})

const verticalSource = computed<VerticalPageSource | null>(() =>
  reader.doc ? createPageDocumentSource(reader.doc) : null
)

/** 纵向顶部行变化 → 同步 currentIndex（goTo 内防抖落盘） */
function onVerticalPageChange(page: number): void {
  const index = findSpreadIndexByPage(reader.spreads, page)
  if (index !== reader.currentIndex) reader.goTo(index)
  // 纵向屏内可同时有多页：按「已挂载行包含的页」裁剪临时框，不能只看顶行首页
  ai.prunePending(verticalRef.value?.visibleAiPages() ?? [page])
}

/** 纵向翻一「页」= 滚到上/下一行顶部（无动画）；越界由组件夹取 */
function verticalStep(delta: number): void {
  verticalRef.value?.step(delta)
}

/** 底栏上一页/下一页：纵向改为滚动一行 */
function onNavStep(delta: 1 | -1): void {
  if (isVertical.value) {
    verticalStep(delta)
    return
  }
  if (delta > 0) reader.next()
  else reader.prev()
}

function onDirectionSelect(value: DirectionChoice): void {
  // 选「智能」= 交回自动决定；选任一具体方向 = 永久手动（store 内会置 manual）
  if (value === 'auto') {
    reader.setLayoutPolicy('auto')
    return
  }
  reader.setDirection(value)
}

/** r 键：从当前实际方向往下循环；自动模式下这一步同时意味着退出智能 */
function cycleDirection(): void {
  const index = DIRECTION_CYCLE.indexOf(reader.effectiveDirection)
  reader.setDirection(DIRECTION_CYCLE[(index + 1) % DIRECTION_CYCLE.length])
}

onMounted(async () => {
  // 打开计时从进入路由开始：形态解析（图片型 EPUB 要先建页表）也计入「打开中」
  startOpenWatch()
  // 键盘监听挂 window：绑在 div 上的 keydown 需要焦点，页面刚打开时焦点在 body ，会导致按键全部失效
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
  // 关窗口不会走 Vue 的 onBeforeUnmount；不补这一下，最后 1 秒内的翻页进度会随防抖计时器一起丢掉
  window.addEventListener('beforeunload', onBeforeUnload)
  // dpr 变化（拖到另一块屏 / 改系统缩放）：resize 不保证触发，需单独监听后按新 dpr 重渲
  stopDprWatch?.()
  stopDprWatch = watchDevicePixelRatio(() => rerenderAfterGeometryChange())
  // 阅读计时从进入阅读页开始（PDF/EPUB 共用此路由视图，仅此一处埋点防双计）
  startTracking(routeBookId.value)
  if (!settingsStore.loaded) await settingsStore.load()
  // 直达路由（冷启动）时文库可能未加载，先静默刷新以判断格式
  if (library.books.length === 0) {
    try {
      await library.refresh({ silent: true })
    } catch {
      // 文库刷新失败不阻断阅读：按 PDF 路径走，失败由 reader.open 报错
    }
  }
  // 必须先解析形态再决定打开链：图片型 EPUB 也要走本视图的 canvas 管线，
  // 抢先执行 openBook 会让 pdf.js 去解析一个 zip 包
  const kind = await syncReaderKind(routeBookId.value)
  if (kind === 'epubText') return // 文字型 EPUB 由 EpubReaderView 自行打开
  await openBook(routeBookId.value)
})

/**
 * 解析并落定当前书的阅读器形态（带会话缓存，非 EPUB 不产生 IPC）。
 * 解析失败时 resolveReaderKind 内部已回退 epubText，这里不需要额外兜底。
 */
async function syncReaderKind(id: number): Promise<ReaderKind> {
  if (!Number.isFinite(id)) {
    readerKind.value = 'pdfLike'
    return readerKind.value
  }
  const format = library.books.find((b) => b.id === id)?.format ?? 'pdf'
  const kind = await resolveReaderKind(id, format)
  readerKind.value = kind
  return kind
}

/** 收尾 canvas 管线（落盘进度、销毁文档、清缓存）：切到文字型 EPUB 时调用，幂等 */
function teardownCanvasReader(): void {
  bookReady = false
  shown = null
  turnGen++
  policy.reset()
  cancelPrefetch()
  cancelTurnCurl()
  stopOpenWatch()
  reader.close()
  clearCache()
  loadError.value = ''
  // 不动共享的 AI 记录：冷启动直接进 EPUB 时本函数会因「形态解析完成」触发，
  // 此时 EpubReaderView 可能已 ai.load(id)，在这里 reset 会把刚载入的译文清空
}

// 形态切到文字型 EPUB：收尾 canvas 阅读器，防止 v-else 分支销毁后旧文档仍占用资源/进度未落盘
watch(isEpubText, (now) => {
  if (now) teardownCanvasReader()
})

// 同一组件内切换书籍（上一本/下一本）：路由仅参数变化、组件复用，需重新加载；
// 返回文库时参数消失，不触发重载（组件随即卸载，由 onBeforeUnmount 收尾）
watch(
  () => route.params.bookId,
  async (id) => {
    const nid = Number(id)
    if (!Number.isFinite(nid) || nid === reader.bookId) return
    startTracking(nid) // 换书切段：Timer 内部先结算旧书再开始新书
    // 形态可能跨类（PDF → 文字型 EPUB 等）：必须先重判，再由新形态决定打开链
    const kind = await syncReaderKind(nid)
    if (kind === 'epubText') {
      teardownCanvasReader()
      return
    }
    void openBook(nid)
  }
)

// 加载失败（错误页停留）不计入阅读时长；恢复后按可见性重新评估
watch(loadError, (e) => setTrackingPaused(Boolean(e)))

/** 按 bookId 打开（可重入：上一本/下一本切换走同一路由不同参数）。首调时 close 为空操作 */
async function doOpen(id: number) {
  if (isEpubText.value) return // 文字型 EPUB 不经过 canvas/PDF 打开链
  loadError.value = ''
  bookReady = false
  shown = null
  turnGen++ // 作废在飞轮次
  policy.reset()
  clearBurstSession()
  cancelPrefetch()
  cancelTurnCurl()
  // 打开态与失败态按「本次打开」重置：换书后旧书的失败页占位不得残留
  firstFramePainted.value = false
  firstSpreadPainted.value = 0
  firstSpreadTarget.value = 0
  failedPages.value = new Set()
  failureStreak = 0
  brokenBanner.value = false
  brokenBannerDismissed = false
  startOpenWatch()
  reader.close() // 落盘上一本进度（flushProgress）并销毁旧 PDF 文档
  clearCache() // 位图缓存属于上一本书
  void ai.load(id) // 译文记录按书隔离：换书即换一批覆盖层内容（store 内部丢弃过期结果）
  await reader.open(id)
}

/** 打开串行化：快速连点「下一本」时，后一次 open 必须等前一次完成再 close/open，
 *  否则前一本书的进度落盘与文档销毁会丢失，且并发 open 完成顺序颠倒会停在错误的书上 */
let openChain: Promise<void> = Promise.resolve()
function openBook(id: number) {
  if (isEpubText.value) return // 文字型 EPUB 由 EpubReaderView 处理，不进 canvas 链
  openChain = openChain.then(() => doOpen(id))
  void openChain
    .then(async () => {
      if (isEpubText.value) return // 打开期间已切到文字型 EPUB：本文档链不再接管画面
      await nextTick()
      // 首屏页数：加载胶囊的「确定进度」分母（页组已由 store 建好）
      firstSpreadTarget.value = currentDisplayPages.value.length
      await renderCurrentSpread()
      resetPageScroll('top') // 新书/切换书籍从页首开始，避免复用组件残留旧滚动位置
      bookReady = true
      firstFramePainted.value = true // 首帧已上屏：撤下加载胶囊
      stopOpenWatch()
      showBarsTemporarily()
    })
    .catch((e) => {
      stopOpenWatch()
      loadError.value = localizeError(e)
    })
}

/**
 * 单页失败重试：清该页缓存后重渲当前页组（其余页命中缓存，只有它真的重渲）。
 * 不阻塞翻页：重试期间照常可翻。
 */
function retryPage(page: number): void {
  const bookId = reader.bookId
  if (bookId == null) return
  removeFromCache(bookId, page)
  const next = new Set(failedPages.value)
  next.delete(page)
  failedPages.value = next
  void renderCurrentSpread({ fade: false })
}

/** 顶部「部分页面无法加载」的重试：清掉全部失败页缓存后整组重渲 */
function retryAllFailed(): void {
  const bookId = reader.bookId
  if (bookId == null) return
  for (const page of failedPages.value) removeFromCache(bookId, page)
  failedPages.value = new Set()
  failureStreak = 0
  brokenBanner.value = false
  void renderCurrentSpread({ fade: false })
}

/** 关闭顶部提示：本次会话不再弹（内存标记，不落盘） */
function dismissBroken(): void {
  brokenBannerDismissed = true
  brokenBanner.value = false
}

/** 打开失败 / 打开过久的重试：重走同一条 openBook 链 */
function retryOpen(): void {
  const id = reader.bookId ?? routeBookId.value
  if (!Number.isFinite(id)) return
  loadError.value = ''
  failedPages.value = new Set()
  failureStreak = 0
  brokenBanner.value = false
  startOpenWatch()
  openBook(id)
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopDprWatch?.()
  stopDprWatch = null
  if (hideTimer) clearTimeout(hideTimer)
  stopOpenWatch()
  if (zoomNoteTimer) clearTimeout(zoomNoteTimer)
  zoomNoteTimer = null
  bookReady = false
  shown = null
  policy.reset()
  clearBurstSession()
  cancelPrefetch()
  cancelTurnCurl()
  resetAiOverlayGate() // 门控计数与计时一并归零：卸载后不应再有残留的隐藏状态
  clearCache()
  stopTracking() // 结算并停止阅读计时
  clearAiNotice()
  ai.reset(null) // 作废在途翻译：离开阅读页后返回的结果不再渲染
  reader.close()
})

/** 关窗口前把尚未防抖落盘的进度补交主进程（beforeunload 里的 IPC invoke 可完成） */
function onBeforeUnload(): void {
  reader.flushProgress()
}

// —— 上一本 / 下一本：沿打开时的书单顺序切换 ——
// 主页打开 = 未分组书按文库排序偏好（与主页网格一致，含搜索过滤）；
// 合集内打开 = 该合集的书按名称升序（与合集视图一致）
const contextBooks = computed(() => {
  const cid = route.query.cid
  if (typeof cid === 'string' && cid) {
    return [...library.books]
      .filter((b) => b.collectionId === Number(cid))
      .sort((a, b) => compareTitles(a.title, b.title, appLocale.value))
  }
  return library.filteredBooks.filter((b) => !b.collectionId)
})

const contextIndex = computed(() =>
  reader.bookId == null ? -1 : contextBooks.value.findIndex((b) => b.id === reader.bookId)
)

const prevBookId = computed(() => {
  const i = contextIndex.value
  return i > 0 ? contextBooks.value[i - 1].id : null
})

const nextBookId = computed(() => {
  const i = contextIndex.value
  return i >= 0 && i < contextBooks.value.length - 1 ? contextBooks.value[i + 1].id : null
})

function switchBook(delta: 1 | -1) {
  const id = delta === 1 ? nextBookId.value : prevBookId.value
  if (id == null) return
  // 保留 query（cid）：切换后「返回」仍能回到原合集；当前书进度由 openBook 里的 close 落盘
  router.push({ name: 'reader', params: { bookId: id }, query: { ...route.query } })
}

// 监听显示页序列而非 currentIndex：模式/方向切换可能保持索引不变，但 displayOrder 已变；
// 是否翻页以 store 的 navCount 判定（仅 goTo 递增），避免把页组重排误判为翻页
watch(currentDisplayPages, (pages) => {
  // 离开当前显示页的临时框（兜底 / 错误 / 在途）一律丢弃：翻页后不应再出现。
  // 纵向屏内可同时有多页，裁剪口径改由 onVerticalPageChange 按可见行集合处理
  if (!isVertical.value) ai.prunePending(pages)
  void runTurnPass()
})

// 切到上→下：揭除在播卷曲、清连翻会话、作废预取（纵向不参与动画管线）
watch(isVertical, (vertical) => {
  if (vertical) {
    // 纵向同样支持框选翻译，选词态与工具栏抑制照旧保留，只需清动画管线
    clearBurstSession()
    cancelTurnCurl()
    cancelPrefetch()
    policy.reset()
    unpinBars()
    return
  }
  // 回到横向：纵向屏内的其它页不再可见，临时框只保留当前显示页
  ai.prunePending(currentDisplayPages.value)
  unpinBars()
})

/** 拖动中零渲染：整组缓存命中才贴图（邻页微调仍实时跟随），否则保持当前画面。
 *  跨多页拖动时每轮目标组全缓存 miss，若照常渲染会堆积大量无法取消的
 *  pdf.js 渲染任务（每次都用新建离屏 canvas，重入取消永不触发），导致长时间卡顿 */
function renderSliderFrame(): void {
  const bookId = reader.bookId
  if (bookId == null) return
  // 拖动帧是同步路径：用最近一次计划（smart 双页的计划需要探针，此时多半已就绪）。
  // 计划未就绪时 plannedSize 退静态估算 ⇒ 缓存必然 miss ⇒ 保持当前画面，绝不贴错位位图
  const snaps = currentDisplayPages.value.map((p) =>
    getFromCache(bookId, p, cacheSignature(plannedSize(p)))
  )
  if (!snaps.every(Boolean)) return
  snaps.forEach((s, i) => {
    const d = canvasEls.value[i]
    if (d && s) blit(s, d, false)
  })
}

/**
 * 翻页入口：门控必须【同步】进入。本函数由 currentDisplayPages 的 pre-watch 调用，
 * 早于新页 DOM 更新——若等到渲染完再淡出，新页的框会先完整画一帧再消失（闪烁）。
 * 整轮过程持有门控，卷曲动画由 playTurnCurlHoldingAi 另行加持有，
 * 因此计数归零 = 「渲染落定且动画结束」，此时才开始 100ms 停留计时。
 */
async function runTurnPass(): Promise<void> {
  if (isVertical.value || !bookReady) return
  holdAiOverlay()
  try {
    await runTurnPassInner()
  } finally {
    releaseAiOverlay()
  }
}

/** 单轮翻页：世代号保证「最新请求胜出」，旧轮次在每个 await 检查点静默退出 */
async function runTurnPassInner(): Promise<void> {
  // 上→下：纵向连续滚动由 VerticalScrollView 接管，不进入 policy / 快照 / 卷曲管线
  if (isVertical.value) return
  const gen = ++turnGen
  if (!bookReady) return // 开书首帧由 openBook 负责
  const startedAt = performance.now()
  const index = reader.currentIndex
  if (!reader.spreads[index]) {
    // 页组不存在 = 不会再有连翻轮次来重新计时：遮罩必须就地揭除，否则画面永久冻结
    clearBurstSession()
    return
  }

  cancelPrefetch() // 连翻时不给预取抢主线程

  // 滑块兜底：change 丢失时 1s 后自动退出拖动态（现有 sliderUntil 只在旧判定里读过，实际未生效）
  if (sliderActive && Date.now() > sliderUntil) sliderActive = false
  if (sliderActive) {
    renderSliderFrame()
    return
  }

  // 任何轮次（翻页、模式/方向切换、缩放重排）都先揭除旧覆盖层：
  // 旧卷曲的几何与像素已过期，绝不允许跨轮次残留
  const wasAnimating = isTurnCurlActive() // 揭除前取样，供策略判定「连翻」
  cancelTurnCurl()

  const isPageTurn = !!shown && reader.navCount !== shown.navCount
  const indexDelta = shown ? index - shown.index : 0
  const decision = policy.decide({
    now: startedAt,
    isPageTurn,
    indexDelta,
    animating: wasAnimating,
    reducedMotion,
    dragging: false,
  })

  const viewport = decision.mode === 'animate' ? isVerticallyScrollable() : false
  // 恢复正常单次翻页 / 非翻页轮次（模式切换、方向切换、缩放重排）：上一段连翻序列已结束，
  // 残留会话与遮罩不得跨段生效——这些轮次不会再 scheduleBurstSettle，遮罩会永久停留
  if (decision.mode === 'animate' || !decision.burst) clearBurstSession()
  // 瞬切路径不做任何全屏快照：连翻卡顿主要来自每轮两张全屏合成
  const fromSnap = decision.mode === 'animate' ? snapshotForTurn(viewport) : null
  // 连翻首帧：瞬切路径仅此一次合成快照（10~30ms），供停手后补播唯一一次卷曲
  if (decision.mode === 'snap' && decision.burst && burstStartIndex == null) {
    const burstViewport = isVerticallyScrollable()
    burstFromSnap = snapshotForTurn(burstViewport)
    burstFromViewport = burstViewport
    burstStartIndex = shown?.index ?? reader.currentIndex
    // 先遮后渲染：起点画面贴到阅读区上，瞬切结果在遮罩之下更新，目标页不会提前露出
    coverBurstStart(burstViewport, burstFromSnap)
  }

  await nextTick()
  // 渲染闸门：等上一轮真实渲染结束再按世代号判定。连点期间被更新的轮次直接退出，
  // 不再渲染中间页——pdf.js 任务不可取消，串行后真正执行的只有首、末两页
  await renderChain
  if (gen !== turnGen) return // 更新请求已接管：不做任何收尾动作
  // 新页即将上屏：入口已在门控中，这里只负责渲染（隐藏由 runTurnPass 的 finally 收口）
  const painted = await renderCurrentSpread({ fade: !decision.burst })
  if (gen !== turnGen || !painted) return

  // 每轮连翻渲染完成后重置停手计时；到期且无新轮次才补播
  if (decision.burst) scheduleBurstSettle(gen)
  // 翻页落点：前进置顶、后退置底；模式/方向切换不改变当前滚动位置
  if (isPageTurn) resetPageScroll(indexDelta > 0 ? 'top' : 'bottom')
  // 目标页就绪超预算：迟到的动画与输入脱节，直接显示更跟手
  if (!fromSnap || performance.now() - startedAt > PDF_ANIM_BUDGET_MS) return

  const target = viewport ? pageAreaEl.value : pageContentEl.value
  const toSnap = target ? snapshotForTurn(viewport) : null
  if (!toSnap || !target || !rootEl.value) return

  playTurnCurlHoldingAi({
    container: rootEl.value,
    target,
    from: fromSnap,
    to: toSnap,
    fromRight: (indexDelta > 0) === (reader.effectiveDirection === 'ltr'),
    zIndex: 1, // 低于控制栏（z3）：翻页动画不遮挡顶部/底部工具栏
  })
}

/** 连翻补播遮罩上屏 + 译文框会话级门控：起点画面盖住阅读区，瞬切渲染在遮罩之下更新 */
function coverBurstStart(viewport: boolean, fromSnap: HTMLCanvasElement | null): void {
  const root = rootEl.value
  const target = viewport ? pageAreaEl.value : pageContentEl.value
  if (!root || !target || !fromSnap) return // 合成失败：无遮罩 → 闸门拒绝补播，退化为纯瞬切
  attachTurnCover({ container: root, target, canvas: fromSnap, owner: 'burst' })
  if (!burstAiHeld) {
    burstAiHeld = true
    holdAiOverlay() // 遮罩下 DOM 已是新页，译文框浮上来会与新底图错位
  }
}

/** 释放会话级译文框门控（幂等）：遮罩揭除后才允许译文框重新淡入 */
function releaseBurstAiHold(): void {
  if (!burstAiHeld) return
  burstAiHeld = false
  releaseAiOverlay()
}

/** 停手计时：每轮连翻渲染完成后重置；到期且无新轮次才补播（新输入会再次重置） */
function scheduleBurstSettle(gen: number): void {
  if (burstSettleTimer) clearTimeout(burstSettleTimer)
  burstSettleTimer = setTimeout(() => {
    burstSettleTimer = null
    if (gen !== turnGen) return // 新轮次接管：由它重新计时，不清会话
    // 最后一轮渲染未落定 / 已退出拖动态：放弃，避免用旧画面卷曲
    if (!bookReady || sliderActive || shown?.index !== reader.currentIndex) {
      clearBurstSession()
      return
    }
    finishBurstCurl()
  }, BURST_SETTLE_MS)
}

/** 停手补播：用连翻首帧卷到最终页（不导航；页面已由瞬切轮次渲染到位） */
function finishBurstCurl(): void {
  // 先读走会话快照并清字段：遮罩要留到卷曲首帧画出后才揭，不能走带揭罩的会话清理
  const fromSnap = burstFromSnap
  const startIndex = burstStartIndex
  const viewport = burstFromViewport
  burstFromSnap = null
  burstFromViewport = null
  burstStartIndex = null
  if (startIndex == null || viewport == null) {
    clearBurstSession()
    return
  }
  const finalIndex = reader.currentIndex
  const target = viewport ? pageAreaEl.value : pageContentEl.value
  const toSnap = viewport != null ? snapshotForTurn(viewport) : null
  if (
    !rootEl.value ||
    !target ||
    !toSnap ||
    !fromSnap ||
    !canReplayBurst({
      tokenValid: true, // 新轮次已由 scheduleBurstSettle 的 gen 校验拦截
      reducedMotion,
      hasSnapshot: true,
      covered: isTurnCoverActive(),
      startIndex,
      finalIndex,
      startCfi: null, // PDF 以页组索引判重
      finalCfi: null,
      queueBusy: false, // PDF 无队列，新轮次由 gen 拦截
      pendingDelta: 0,
      curlActive: isTurnCurlActive(),
      dragging: sliderActive,
    })
  ) {
    // 拒绝补播：立即揭罩（遮罩内容即当前页，揭除无视觉跳变）
    removeTurnCover('burst', fromSnap ?? undefined)
    releaseBurstAiHold()
    return
  }
  const dir: 'forward' | 'back' = finalIndex > startIndex ? 'forward' : 'back'
  playTurnCurlHoldingAi({
    container: rootEl.value,
    target,
    from: fromSnap,
    to: toSnap,
    fromRight: (dir === 'forward') === (reader.effectiveDirection === 'ltr'),
    zIndex: 1, // 低于控制栏 z3，与主翻页 / 滑块补播一致
  })
  // 卷曲首帧已画出起点全幅 → 双 rAF 后揭罩（带画布身份校验，绝不揭后续新会话的遮罩）
  void doubleRaf().then(() => {
    removeTurnCover('burst', fromSnap)
    releaseBurstAiHold()
  })
}

/** 清空连翻补播会话（换书 / 窗口尺寸变化 / 滑块接管 / 卸载）：会话结束必揭罩，否则画面永久冻结 */
function clearBurstSession(): void {
  if (burstSettleTimer) {
    clearTimeout(burstSettleTimer)
    burstSettleTimer = null
  }
  burstFromSnap = null
  burstFromViewport = null
  burstStartIndex = null
  removeTurnCover('burst')
  releaseBurstAiHold()
}

/** 将当前显示画面合成为一张快照。
 *  viewport=true：以 .page-area 可视区为裁剪框，只保留当前可见切片（含滚动偏移），黑底填充；
 *  viewport=false：沿用 .page-content 显示盒坐标系（双页含两页，含 dpr 物理像素）。
 *  几何取自各 canvas 的实际显示矩形（getBoundingClientRect）而非 style 尺寸——
 *  快照必须复刻“用户实际看到的画面”，CSS 居中/滚动等布局结果都被如实包含 */
function snapshotForTurn(viewport: boolean): HTMLCanvasElement | null {
  const frame = viewport ? pageAreaEl.value : pageContentEl.value
  if (!frame) return null
  // 遍历当前仍挂载的 canvas，而不是按新页组长度索引：页组数量变化时旧 DOM 仍在
  const list = canvasEls.value.filter(
    (c): c is HTMLCanvasElement => !!c && c.isConnected && c.width > 0
  )
  if (!list.length) return null

  const dpr = window.devicePixelRatio || 1
  const frameRect = frame.getBoundingClientRect()
  const cssW = frameRect.width
  const cssH = frameRect.height

  const snap = document.createElement('canvas')
  snap.width = Math.max(1, Math.round(cssW * dpr))
  snap.height = Math.max(1, Math.round(cssH * dpr))
  snap.style.width = `${cssW}px`
  snap.style.height = `${cssH}px`
  const sctx = snap.getContext('2d')
  if (!sctx) return null

  if (viewport) {
    // 阅读区背景为黑色：横向留白不透出新页内容
    sctx.fillStyle = '#000'
    sctx.fillRect(0, 0, snap.width, snap.height)
  }

  // 每页按其实际显示矩形贴入（相对裁剪框坐标）：越界部分由画布自动裁剪
  for (const c of list) {
    const rect = c.getBoundingClientRect()
    sctx.drawImage(
      c,
      (rect.left - frameRect.left) * dpr,
      (rect.top - frameRect.top) * dpr,
      rect.width * dpr,
      rect.height * dpr
    )
  }
  return snap
}

// 缩放变化（含 Ctrl+滚轮/快捷键步进）不改变页组，需要独立触发重渲染
watch(
  () => [reader.zoomMode, reader.zoomScale] as const,
  async () => {
    // 切档复位：从 original / custom>100% 切回 smart 时不得残留上一档的滚动位移
    resetPageScroll('top')
    // 几何已变：旧覆盖层按旧尺寸合成必须立即揭除，预取作废
    cancelTurnCurl()
    cancelPrefetch()
    // 纵向由组件的 sizing 监听自行重排重渲
    if (isVertical.value) return
    // 缩放重排：译文框按百分比自动跟随，重渲期间不显示（同步进入门控，避免旧像素与新尺寸同帧出现）
    holdAiOverlay()
    try {
      await nextTick()
      await renderCurrentSpread()
    } finally {
      releaseAiOverlay()
    }
  }
)

function setCanvasRef(i: number, el: unknown) {
  canvasEls.value[i] = el as HTMLCanvasElement | null
}

/** 渲染视口（清晰度修复 §4.2）：优先 .page-area 容器实测尺寸，与显示盒严格同源；
 *  关闭 containerSize 开关时回退旧的窗口视口口径（DEV 二分对照用） */
function renderViewport(): { width: number; height: number } {
  return SHARPNESS_FIX.containerSize
    ? renderTargetSize(pageAreaEl.value)
    : { width: window.innerWidth, height: window.innerHeight }
}

/** 单页渲染尺寸（RenderPageOptions 的尺寸子集），计划表的值类型 */
type PageRenderSize = Pick<RenderPageOptions, 'targetWidth' | 'targetHeight' | 'fitBox'>
/** 渲染计划：页码 → 该页的目标尺寸（smart 双页每页不同，其余档位全表同值） */
type RenderPlan = Map<number, PageRenderSize>

/**
 * 非 smart 档位的尺寸（与 smart 之前的实现逐字一致）：
 * original 返回空对象即 100%；适高填满视口高度、适宽填满视口宽度（双页各占一半）。
 */
function staticPageSize(): PageRenderSize {
  const { width: vw, height: vh } = renderViewport()
  switch (reader.zoomMode) {
    case 'fitWidth':
      // 双页取两页合并宽度平分给每页（对页紧贴，无间隙补偿）
      return { targetWidth: reader.mode === 'double' ? Math.floor(vw / 2) : vw }
    case 'original':
      return {}
    case 'custom':
      // 自定义以适高为基准缩放（scale 25%–400%）
      return { targetHeight: Math.round(vh * reader.zoomScale) }
    case 'fitHeight':
      return { targetHeight: vh }
    case 'smart':
      // smart 单页：渲染器自己按自然尺寸 contain，无需探针（双页走 buildRenderPlan 的合并盒分支）
      return { fitBox: { width: vw, height: vh } }
  }
  // 穷尽检查：新增缩放档时这里编译报错，避免静默落到「默认适高」
  const _exhaustive: never = reader.zoomMode
  return _exhaustive
}

/** 计划输入签名：视口 + dpr + 模式 + 档位。输入不变 ⇒ 计划不变（探针结果本身已缓存） */
function planInputSignature(): string {
  const vp = renderViewport()
  return `${vp.width}x${vp.height}@${dprKey()}:${reader.mode}:${reader.zoomMode}:${reader.zoomScale}`
}

/** 最近一次构建的计划：prefetch 与首屏因此共用同一份，拖动帧也能同步读到 */
let livePlan: { key: string; plan: RenderPlan } | null = null

/**
 * 按页算渲染尺寸（T07 核心）：smart 需要探针自然尺寸，因此是异步的。
 * - 单页 / 不配对：落回 staticPageSize（smart = 整屏 contain）
 * - 双页 smart：每页在「半屏盒 (vw/页数, vh)」里各自 contain（planSmartPair，见 smartFit.ts）——
 *   竖版页都能顶满高度、分辨率与单页模式同源，两页不再共用比例，因此不会出现较矮页上下黑边
 * - 探针失败（坏页 / 图读不出）：同样按各自半屏盒 contain，不黑屏也不裁切
 * - 超长条漫：仅该页退化为适宽（targetWidth = 半屏盒宽），不拖累同组另一页
 */
async function buildRenderPlan(pages: number[]): Promise<RenderPlan> {
  const key = planInputSignature()
  const reusable = livePlan && livePlan.key === key ? livePlan.plan : new Map<number, PageRenderSize>()
  const missing = pages.filter((page) => !reusable.has(page))
  if (missing.length === 0) {
    livePlan = { key, plan: reusable }
    return reusable
  }

  const { width: vw, height: vh } = renderViewport()
  const doc = reader.doc
  // 双页成对（pages>1）：整组一起算计划，保证即使只有一页未缓存，半屏盒也按总页数均分
  const smartDoublePair = reader.zoomMode === 'smart' && reader.mode === 'double' && pages.length > 1
  if (smartDoublePair && doc) {
    const sizes = await probePageSizes(doc, pages)
    const ordered = pages.map((page) => sizes.get(page))
    if (ordered.every((size): size is PageSize => Boolean(size))) {
      const planned = planSmartPair(ordered as PageSize[], { width: vw, height: vh })
      if (planned.degraded) showZoomNote(t('reader.smartFitLongPage'))
      pages.forEach((page, i) => reusable.set(page, planned.targets[i]))
    } else {
      const box = { width: Math.max(1, Math.floor(vw / pages.length)), height: vh }
      for (const page of missing) reusable.set(page, { fitBox: box })
    }
  } else if (reader.zoomMode === 'smart' && doc) {
    // smart 单页：探一次自然尺寸，只为识别超长条漫。普通页仍落回视口 contain（显示与探针无关），
    // 条漫改「适宽」——必须写进计划而不是渲染后再纠正，否则计划永远停在 fitBox，
    // 每次重新进入该页都会「contain 渲染 → 发现超长 → 再适宽重渲」白渲染一遍
    const sizes = await probePageSizes(doc, missing)
    let hinted = false
    for (const page of missing) {
      const size = sizes.get(page)
      if (size && isLongPage(size)) {
        reusable.set(page, { targetWidth: vw })
        if (!hinted) {
          hinted = true
          showZoomNote(t('reader.smartFitLongPage'))
        }
      } else {
        reusable.set(page, { fitBox: { width: vw, height: vh } })
      }
    }
  } else {
    const size = staticPageSize()
    for (const page of missing) reusable.set(page, size)
  }

  livePlan = { key, plan: reusable }
  return reusable
}

/** 单页尺寸签名：进缓存 key，防止「同页不同计划」的位图互相复用（双页 smart 最易踩） */
function sizeSignature(size: PageRenderSize): string {
  if (size.fitBox) return `box${size.fitBox.width}x${size.fitBox.height}`
  if (size.targetWidth) return `w${size.targetWidth}`
  if (size.targetHeight) return `h${size.targetHeight}`
  return 'natural'
}

/** 缓存签名：容器实测视口/模式/缩放 + dpr + 该页目标尺寸，任一变化都会使旧位图自然失效。
 *  v4 前缀：签名纳入容器尺寸与 dpr（换屏 / 改系统缩放会改变 dpr，旧位图不能复用） */
function cacheSignature(size: PageRenderSize): string {
  const vp = renderViewport()
  return `v4:${vp.width}x${vp.height}@${dprKey()}:${reader.mode}:${reader.zoomMode}:${reader.zoomScale}:${sizeSignature(size)}`
}

/** 同步取某页的计划尺寸：计划就绪直接用；拖动帧等计划未就绪时按档位静态估算（只用于读缓存） */
function plannedSize(page: number): PageRenderSize {
  if (livePlan && livePlan.key === planInputSignature()) {
    const hit = livePlan.plan.get(page)
    if (hit) return hit
  }
  return staticPageSize()
}

// 滑块拖动状态（声明在 blit 之前供其读取）：拖动期间贴图跳过淡入，避免高频闪烁
let sliderActive = false
let sliderUntil = 0
let slideFromSnap: HTMLCanvasElement | null = null
let slideDir: 'forward' | 'back' | null = null
/** 起点快照是否用了视口裁剪：决定松手后 to 快照与卷曲目标 */
let slideFromViewport = false

/** 将已渲染好的位图同步贴到显示 canvas；贴图时重播短淡入，柔和化慢路径渲染的突现感。
 *  fade=false（瞬切/拖动）只写位图：跳过强制 reflow 与淡入，避免连翻时反复闪烁 */
function blit(src: HTMLCanvasElement, dst: HTMLCanvasElement, fade = true): void {
  // 尺寸相同就不要重设：给 canvas.width 赋值会无条件清空画布并重分配后备存储，
  // 连翻时每页触发两次，是纯浪费（还会让 GPU 纹理反复重建）
  if (dst.width !== src.width) dst.width = src.width
  if (dst.height !== src.height) dst.height = src.height
  dst.style.width = src.style.width
  dst.style.height = src.style.height
  dst.getContext('2d')?.drawImage(src, 0, 0)
  if (!fade) return
  dst.style.animation = 'none'
  void dst.offsetWidth // 强制 reflow 以重启动画
  dst.style.animation = ''
}

/** 首屏进度：只统计首次打开的首屏，用于加载胶囊的「确定进度」（不造假百分比） */
function noteFirstPaint(): void {
  if (firstFramePainted.value) return
  firstSpreadPainted.value += 1
}

/** 单页渲染成功：连续失败计数归零，并摘掉该页的旧占位（只摘自己，邻页失败不受影响） */
function notePagePainted(page: number): void {
  failureStreak = 0
  if (!failedPages.value.has(page)) return
  const next = new Set(failedPages.value)
  next.delete(page)
  failedPages.value = next
}

/** 单页渲染失败：登记占位与连续失败计数，不向上抛（不拖垮整组、不阻塞翻页） */
function notePageFailure(page: number, error: unknown): void {
  console.error(`[reader] 渲染第 ${page} 页失败`, error)
  // 同时落主进程日志：渲染进程的 console 在生产里既看不见也拿不到，
  // 而「某页打不开」恰恰是最难复现、最需要现场信息的一类反馈
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  ipc.log.write('error', `渲染第 ${page} 页失败 — ${detail}`)
  const next = new Set(failedPages.value)
  next.add(page)
  failedPages.value = next
  failureStreak += 1
  if (failureStreak >= BROKEN_PAGE_STREAK && !brokenBannerDismissed) brokenBanner.value = true
}

/**
 * 超长条漫在 smart 单页下会 contain 成一条细线：渲染完成后量一下比值，
 * 命中就当场按「适宽」重绘（仍在离屏 canvas 上，只上屏最终帧，不存在先错后正）。
 * @returns 是否发生了退化重绘
 */
async function degradeLongPage(
  doc: PageDocument,
  page: number,
  size: PageRenderSize,
  offscreen: HTMLCanvasElement
): Promise<boolean> {
  if (reader.zoomMode !== 'smart' || size.targetWidth) return false
  if (offscreen.height <= 0 || offscreen.width <= 0) return false
  if (offscreen.height / offscreen.width < SMART_LONG_PAGE_RATIO) return false
  const columns = Math.max(1, currentDisplayPages.value.length)
  await renderPageToCanvas(doc, page, {
    canvas: offscreen,
    targetWidth: Math.max(1, Math.floor(renderViewport().width / columns)),
  })
  showZoomNote(t('reader.smartFitLongPage'))
  return true
}

/** 渲染单页：缓存命中直接贴图（≤100ms 上屏），未命中渲染到离屏 canvas 后入缓存。
 *  seq 作废检查必须覆盖慢路径贴图：被新渲染循环作废的旧循环，其迟到渲染
 *  只入缓存、不得贴图——否则旧页内容会在松手动画前后覆盖新页，看起来像动画反复播放 */
async function paintPage(
  doc: PageDocument,
  page: number,
  display: HTMLCanvasElement,
  seq: number,
  fade: boolean,
  size: PageRenderSize
): Promise<void> {
  const bookId = reader.bookId
  if (bookId == null) return
  const sig = cacheSignature(size)
  const cached = getFromCache(bookId, page, sig)
  if (cached) {
    if (seq === renderSeq) blit(cached, display, fade)
    noteFirstPaint()
    notePagePainted(page)
    return
  }
  const offscreen = document.createElement('canvas')
  await renderPageToCanvas(doc, page, { canvas: offscreen, ...size })
  await degradeLongPage(doc, page, size, offscreen)
  putToCache(bookId, page, sig, offscreen)
  if (seq === renderSeq) blit(offscreen, display, fade)
  noteFirstPaint()
  notePagePainted(page)
}

/**
 * 渲染当前页组；返回 false 表示已被更新的渲染循环作废（此时不更新动画基准 shown）。
 * fade=false 用于瞬切路径：跳过位图淡入，画面即时切换。
 */
async function renderCurrentSpread(options: { fade?: boolean } = {}): Promise<boolean> {
  // 纵向视图没有显示 canvas：早退，避免无意义的离屏渲染污染 pageCache
  if (isVertical.value) return false
  const doc = reader.doc
  if (!doc) return false
  // 渲染闸门：排队期间若有更新的请求（seq 已前移），本页直接跳过，绝不提交多余渲染；
  // 连点 10 次时只有首、末两页真正执行 pdf.js 渲染，中间轮次在排队处自行退出
  const seq = ++renderSeq
  const previous = renderChain
  const job = (async (): Promise<boolean> => {
    await previous
    if (seq !== renderSeq) return false
    const fade = options.fade ?? !sliderActive
    const index = reader.currentIndex
    const firstPage = reader.spreads[index]?.firstPage ?? 0
    const navCount = reader.navCount
    const pages = currentDisplayPages.value.slice()
    // 渲染计划先行：smart 双页要等探针出两页自然尺寸，再一次性并行渲染（不存在「先旧 scale 一帧」）
    const plan = await buildRenderPlan(pages)
    if (seq !== renderSeq) return false
    // 双页并行渲染：松手后的等待时间近似减半；作废检查在 paintPage 内部按 seq 拦截
    await Promise.all(
      pages.map((page, i) => {
        const display = canvasEls.value[i]
        if (!display) return Promise.resolve()
        const size = plan.get(page) ?? staticPageSize()
        return paintPage(doc, page, display, seq, fade, size).catch((e) => {
          // 单页损坏不拖垮整组：该页出占位，其余页照常。
          // 被更新轮次作废的旧渲染失败不算「本页坏」，只记账不上屏
          if (seq === renderSeq) notePageFailure(page, e)
        })
      })
    )
    if (seq !== renderSeq) return false
    shown = { index, firstPage, navCount }
    schedulePrefetch(doc)
    return true
  })()
  renderChain = job.then(
    () => undefined,
    () => undefined
  )
  return job
}

/** 取消在飞预取（含已提交到 pdf.js 的渲染）：连翻时主线程只服务当前页 */
function cancelPrefetch(): void {
  if (prefetchTimer) {
    clearTimeout(prefetchTimer)
    prefetchTimer = null
  }
  prefetchSeq++
  if (prefetchCanvas && reader.doc) cancelPageRender(reader.doc, prefetchCanvas)
  prefetchCanvas = null
}

/** 停手 150ms 后启动单并发预取；任一翻页 / 缩放 / 开书都会取消重排 */
function schedulePrefetch(doc: PageDocument): void {
  cancelPrefetch()
  if (isVertical.value) return
  if (settingsStore.settings.preloadSpreads <= 0 || reader.bookId == null) return
  const token = prefetchSeq
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null
    void prefetchNeighbors(doc, token)
  }, PREFETCH_DELAY_MS)
}

/** 预取后续页组与前一页组（数量取设置 preloadSpreads，0–4）；token 失效即整体放弃 */
async function prefetchNeighbors(doc: PageDocument, token: number): Promise<void> {
  const count = settingsStore.settings.preloadSpreads
  if (count <= 0 || reader.bookId == null) return
  const bookId = reader.bookId
  // 计划必须按「页组」分批算：smart 双页的合并盒只对同一屏的两页成立，
  // 把 4 个邻页并成一组会算出错误的共用 scale。buildRenderPlan 内部按输入签名复用，
  // 因此这里的计划与首屏用的是同一份（不会把错尺寸写进 pageCache）
  const groups: number[][] = []
  const order: number[] = []
  for (let s = reader.currentIndex + 1; s <= reader.currentIndex + count; s++) {
    const pages = reader.spreads[s]?.pages ?? []
    if (pages.length) {
      groups.push(pages)
      order.push(...pages)
    }
  }
  const prev = reader.spreads[reader.currentIndex - 1]
  if (prev?.pages.length) {
    groups.push(prev.pages)
    order.push(...prev.pages)
  }
  const plan: RenderPlan = new Map()
  for (const group of groups) {
    const sub = await buildRenderPlan(group)
    for (const page of group) {
      const size = sub.get(page)
      if (size) plan.set(page, size)
    }
    if (token !== prefetchSeq) return
  }

  for (const page of order) {
    if (token !== prefetchSeq) return // 已翻页，作废旧预取
    const size = plan.get(page) ?? staticPageSize()
    const sig = cacheSignature(size) // 一次性捕获：循环中视口/缩放变化则整轮结果不写入
    if (getFromCache(bookId, page, sig)) continue
    const offscreen = document.createElement('canvas')
    prefetchCanvas = offscreen
    try {
      await renderPageToCanvas(doc, page, { canvas: offscreen, ...size })
    } catch {
      continue // 预取失败静默，翻到时再按未命中处理
    } finally {
      if (prefetchCanvas === offscreen) prefetchCanvas = null
    }
    if (token !== prefetchSeq) return
    putToCache(bookId, page, sig, offscreen)
  }
}

function goBack() {
  // 从合集视图进入时携带 ?cid=<id>：返回到该合集视图而非主页
  const cid = route.query.cid
  if (typeof cid === 'string' && cid) {
    router.push({ path: '/', query: { collection: cid } })
  } else {
    router.push('/')
  }
}

/**
 * Esc 唯一优先级（选词 > 全屏 > 返回文库）：横向与纵向共用同一判定，
 * 选词态只退选词——绝不连带退全屏或跳回文库。
 */
function onReaderEscape(): void {
  switch (
    resolveReaderEsc({
      selecting: ai.selecting,
      fullscreen: isFullscreen.value,
      justExitedFullscreen: exitedFullscreenRecently(),
    })
  ) {
    case 'exitAiSelect':
      ai.endSelect() // 工具栏抑制由 watch(ai.selecting) 统一收尾
      return
    case 'exitFullscreen':
      void exitFullscreen()
      return
    case 'backToLibrary':
      goBack()
  }
}

function onHotzoneClick(side: 'left' | 'right') {
  if (suppressClick) {
    suppressClick = false
    return
  }
  // 纵向：右=下一行、左=上一行
  if (isVertical.value) {
    verticalStep(side === 'right' ? 1 : -1)
    return
  }
  const forward = reader.effectiveDirection === 'ltr' ? side === 'right' : side === 'left'
  forward ? reader.next() : reader.prev()
}

// 滑块交互：拖动期间（input）无条件瞬切跟随，不叠动画；松手（change）后重演一次
// 从最后瞬切前画面到目标画面的翻页动画——全程只有松手这一次动画。
// 状态声明在 blit 之前；sliderActive 是精确状态而非时间窗：慢速拖动间隔再长也不会漏出动画；
// sliderUntil 仅作 change 意外丢失时的兜底恢复
/** 滑块预览：页码 + 缩略图。图片型直接用 ireader:// 地址（浏览器自带缩放），PDF 走缩略图服务 */
const previewPage = ref<number | null>(null)
const previewSrc = ref('')
let previewToken = 0

async function showPreview(index: number): Promise<void> {
  const spread = reader.spreads[index]
  if (!spread) return
  const page = spread.firstPage
  previewPage.value = page
  const doc = reader.doc
  const bookId = reader.bookId
  if (!doc || bookId == null) return
  if (doc.kind === 'image') {
    previewSrc.value = imagePageUrl(doc.format, bookId, page)
    return
  }
  // PDF 缩略图是异步渲染的：用令牌作废迟到的结果，避免快速拖动时缩略图来回跳
  const token = ++previewToken
  try {
    const url = await getPdfPageThumb(bookId, page)
    if (token === previewToken) previewSrc.value = url
  } catch {
    if (token === previewToken) previewSrc.value = ''
  }
}

function hidePreview(): void {
  previewToken += 1
  previewPage.value = null
  previewSrc.value = ''
}

function onSlide(e: Event) {
  const idx = Number((e.target as HTMLInputElement).value)
  // 预览先更新再走原本的瞬切逻辑：即使 idx 与当前一致，用户也想看到「现在拖到哪」
  void showPreview(idx)
  if (idx === reader.currentIndex) return
  // 纵向：拖动即滚到目标行顶部，不截快照、不进入动画
  if (isVertical.value) {
    const spread = reader.spreads[idx]
    if (spread) verticalRef.value?.scrollToPage(spread.firstPage)
    return
  }
  // 拖动接管：连翻补播会话作废，松手只补播滑块自己的那一次
  clearBurstSession()
  // 记录瞬切前画面、方向与快照模式，供松手时播放唯一一次动画
  slideDir = idx > reader.currentIndex ? 'forward' : 'back'
  const viewport = isVerticallyScrollable()
  const snap = snapshotForTurn(viewport)
  if (snap) {
    slideFromSnap = snap
    slideFromViewport = viewport
  }
  cancelTurnCurl() // 拖动即揭除在播卷曲，避免覆盖层遮住跟随画面
  sliderActive = true
  sliderUntil = Date.now() + 1000 // 兜底：change 丢失时 1s 后恢复动画
  reader.goTo(idx)
}

function onSlideEnd() {
  hidePreview()
  // 纵向无松手补播
  if (isVertical.value) return
  const fromSnap = slideFromSnap
  const dir = slideDir
  const viewport = slideFromViewport
  slideFromSnap = null
  slideDir = null
  if (!sliderActive) return
  void finishSlide(fromSnap, dir, viewport)
}

/** 松手收尾：先等目标组渲染完成（仍处拖动态、贴图无淡入），再复位落点并播唯一一次卷曲。
 *  即使没有起点快照或系统减弱动态效果，也必须完成渲染与复位，不能停留在旧页/旧滚动位置 */
async function finishSlide(
  fromSnap: HTMLCanvasElement | null,
  dir: 'forward' | 'back' | null,
  viewport: boolean
) {
  const idx = reader.currentIndex
  await renderCurrentSpread({ fade: false }) // 序号机制会作废拖动中遗留的旧渲染循环
  if (reader.currentIndex !== idx) return // 期间用户又拖动，交给新一轮流程
  sliderActive = false
  sliderUntil = 0
  resetPageScroll(dir === 'back' ? 'bottom' : 'top')
  if (!fromSnap || !dir || reducedMotion || !rootEl.value) return
  const target = viewport ? pageAreaEl.value : pageContentEl.value
  if (!target) return
  const toSnap = snapshotForTurn(viewport)
  if (!toSnap) return
  const fromRight = (dir === 'forward') === (reader.effectiveDirection === 'ltr')
  playTurnCurlHoldingAi({
    container: rootEl.value,
    target,
    from: fromSnap,
    to: toSnap,
    fromRight,
    zIndex: 1, // 低于控制栏（z3）：翻页动画不遮挡顶部/底部工具栏
  })
}

let wheelLock = false
function onWheel(e: WheelEvent) {
  // 选词模式曾经在这里整体拦掉滚轮，理由是「拖框与滚轮翻页互相干扰」。
  // 实际这两个动作在时间上互斥（拖动时手在按着），真正的干扰是「翻页后用户不知道自己还在选词」，
  // 那是提示问题，不该用禁掉翻页来掩盖——否则连续框选时用户会被锁死在当前页。
  // 纵向：交给滚动容器原生滚动，仅保留 Ctrl/Cmd 缩放
  if (isVertical.value) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      stepZoom(e.deltaY < 0 ? 0.1 : -0.1)
    }
    return
  }
  if (e.ctrlKey || e.metaKey) {
    // Ctrl/Cmd+滚轮：缩放步进（阻止浏览器页缩放）
    e.preventDefault()
    stepZoom(e.deltaY < 0 ? 0.1 : -0.1)
    return
  }
  const target = e.target as HTMLElement
  if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') {
    return // 滑块、缩放下拉等控件保留自己的滚轮行为
  }

  const area = pageAreaEl.value
  if (!area) return
  const delta = normalizeWheelDelta(e, area.clientHeight)
  if (Math.abs(delta) < 0.5) return // 触控板噪声

  const hScrollable = isHorizontallyScrollable()
  const vScrollable = isVerticallyScrollable()

  // Shift+滚轮：横向优先，到左/右缘后转为上/下移动；横向无溢出时等同普通滚轮
  if (e.shiftKey && (hScrollable || vScrollable)) {
    e.preventDefault()
    const r = stepShiftWheelScroll(wheelScrollState, {
      delta,
      scrollLeft: area.scrollLeft,
      scrollWidth: area.scrollWidth,
      clientWidth: area.clientWidth,
      scrollTop: area.scrollTop,
      scrollHeight: area.scrollHeight,
      clientHeight: area.clientHeight,
      now: performance.now(),
    })
    wheelScrollState = r.state
    area.scrollLeft = r.scrollLeft
    area.scrollTop = r.scrollTop
    if (r.turn === 'next') reader.next()
    else if (r.turn === 'prev') reader.prev()
    return
  }

  // 无 Shift 的横向滚轮/触控板横滑：保留原生横向滚动
  if (!e.shiftKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return

  if (vScrollable) {
    e.preventDefault()
    const r = stepWheelScroll(wheelScrollState, {
      deltaY: delta,
      scrollTop: area.scrollTop,
      scrollHeight: area.scrollHeight,
      clientHeight: area.clientHeight,
      now: performance.now(),
    })
    wheelScrollState = r.state
    area.scrollTop = r.scrollTop
    if (r.turn === 'next') reader.next()
    else if (r.turn === 'prev') reader.prev()
    return
  }

  // 页面无可滚动内容：保留原翻页逻辑（20px 阈值 + 250ms 冷却）
  if (wheelLock || Math.abs(delta) < 20) return
  wheelLock = true
  setTimeout(() => (wheelLock = false), 250)
  delta > 0 ? reader.next() : reader.prev()
}

/** 纵向是否有可滚动余量（1px 内视为舍入误差） */
function isVerticallyScrollable(): boolean {
  const area = pageAreaEl.value
  return !!area && area.scrollHeight > area.clientHeight + 1
}

function isHorizontallyScrollable(): boolean {
  const area = pageAreaEl.value
  return !!area && area.scrollWidth > area.clientWidth + 1
}

/** 翻页后的落点：前进置顶、后退置底；横向统一回左缘，避免残留旧平移 */
function resetPageScroll(anchor: 'top' | 'bottom'): void {
  const area = pageAreaEl.value
  if (!area) return
  area.scrollTop = anchor === 'bottom' ? area.scrollHeight : 0 // 浏览器自动夹取到最大值
  area.scrollLeft = 0
}

function stepZoom(delta: number) {
  const next = Math.min(4, Math.max(0.25, Math.round((reader.zoomScale + delta) * 10) / 10))
  if (next !== reader.zoomScale) reader.setZoom('custom', next)
}

function onZoomSelect(mode: ZoomMode) {
  reader.setZoom(mode, 1)
}

function showBarsTemporarily(ms = 3000) {
  // AI 选词期间唯一门控：鼠标移边 / 菜单回调的唤出请求在这里统一失效
  if (barsSuppressedByAi) return
  barsVisible.value = true
  if (barsPinned) {
    // 下拉展开期间只保持可见、不启动隐藏计时
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    return
  }
  // 计时器已在跑就原地续期，不重建：鼠标停在上下 64px 热区内时本函数每秒会被调 60 次，
  // 每次都 clear+set 纯属浪费，而且会让「续期」这个意图在代码里读不出来
  if (hideTimer) {
    if (hideTimer.refresh) {
      hideTimer.refresh()
      return
    }
    clearTimeout(hideTimer)
  }
  hideTimer = setTimeout(() => (barsVisible.value = false), ms) as RefreshableTimer
}

/** 立即隐藏并清掉隐藏计时（选词进/出共用，避免残留计时把工具栏提前收起） */
function hideBarsNow(): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = null
  barsVisible.value = false
}

/** 进入 AI 选词：立即淡出顶/底栏并接管抑制（替代原先的 pinBars 常显） */
function enterAiSelectUi(): void {
  aiMenuRef.value?.closeMenu()
  closeTip()
  barsPinned = false
  barsSuppressedByAi = true
  hideBarsNow()
  // 选词要拖框：结束拖拽平移（原 pinBars 的职责挪到这里）
  panning = false
  panMoved = false
  document.body.classList.remove('panning')
}

/** 退出 AI 选词：解除抑制但保持隐藏，鼠标移到上/下边缘时唤出照旧 */
function exitAiSelectUi(): void {
  barsSuppressedByAi = false
  barsPinned = false
  hideBarsNow()
}

/** 下拉展开：锁定顶栏 + 结束拖拽平移（弹层在 body 下，菜单内 mouseup 不回阅读区） */
function pinBars() {
  barsPinned = true
  showBarsTemporarily()
  panning = false
  panMoved = false
  document.body.classList.remove('panning')
}

/** 下拉收起：解除锁定，重新开始自动隐藏 */
function unpinBars() {
  barsPinned = false
  showBarsTemporarily()
}

function onMouseMove(e: MouseEvent) {
  const edge = 64
  if (e.clientY < edge || e.clientY > window.innerHeight - edge) {
    showBarsTemporarily(1500)
  }
  if (panning && pageAreaEl.value) {
    const dx = e.clientX - panStartX
    const dy = e.clientY - panStartY
    if (!panMoved && Math.abs(dx) + Math.abs(dy) > 4) {
      panMoved = true
      document.body.classList.add('panning')
    }
    if (panMoved) {
      pageAreaEl.value.scrollLeft = scrollStartX - dx
      pageAreaEl.value.scrollTop = scrollStartY - dy
    }
  }
}

// —— 拖拽平移（缩放超出可视区时容器可滚动，按住拖动即可平移）——
let panning = false
let panMoved = false
let panStartX = 0
let panStartY = 0
let scrollStartX = 0
let scrollStartY = 0
/** 拖拽结束后的首次 click 不应触发热区翻页 */
let suppressClick = false

function onMouseDown(e: MouseEvent) {
  if (e.button !== 0 || !pageAreaEl.value) return
  // 选词模式：拖拽用于框选，不做平移
  if (ai.selecting) return
  // 覆盖层内（译文框 / 折叠球 / 缩放手柄）的按下属于框内交互：不发起平移，否则拖拽改尺寸会连带滚动页面
  if ((e.target as HTMLElement | null)?.closest('.ai-layer')) return
  // 纵向：禁拖拽平移（滚动容器自己承接滚动与横向滚动条）
  if (isVertical.value) return
  const area = pageAreaEl.value
  if (area.scrollWidth <= area.clientWidth && area.scrollHeight <= area.clientHeight) return
  panning = true
  panMoved = false
  panStartX = e.clientX
  panStartY = e.clientY
  scrollStartX = area.scrollLeft
  scrollStartY = area.scrollTop
}

function onMouseUp() {
  if (!panning) return
  panning = false
  document.body.classList.remove('panning')
  if (panMoved) suppressClick = true
}

let resizeTimer: ReturnType<typeof setTimeout> | null = null
/** 监听 dpr 变化（换屏 / 改系统缩放）的清理函数 */
let stopDprWatch: (() => void) | null = null

/**
 * 视口尺寸 / 全屏态 / dpr 变化后的统一重渲：作废旧动画与预取，按最新实测尺寸重渲当前页组。
 * 纵向由 VerticalScrollView 的 ResizeObserver 自管；文字型 EPUB 由 EpubReaderView 自管。
 */
function rerenderAfterGeometryChange(): void {
  if (isVertical.value || isEpubText.value) return
  clearBurstSession()
  cancelTurnCurl()
  cancelPrefetch()
  // 重排期间淡出译文框，避免旧位置停留的框浮在新页面尺寸上
  holdAiOverlay()
  void renderCurrentSpread().finally(() => releaseAiOverlay())
}

function onResize() {
  // 纵向由 VerticalScrollView 的 ResizeObserver 自行重排重渲；文字型 EPUB 尺寸由 EpubReaderView 自己处理
  if (isVertical.value || isEpubText.value) return
  if (resizeTimer) clearTimeout(resizeTimer)
  // 防抖：连续拖拽窗口只重渲最后一帧；缓存签名含视口尺寸，旧位图与旧覆盖层自动失效。
  // smart 要按新视口重算计划（双页还要重探针），比常规档位更敏感，防抖收紧到 120ms
  const delay = reader.zoomMode === 'smart' ? SMART_RECALC_DEBOUNCE_MS : RESIZE_DEBOUNCE_MS
  resizeTimer = setTimeout(() => {
    resizeTimer = null
    rerenderAfterGeometryChange()
  }, delay)
}

/**
 * 全屏切换后的清晰度修复（移植上游方案 §7.3）：
 * 等两帧让合成器提交新尺寸 → 请主进程复位页面缩放（清整层缩放 + 整幅重绘）→ 强制重建合成层 →
 * 按实测尺寸重渲。纵向 / 文字型 EPUB 各自有重排路径，这里只做缩放复位与层重建。
 */
watch(isFullscreen, async () => {
  if (isEpubText.value) return
  if (SHARPNESS_FIX.fullscreenRepaint) {
    await doubleRaf()
    void ipc.window.resetPageScale().catch(() => undefined)
    if (SHARPNESS_FIX.layerRebuild) forceRepaint(pageAreaEl.value ?? rootEl.value)
  }
  rerenderAfterGeometryChange()
})

/** 表单控件（底栏滑块等）聚焦时仍需让给控件的按键；其余快捷键照常生效 */
const FORM_NAV_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  ' ',
  'Enter',
])

function onKeydown(e: KeyboardEvent) {
  // 文字型 EPUB 由 EpubReaderView 自行处理：模板只是按形态二选一渲染子视图，本组件仍处于挂载态，
  // 两边都监听 window 会让同一次按键被执行两遍——F / A 这类 toggle 快捷键会互相抵消
  // （进了全屏又退出、启动选词又结束），Esc 也会先退全屏再被第二遍判成「返回文库」
  if (isEpubText.value) return
  // 清晰度采样：Ctrl+Alt+Shift+D（结果写主进程日志）
  if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
    e.preventDefault()
    sampleReaderSharpness({
      container: pageAreaEl.value,
      zoomMode: reader.zoomMode,
      doublePage: reader.mode === 'double',
      zoomScale: reader.zoomScale,
    })
    return
  }
  const target = e.target as HTMLElement
  // 只让位导航键：拖过滑块后焦点留在 input 上时，A / F 等快捷键仍应生效
  const inField =
    target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA'
  if (inField && FORM_NAV_KEYS.has(e.key)) {
    return // 滑块等控件聚焦时让方向键留给控件自身
  }
  // 上→下：上下键 / 翻页键滚动一行，绝不进入翻页动画管线
  if (isVertical.value) {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
      case 'PageDown':
        verticalStep(1)
        return
      case 'ArrowUp':
      case 'ArrowLeft':
      case 'PageUp':
        verticalStep(-1)
        return
      case ' ':
        verticalStep(e.shiftKey ? -1 : 1)
        return
      case 'Home':
        verticalRef.value?.scrollToPage(reader.spreads[0]?.firstPage ?? 1)
        return
      case 'End':
        verticalRef.value?.scrollToPage(
          reader.spreads[reader.spreads.length - 1]?.firstPage ?? 1
        )
        return
      case 'd':
      case 'D':
        reader.setMode(reader.mode === 'single' ? 'double' : 'single')
        return
      case 'r':
      case 'R':
        cycleDirection()
        return
      case 'f':
      case 'F':
        toggleFullscreen()
        return
      case 'a':
      case 'A':
        // 纵向同样进出选词：选词期间滚轮保留原生滚动（onWheel 早退不 preventDefault）
        if (!aiReady.value) showAiNotice(t('ai.disabledTip'))
        else toggleAiSelect()
        return
      case 'Escape':
        onReaderEscape()
        return
      case '=':
      case '+':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          stepZoom(0.1)
        }
        return
      case '-':
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          stepZoom(-0.1)
        }
        return
    }
    return
  }

  // 左右键固定语义（左=上一页、右=下一页），不随 RTL 翻转：
  // 通用操作习惯优先于阅读方向的几何隐喻
  switch (e.key) {
    case 'ArrowRight':
      reader.next()
      break
    case 'ArrowLeft':
      reader.prev()
      break
    case 'ArrowDown':
      // 上下方向键同样翻页（阅读器为页组制，无垂直浏览滚动冲突）
      reader.next()
      break
    case 'ArrowUp':
      reader.prev()
      break
    case ' ':
      e.shiftKey ? reader.prev() : reader.next()
      break
    case 'PageDown':
      reader.next()
      break
    case 'PageUp':
      reader.prev()
      break
    case 'Home':
      reader.goTo(0)
      break
    case 'End':
      reader.goTo(reader.spreads.length - 1)
      break
    case '=':
    case '+':
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        stepZoom(0.1)
      }
      break
    case '-':
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        stepZoom(-0.1)
      }
      break
    case 'd':
    case 'D':
      reader.setMode(reader.mode === 'single' ? 'double' : 'single')
      break
    case 'r':
    case 'R':
      cycleDirection()
      break
    case 'f':
    case 'F':
      toggleFullscreen()
      break
    case 'a':
    case 'A':
      // 未启用时只提示，不进选词态
      if (!aiReady.value) showAiNotice(t('ai.disabledTip'))
      else toggleAiSelect()
      break
    case 'Escape':
      onReaderEscape()
      break
  }
}
</script>

<style scoped>
.reader-view {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
  overflow: hidden;
  outline: none;
}

.top-bar,
.bottom-bar {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 16px;
  /* macOS 深色 vibrant 材质：半透明深灰 + 高斯模糊 */
  background: rgba(28, 28, 30, 0.6);
  backdrop-filter: blur(20px) saturate(180%);
  color: #fff;
  opacity: 0;
  transition: opacity 0.2s;
  /* z3：适高模式下页顶译文框（z2）与工具栏几何重叠时，工具栏必须在上 */
  z-index: 3;
}

.top-bar {
  top: 0;
  /* 返回按钮水平落点对齐设置页页头：非 mac 左 40px；mac 由全局 .platform-mac .top-bar 覆盖为 84px */
  padding: 8px 40px;
}

.bottom-bar {
  bottom: 0;
}

.top-bar.visible,
.bottom-bar.visible {
  opacity: 1;
}

/* 淡出态不拦截指针：选词期工具栏隐藏后从顶部起手拖框不应命中不可见按钮 */
.top-bar:not(.visible),
.bottom-bar:not(.visible) {
  pointer-events: none;
}

.book-nav {
  font-size: 12px;
  padding: 4px 10px;
  white-space: nowrap;
  flex-shrink: 0;
}

.book-nav:disabled {
  opacity: 0.35;
  cursor: default;
}

.title {
  flex: 1;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.controls {
  display: flex;
  gap: 8px;
  align-items: center;
}

/* —— AI 框选翻译：入口按钮组的样式随组件（AiReaderMenu）自带 —— */

/* 底部提示胶囊：选词提示 / 未启用提示 */
.ai-notice {
  position: absolute;
  left: 50%;
  bottom: 64px;
  z-index: 4;
  transform: translateX(-50%);
  padding: 8px 14px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(12px) saturate(160%);
  color: #fff;
  font-size: 12px;
  line-height: 1.3;
  pointer-events: none;
  animation: ai-notice-in 160ms ease-out;
}

@keyframes ai-notice-in {
  from {
    opacity: 0;
    transform: translate(-50%, 6px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}

/* 翻页 / 重排 / 停留计时期间隐藏译文覆盖层（作用于子组件根节点）：橡皮筋等残留元素一并隐身 */
.reader-view.ai-overlay-fading .ai-layer {
  opacity: 0;
  /* 隐藏必须瞬时：120ms 淡出会与新页首帧叠成「闪一下再消失」 */
  transition: none;
}

/* 隐身期间也不吃指针：否则会点到看不见的框 / 选词热区，连带吞掉热区翻页（子元素各自声明了 auto） */
.reader-view.ai-overlay-fading :deep(.ai-layer),
.reader-view.ai-overlay-fading :deep(.ai-layer *) {
  pointer-events: none;
}

.ai-layer {
  transition: opacity 0.12s ease;
}

.icon-btn,
.controls button {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.4);
  color: #fff;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
}

/* 单本封面按钮：文案随语言变长（英文 / 日文），禁换行避免顶栏被撑高 */
.controls .cover-single {
  white-space: nowrap;
}

.zoom-select,
.direction-select {
  /* 深色顶栏变体：透明底 + 半透明白描边，尺寸对齐相邻 .controls button */
  --select-height: 26px;
  --select-min-width: 104px;
  --select-radius: 4px;
  --select-padding: 0 6px;
  --select-bg: transparent;
  --select-color: #fff;
  --select-border: rgba(255, 255, 255, 0.4);
  --select-shadow: none;
  --select-hover-bg: rgba(255, 255, 255, 0.1);
  --select-hover-border: rgba(255, 255, 255, 0.65);
  --select-open-bg: rgba(255, 255, 255, 0.1);
  --select-focus-border: rgba(255, 255, 255, 0.85);
  --select-focus-ring: rgba(255, 255, 255, 0.18);
  --select-chevron: rgba(255, 255, 255, 0.7);
  --select-chevron-strong: #fff;
}

/* 缩放小字提示的定位锚：贴在下拉正下方，不参与顶栏高度 */
.zoom-wrap {
  position: relative;
  display: inline-flex;
}

.zoom-note {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  margin: 0;
  padding: 5px 9px;
  white-space: nowrap;
  font-size: 11.5px;
  line-height: 1.3;
  color: rgba(255, 255, 255, 0.92);
  background: rgba(24, 24, 26, 0.86);
  backdrop-filter: blur(14px) saturate(160%);
  border-radius: 6px;
  pointer-events: none;
}

.zoom-note-enter-active,
.zoom-note-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.zoom-note-enter-from,
.zoom-note-leave-to {
  opacity: 0;
  transform: translateY(-2px);
}

/* —— 打开态：居中玻璃胶囊（不遮挡画面外的任何信息，8s/30s 分级） —— */
.load-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
  pointer-events: none;
}

.load-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  min-width: 232px;
  max-width: min(70vw, 420px);
  padding: 16px 20px;
  border-radius: 14px;
  background: rgba(28, 28, 30, 0.62);
  backdrop-filter: blur(20px) saturate(180%);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  pointer-events: auto;
}

.load-title {
  margin: 0;
  max-width: 100%;
  font-size: 12.5px;
  line-height: 1.45;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 细进度条 160×3：确定态按已渲染页数填充，不确定态扫光 */
.load-bar {
  position: relative;
  width: 160px;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  overflow: hidden;
}

.load-bar i {
  position: absolute;
  inset: 0 auto 0 0;
  display: block;
  width: 0;
  border-radius: 999px;
  background: var(--brand, #0a84ff);
  transition: width 0.18s ease;
}

.load-bar.is-indeterminate i {
  width: 40%;
  animation: load-sweep 1.1s ease-in-out infinite;
}

@keyframes load-sweep {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(250%);
  }
}

.load-note {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.66);
  text-align: center;
}

.load-actions,
.state-actions {
  display: flex;
  gap: 8px;
}

.load-actions button,
.state-actions button {
  padding: 5px 12px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.load-actions button:hover,
.state-actions button:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* —— 单页失败占位：只盖这一页，页面尺寸由占位自身撑开 —— */
.page-failed {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 240px;
  min-height: 320px;
  padding: 20px;
  box-sizing: border-box;
  background: rgba(18, 18, 20, 0.92);
  color: rgba(255, 255, 255, 0.82);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}

.page-failed-icon {
  font-size: 22px;
  line-height: 1;
  opacity: 0.7;
}

/* canvas 未成功绘制时尺寸为 0：由占位把页盒撑开，避免整页塌陷 */
.page-wrap:has(.page-failed) {
  min-width: 240px;
  min-height: 320px;
}

.page-failed p {
  margin: 0;
}

.page-failed button {
  padding: 5px 14px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: transparent;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.page-failed button:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* —— 连续失败提示条：顶部居中玻璃条（在顶栏之下、不挡翻页热区） —— */
.broken-banner {
  position: absolute;
  top: 56px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(80vw, 560px);
  padding: 8px 10px 8px 14px;
  border-radius: 10px;
  background: rgba(28, 28, 30, 0.78);
  backdrop-filter: blur(18px) saturate(170%);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
}

.broken-text {
  flex: 1;
  min-width: 0;
}

.broken-banner button {
  flex: 0 0 auto;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.32);
  background: transparent;
  color: #fff;
  font-size: 11.5px;
  cursor: pointer;
}

.broken-banner button:hover {
  background: rgba(255, 255, 255, 0.12);
}

.broken-close {
  border-color: transparent !important;
  padding: 4px 6px !important;
}

.broken-enter-active,
.broken-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.broken-enter-from,
.broken-leave-to {
  opacity: 0;
  transform: translate(-50%, -6px);
}

.page-area {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  /* 隐藏滚动条（双页适高时水平滚动条白色轨道横在底部，影响阅读）：
     滚动能力保留，用拖拽平移 / 滚轮 / 方向键导航 */
  scrollbar-width: none;
}

/* 上→下：纵向视图是唯一滚动容器，外层不参与布局与滚动 */
.page-area.is-vertical {
  display: block;
  overflow: hidden;
}

.page-area::-webkit-scrollbar {
  display: none;
}

.page-wrap {
  /* canvas 是 inline 元素：行内基线的 descender 会在底部留出缝隙，必须块化消除 */
  display: block;
  line-height: 0;
  /* AI 译文覆盖层的定位父级：覆盖层用 inset:0 铺满页盒，坐标全部百分比 */
  position: relative;
}

/* 跨页无缝：仅相邻两页之间让后一页压过去 0.5px，消除各自取整累计出的亚像素缝；
   首张不加负边距，否则单页/整组会被无端往左拽半像素（亚像素相位偏移导致发虚） */
.page-wrap + .page-wrap {
  margin-left: -0.5px;
}

/* 滑块拖动预览：浮在进度条上方，不参与布局也不用点击 */
.page-preview {
  position: fixed;
  bottom: 96px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.72);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  pointer-events: none;
}

.ai-select-hint {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 8;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.92);
  background: rgba(0, 0, 0, 0.62);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  /* 不吃指针：提示条正好压在页面下缘，挡住的话用户没法框底部的气泡 */
  pointer-events: none;
}

.ai-select-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #0a84ff;
  box-shadow: 0 0 0 3px rgba(10, 132, 255, 0.28);
}

.page-preview img {
  display: block;
  max-width: 130px;
  max-height: 180px;
  border-radius: 6px;
}

.page-preview span {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.85);
}

.page-content {
  /* 不参与 .page-area 的 flex 压缩、宽按内容固有尺寸算：
     两页像素对齐后的 CSS 宽之和即使多出零点几像素，也不会被压扁或挤偏 */
  flex: none;
  width: max-content;
  margin: auto;
  display: flex;
  align-items: center;
  /* 双页对页紧贴，不留间隙；无内边距，页面贴满视口 */
  gap: 0;
  padding: 0;
}

/* —— 翻页动画：纸张卷曲由 pageCurl.ts 覆盖层绘制，此处仅保留位图上屏的短淡入 —— */
.page-wrap canvas {
  animation: canvas-in 160ms ease-out;
}

@keyframes canvas-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

/* 系统开启“减弱动态效果”时关闭动画 */
@media (prefers-reduced-motion: reduce) {
  .page-wrap canvas {
    animation: none;
  }
}

/* 尺寸完全由渲染层决定（style.width/height 即渲染目标尺寸），不做 CSS 钳制：
   钳制会让静态显示盒小于渲染尺寸，与快照/翻页动画的坐标系不一致，翻页时出现伸缩/缩放感；
   内容超出视口时由 .page-area 滚动 / 拖拽平移承接 */
.page-wrap canvas {
  display: block;
}

.state-tip {
  margin: auto;
  color: #888;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.state-tip button {
  padding: 6px 16px;
  border: 1px solid #555;
  border-radius: 4px;
  background: transparent;
  color: #ccc;
  cursor: pointer;
}

.hotzone {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 33%;
  z-index: 1;
}

.hotzone-left {
  left: 0;
}

.hotzone-right {
  right: 0;
}

.page-indicator {
  min-width: 80px;
}

.nav-btn {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.4);
  color: #fff;
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 4px;
  white-space: nowrap;
}

.nav-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}

.nav-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.page-slider {
  flex: 1;
}
</style>

<style>
/* 拖拽平移中的全局反馈（非 scoped，作用于 body） */
body.panning {
  cursor: grabbing !important;
  user-select: none;
}
</style>
