import { defineStore } from 'pinia'
import { computed, markRaw, ref, shallowRef } from 'vue'
import type {
  Direction,
  LayoutPolicy,
  ReadingMode,
  ReadingProgress,
  RowOrder,
  ZoomMode,
} from '../../shared/types'
import { isPagedImageFormat, normalizeZoomMode } from '../../shared/types'
import { ipc } from '../services/ipc'
import { t } from '../i18n'
import { loadPdfWithTask, type PdfLoadingTask } from '../services/pdf'
import type { PageDocument } from '../services/pageRenderer'
import { clearPageSizeCache, probePageSize } from '../services/pageSize'
import { clearReaderKindCache } from '../services/readerKind'
import { buildSpreads, findSpreadIndexByPage, type Spread } from '../services/spread'
import { axisOf } from '../services/pageKind'
import { buildSegments, segmentOf, type Segment } from '../services/layoutPlan'
import { useSettingsStore } from './settings'

/** 空集合常量：避免每次重建页组都新分配一个 Set */
const EMPTY_PAGES: ReadonlySet<number> = new Set<number>()

/** 打开时首屏方向最多等页型地图这么久（命中缓存时立即返回，首次打开才吃满） */
const FIRST_FRAME_ASPECT_WAIT_MS = 250

let saveTimer: ReturnType<typeof setTimeout> | null = null

export const useReaderStore = defineStore('reader', () => {
  const bookId = ref<number | null>(null)
  // shallowRef：ref 的 UnwrapRef 会深度展开 pdf 文档对象并丢失类私有字段，_value 与 PageDocument 不再兼容
  const doc = shallowRef<PageDocument | null>(null)
  /** PDF 文档配套的 loadingTask，close 时销毁以释放 pdf.js worker 资源；CBZ 无长生命周期句柄故恒为 null */
  let loadingTask: PdfLoadingTask | null = null
  /**
   * 本次打开的是否为「图片逐页 EPUB」。
   * 决定进度字段写法（必须写 percentage、cfi 置空）与页数来源（虚拟页表长度），
   * 也用于识别旧 EPUB 记录（cfi 非空）做一次性迁移。
   */
  let pagedEpub = false
  const numPages = ref(0)
  const mode = ref<ReadingMode>('single')
  const direction = ref<Direction>('rtl')
  /**
   * 方向的决策方式：auto = 智能切换（按页型自动换轴），manual = 用户显式选过。
   * direction 在 auto 下仍然有效，但只作为「横向段往哪边翻」的页序口径。
   */
  const layoutPolicy = ref<LayoutPolicy>('auto')
  /** 每页高宽比（0 = 未知）；异步到达，未到达时全书按单一轴处理 */
  const aspectRatios = ref<number[]>([])
  /**
   * 用户当前停留的页码：布局重建的唯一锚点。
   * 必须独立于 spreads——若从 currentIndex 反推页码，会与「页组表依赖方向」形成循环依赖。
   */
  const anchorPage = ref(1)
  /** 当前 spreads 是按哪个方向构建的：翻页跨段时用它判断是否需要重建 */
  const spreadsDirection = ref<Direction>('rtl')
  /** 纵向页内偏移（0~1）：长图一页占多屏，续读要回到「第几屏」而不是页首 */
  const anchorOffset = ref(0)
  /** 纵向双页行内页序：切入 ttb 时取当时的横向方向；默认左→右 */
  const rowOrder = ref<RowOrder>('ltr')
  const coverSinglePage = ref(true)
  /** 本书的单本封面设置：null = 跟随全局设置；非 null 为用户在阅读页显式指定，随进度落盘 */
  const coverSingleOverride = ref<boolean | null>(null)
  const zoomMode = ref<ZoomMode>('fitHeight')
  const zoomScale = ref(1)
  const spreads = ref<Spread[]>([])
  const currentIndex = ref(0)
  /** 翻页导航序号：仅 goTo 递增；模式/方向切换直接改 currentIndex，不递增 */
  const navCount = ref(0)

  /** 段落切分：页型变化时重算，页型未到达时为空（全书按单一方向处理） */
  const segments = computed<Segment[]>(() => buildSegments(aspectRatios.value))

  /** 横向段使用的方向：direction 本身是 ttb 时（用户从纵向切到智能）用行内页序推断 */
  const horizontalDirection = computed<Direction>(() =>
    direction.value !== 'ttb' ? direction.value : rowOrder.value === 'rtl' ? 'rtl' : 'ltr'
  )

  /**
   * 实际生效的方向（视图路由与顶栏显示的唯一来源）。
   * manual 下就是 direction；auto 下由「当前页所在段的页型」决定轴。
   */
  const effectiveDirection = computed<Direction>(() => {
    if (layoutPolicy.value !== 'auto') return direction.value
    const segment = segmentOf(segments.value, anchorPage.value)
    if (!segment) return direction.value
    return axisOf(segment.kind) === 'vertical' ? 'ttb' : horizontalDirection.value
  })

  const isAutoLayout = computed(() => layoutPolicy.value === 'auto')

  /**
   * 必须独占一组的页码（仅 auto 生效）：
   * 长图段每页独占（纵向一行一张长图），每段首页独占（跨页组不得横跨两段）。
   */
  const forcedSinglePages = computed<ReadonlySet<number>>(() => {
    if (layoutPolicy.value !== 'auto' || segments.value.length === 0) return EMPTY_PAGES
    const set = new Set<number>()
    segments.value.forEach((segment, index) => {
      if (index > 0) set.add(segment.start)
      if (segment.kind === 'long') {
        for (let page = segment.start; page <= segment.end; page++) set.add(page)
      }
    })
    return set
  })

  function rebuildSpreads(keepPage?: number) {
    spreadsDirection.value = effectiveDirection.value
    spreads.value = buildSpreads(numPages.value, {
      mode: mode.value,
      direction: effectiveDirection.value,
      coverSinglePage: coverSinglePage.value,
      rowOrder: rowOrder.value,
      forceSinglePages: forcedSinglePages.value,
    })
    if (keepPage !== undefined) {
      currentIndex.value = findSpreadIndexByPage(spreads.value, keepPage)
    }
  }

  async function open(id: number) {
    const settingsStore = useSettingsStore()
    if (!settingsStore.loaded) await settingsStore.load()

    const result = await ipc.reader.open(id)
    bookId.value = id
    // 图片型 EPUB：主进程已建好虚拟页表，这里与 CBZ 完全同构（一页 = 一张图），不碰 pdf.js
    pagedEpub = result.format === 'epub' && result.paged === true

    if (pagedEpub) {
      // 页数来自页表；为 0 说明包内没有可展示的图片（损坏 / 空书）
      if (result.numPages <= 0) throw new Error(t('reader.epubNoPages'))
      doc.value = markRaw({ kind: 'image' as const, format: 'epub' as const, bookId: id })
      numPages.value = result.numPages
    } else if (isPagedImageFormat(result.format)) {
      // 页数来自导入时的页表统计；为 0 说明无可用图片（文字型 / 加密 / 损坏），与 PDF 加载失败同样进错误页
      if (result.numPages <= 0) {
        // 三种格式各有一句更贴切的提示，按格式取键
        const emptyKeys = {
          mobi: 'reader.mobiNoImages',
          dir: 'reader.dirNoImages',
          cbz: 'reader.zipNoImages',
        } as const
        throw new Error(t(emptyKeys[result.format]))
      }
      doc.value = markRaw({ kind: 'image' as const, format: result.format, bookId: id })
      numPages.value = result.numPages
    } else {
      const loaded = await loadPdfWithTask(result.fileUrl)
      loadingTask = loaded.task
      doc.value = markRaw({ kind: 'pdf' as const, pdf: loaded.doc })
      numPages.value = result.numPages || loaded.doc.numPages
    }

    const progress = result.progress
    mode.value = progress?.mode ?? settingsStore.settings.defaultMode
    direction.value = progress?.direction ?? settingsStore.settings.defaultDirection
    // 有进度但没策略字段 = 旧版本记录，一律按手动处理：升级不得篡改历史书目的阅读方式；
    // 从未打开过的书跟随设置页的默认策略（出厂值为智能）
    layoutPolicy.value = progress
      ? (progress.layoutPolicy ?? 'manual')
      : settingsStore.settings.defaultLayoutPolicy
    // 纵向行内页序：仅在进度里保存过（上次就是 ttb）时存在，否则保持默认左→右
    rowOrder.value = progress?.rowOrder ?? 'ltr'
    // 单本封面：进度里有值（用户在本节点过按钮）优先，否则跟随全局设置
    coverSingleOverride.value = progress?.coverSinglePage ?? null
    coverSinglePage.value = coverSingleOverride.value ?? settingsStore.settings.coverSinglePage
    // 单本记忆优先（可能是 custom）；无记忆时用设置页默认值，经 normalizeZoomMode 挡脏值
    zoomMode.value = progress?.zoom.mode ?? normalizeZoomMode(settingsStore.settings.defaultZoomMode)
    zoomScale.value = progress?.zoom.scale ?? 1

    let startPage = progress?.page ?? 1
    // 旧 EPUB 记录一次性迁移：cfi 非空 = 旧口径（spine 序号），换算成虚拟页号并立即落盘。
    // 必须等 rebuildSpreads 之后再 flush，否则落盘的是上一本书/空的页组位置
    let migrated = false
    if (pagedEpub && progress && typeof progress.cfi === 'string' && progress.cfi) {
      startPage = legacyPageOf(progress, numPages.value)
      // 旧记录若已是 100% 缩放，等价于「整页适合视口」= 新的 smart
      zoomMode.value = 'smart'
      zoomScale.value = 1
      migrated = true
    }

    anchorPage.value = startPage
    anchorOffset.value = progress?.scrollOffset ?? 0
    rebuildSpreads(startPage)
    if (migrated) flushProgress()
    // 页型地图异步加载：绝不阻塞打开。未到达前全书按单一轴显示，到达后按「当前页」重新布局，
    // 不用打开时的首页——用户可能已经翻了几页，用旧锚点会把画面拽回去。
    // 首帧方向尽量准：最多等一小会儿（命中缓存时几乎是 0），超时就先显示、后台继续算，
    // 否则一本开局就是条漫的书会先横着显示一帧再突然转成纵向。
    await Promise.race([
      loadAspectMap(),
      new Promise<void>((resolve) => setTimeout(resolve, FIRST_FRAME_ASPECT_WAIT_MS)),
    ])
  }

  /**
   * 拉取页型地图并按需重新布局（不抛出：失败等同于「本书没有智能能力」，其余功能照常）。
   * 图片型走主进程读文件头；PDF 由渲染层用 getViewport 逐页量完后回传缓存。
   */
  async function loadAspectMap() {
    const id = bookId.value
    if (id == null) return
    try {
      const result = await ipc.reader.aspectMap(id)
      if (bookId.value !== id) return
      let ratios = result.ratios
      if (ratios.length === 0) {
        ratios = await measureDocumentAspects(id)
        if (bookId.value !== id || ratios.length === 0) return
        // 回传保存：下次打开零成本（主进程负责算文件版本键）
        void ipc.reader.saveAspectMap(id, ratios).catch(() => undefined)
      }
      if (ratios.length === 0) return
      aspectRatios.value = ratios
      if (layoutPolicy.value === 'auto') rebuildSpreads(anchorPage.value)
    } catch (error) {
      // 页型拿不到不影响阅读，只是本书没有自动切换
      console.warn('[reader] 页型地图加载失败', error)
    }
  }

  /** PDF 页型（渲染层量）：每 40 页让出一帧，避免长书把渲染线程整块占满 */
  async function measureDocumentAspects(id: number): Promise<number[]> {
    const current = doc.value
    if (!current || current.kind !== 'pdf') return []
    const total = numPages.value
    const ratios: number[] = []
    for (let page = 1; page <= total; page++) {
      if (bookId.value !== id) return []
      const size = await probePageSize(current, page)
      ratios.push(size && size.width > 0 ? Math.round((size.height / size.width) * 1000) / 1000 : 0)
      if (page % 40 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return ratios
  }

  /**
   * 旧 EPUB 进度 → 虚拟页号（1 基，纯计算，不落盘）。
   * 旧 percentage 是「spine 序号 / spine 总数」，与图片页号不是严格线性（各文档图数不等），
   * 因此换算结果是近似定位（通常误差在 1 个文档内）；迁移后 page 语义从此稳定。
   */
  function legacyPageOf(progress: ReadingProgress, total: number): number {
    const safeTotal = Math.max(1, Math.floor(total))
    const pct = typeof progress.percentage === 'number' ? progress.percentage : 0
    return Math.min(safeTotal, Math.max(1, Math.round((pct / 100) * safeTotal)))
  }

  function setMode(next: ReadingMode) {
    mode.value = next
    rebuildSpreads(anchorPage.value)
    scheduleSave()
  }

  /**
   * 手动选方向：这是「用户开口」的唯一入口，一进这里就永久退出智能。
   * 之后再打开这本书，layoutPolicy 仍是 manual，软件不得自行改回 auto。
   */
  function setDirection(next: Direction) {
    if (next === 'ttb' && direction.value !== 'ttb') {
      // 切入纵向时记住当前横向方向作为行内页序（ltr → 左↔右，rtl → 右↔左）；
      // 已在纵向时再切换不动 rowOrder
      rowOrder.value = direction.value === 'rtl' ? 'rtl' : 'ltr'
    }
    layoutPolicy.value = 'manual'
    direction.value = next
    rebuildSpreads(anchorPage.value) // displayOrder 依赖方向镜像，切换后必须重建
    scheduleSave()
  }

  /**
   * 切换决策方式。
   * 转 manual 时把「此刻实际生效的方向」固化成 direction：否则从纵向段切到手动会立刻跳成 book 的旧方向，
   * 用户看到的是画面凭空跳一下，而不是「保持现状、只是不再自动」。
   */
  function setLayoutPolicy(next: LayoutPolicy) {
    if (layoutPolicy.value === next) return
    const frozen = effectiveDirection.value
    layoutPolicy.value = next
    if (next === 'manual') {
      if (frozen === 'ttb' && direction.value !== 'ttb') {
        rowOrder.value = direction.value === 'rtl' ? 'rtl' : 'ltr'
      }
      direction.value = frozen
    }
    rebuildSpreads(anchorPage.value)
    scheduleSave()
  }

  /** 纵向滚动上报页内偏移（0~1）；不触发落盘，由既有的 scheduleSave 节流带走 */
  function setAnchorOffset(ratio: number) {
    if (!Number.isFinite(ratio)) return
    const clamped = Math.min(1, Math.max(0, ratio))
    if (Math.abs(clamped - anchorOffset.value) < 0.01) return
    anchorOffset.value = clamped
  }

  function setZoom(nextMode: ZoomMode, scale = 1) {
    zoomMode.value = nextMode
    zoomScale.value = scale
    scheduleSave()
  }

  /**
   * 单本「双页封面单独成页」：写入本书覆盖值并立即重建页组。
   * 页码按当前页重新定位（与 setMode 同口径），避免组边界变化导致跳页。
   * @param next true = 封面单独成页；false = 封面与第 1 页并排
   */
  function setCoverSinglePage(next: boolean) {
    coverSingleOverride.value = next
    coverSinglePage.value = next
    rebuildSpreads(anchorPage.value)
    scheduleSave()
  }

  function goTo(index: number) {
    if (index < 0 || index >= spreads.value.length) return
    currentIndex.value = index
    const page = spreads.value[index].firstPage
    anchorPage.value = page
    // 翻过段边界：新页所在的轴与当前页组表不一致，必须按新轴重建并重新定位。
    // 这一步不是「翻页」而是「重排」——视图会整个换成另一个组件，所以不递增 navCount，
    // 否则调用方会按翻页去播卷曲动画，而画面其实已经换了。
    if (effectiveDirection.value !== spreadsDirection.value) {
      rebuildSpreads(page)
      scheduleSave()
      return
    }
    navCount.value++
    scheduleSave()
  }

  function next() {
    goTo(currentIndex.value + 1)
  }

  function prev() {
    goTo(currentIndex.value - 1)
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(flushProgress, 1000)
  }

  function flushProgress() {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (bookId.value == null) return
    const page = spreads.value[currentIndex.value]?.firstPage ?? anchorPage.value
    const total = numPages.value
    // 图片型 EPUB：Book.totalPages 恒为 0，进度环唯一来源是 percentage；
    // cfi 必须显式置空——否则下次打开会被「cfi 非空」误判成旧记录再迁移一次
    const epubFields =
      pagedEpub && total > 0
        ? { percentage: Math.round((page / total) * 1000) / 10, cfi: null }
        : {}
    ipc.reader.saveProgress(bookId.value, {
      page,
      ...epubFields,
      mode: mode.value,
      direction: direction.value,
      layoutPolicy: layoutPolicy.value,
      rowOrder: rowOrder.value,
      // 只有纵向才有页内偏移；横向恒存 0，避免切回横向后带着旧的纵向偏移
      scrollOffset: effectiveDirection.value === 'ttb' ? anchorOffset.value : 0,
      // null = 跟随全局：未点过按钮的书不固化全局值，设置页改全局后它仍跟随
      coverSinglePage: coverSingleOverride.value,
      zoom: { mode: zoomMode.value, scale: zoomScale.value },
      updatedAt: Date.now(),
    })
  }

  function close() {
    flushProgress()
    // 会话级缓存按书释放：页尺寸探针（smart 双页用）与形态判定都只服务当前这本书
    const id = bookId.value
    if (id != null) {
      clearPageSizeCache(id)
      clearReaderKindCache(id)
    }
    pagedEpub = false
    void loadingTask?.destroy().catch(() => undefined)
    loadingTask = null
    doc.value = null
    bookId.value = null
    spreads.value = []
    currentIndex.value = 0
    // 页型与锚点按书清空：下一本书的页型绝不能沿用上一本的
    aspectRatios.value = []
    anchorPage.value = 1
    anchorOffset.value = 0
    layoutPolicy.value = 'auto'
    spreadsDirection.value = 'rtl'
  }

  return {
    bookId,
    doc,
    numPages,
    mode,
    direction,
    layoutPolicy,
    isAutoLayout,
    effectiveDirection,
    segments,
    aspectRatios,
    anchorPage,
    anchorOffset,
    rowOrder,
    coverSinglePage,
    coverSingleOverride,
    zoomMode,
    zoomScale,
    spreads,
    currentIndex,
    navCount,
    open,
    setMode,
    setDirection,
    setLayoutPolicy,
    setAnchorOffset,
    setZoom,
    setCoverSinglePage,
    goTo,
    next,
    prev,
    flushProgress,
    close,
  }
})
