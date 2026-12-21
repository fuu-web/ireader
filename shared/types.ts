// 前后端（主进程 / 渲染进程）共享的类型与常量定义
// 对应设计文档 §6.4

import { AI_PROMPT_MAX_LEN } from './aiPrompts'

export type ReadingMode = 'single' | 'double'
/**
 * 阅读方向：
 * - ltr：左→右（韩漫），横向分屏，向右翻页
 * - rtl：右→左（日漫），横向分屏，向左翻页
 * - ttb：上→下（条漫），纵向连续滚动，不播翻页动画，行间固定 16px
 */
export type Direction = 'ltr' | 'rtl' | 'ttb'
/**
 * 阅读方向的决策方式：
 * - auto  ：智能切换——按本书页型自动在「上→下」与横向之间切换，direction 字段保留但被忽略
 * - manual：用户显式选过方向，永不被自动逻辑改写（旧记录 layout_policy 为空即按 manual 处理）
 */
export type LayoutPolicy = 'auto' | 'manual'
/**
 * 纵向（ttb）双页行内页序：沿用切入纵向前的横向方向（ltr = 行内左→右）。
 * 与 Direction 分开保存：方向切为 ttb 后已丢失原横向方向，需单独记住并持久化。
 */
export type RowOrder = 'ltr' | 'rtl'
/**
 * 缩放档位：
 * - smart：智能分辨（整页完整可见，按单页/跨页整体 contain，绝不裁切）
 * - fitWidth：适宽；fitHeight：适高；original：原始尺寸；custom：按百分比自定义
 */
export type ZoomMode = 'smart' | 'fitWidth' | 'fitHeight' | 'original' | 'custom'
/** 主页排序键：只剩两个不会因「打开一本书」而变化的维度
 *  （最近打开会让书跳位，和「返回原位」互斥，已移除） */
export type SortBy = 'addedAt' | 'title'
export type SortOrder = 'asc' | 'desc'
export type BookFormat = 'pdf' | 'epub' | 'cbz' | 'mobi' | 'dir'

/**
 * 逐页图片供给的格式：由主进程按页读图、渲染层走同一套页组/缓存管线
 * （`ireader://{format}/{bookId}/{page}`）。新增此类格式时只需改这里。
 */
export const PAGED_IMAGE_FORMATS = ['cbz', 'mobi', 'dir'] as const
export type PagedImageFormat = (typeof PAGED_IMAGE_FORMATS)[number]

/** 该格式是否按「逐页图片」供给（cbz / mobi / dir） */
export function isPagedImageFormat(format: BookFormat): format is PagedImageFormat {
  return (PAGED_IMAGE_FORMATS as readonly string[]).includes(format)
}

/**
 * 渲染层「页面来源格式」：逐页图片供给的四种（cbz / mobi / dir 直读条目，
 * epub 走 ireader://epubpage/{id}/{page} 的虚拟页表子协议）。
 */
export type PageSourceFormat = PagedImageFormat | 'epub'

export interface ReadingProgress {
  page: number // 当前页组第一页页码，从 1 起
  /** EPUB：断点续读的 CFI 定位（仅 epub 书使用） */
  cfi?: string | null
  /** EPUB：阅读进度百分比 0-100（供文库进度圆环，仅 epub 书使用） */
  percentage?: number | null
  mode: ReadingMode
  direction: Direction
  /**
   * 方向的决策方式：auto = 智能切换（按页型自动换轴）；manual / 缺省 = 用户显式选择。
   * 与 direction 分开存：auto 下 direction 仍然保留，作为「横向段往哪边翻」的页序口径。
   */
  layoutPolicy?: LayoutPolicy
  /** 纵向双页行内页序；缺省左→右（仅 ttb 生效，横向方向忽略） */
  rowOrder?: RowOrder
  /**
   * 纵向模式下的页内偏移（0~1，相对当前页高度）。
   * 长图一页占 3~6 屏，只记页码会让续读回到页首——用户丢的是「读到第几屏」。
   */
  scrollOffset?: number
  /** 本书是否单独指定「双页封面单独成页」；null / 缺省 = 跟随全局设置（仅双页模式生效） */
  coverSinglePage?: boolean | null
  zoom: { mode: ZoomMode; scale: number }
  updatedAt: number
}

export interface Book {
  id: number
  title: string
  filePath: string
  /** 文件格式，按扩展名派生 */
  format: BookFormat
  fileSize: number
  totalPages: number
  coverUrl: string | null // ireader://cover/{id}
  addedAt: number
  lastOpenedAt: number | null
  collectionId: number | null // 所属合集；null = 未分组
  /** 独立文件直接归属的空间；合集成员跟随合集（此字段为 null） */
  spaceId: number | null
  /** 作者（画廊格式由 info.json 提供；普通文件为 null） */
  author: string | null
  /** ComicInfo.xml 的系列名（同系列各卷共用）；无元数据为 null */
  series: string | null
  /** ComicInfo.xml 的卷号（字符串：1 / 1.5 / SP）；无元数据为 null */
  volume: string | null
  missing: boolean
  progress: ReadingProgress | null
}

export interface Collection {
  id: number
  title: string
  createdAt: number
  /** 所属空间；成员书的空间跟随合集 */
  spaceId: number | null
}

/** 用户创建的空间（「全部文件」「已看完」是界面固定项，不入库）。 */
export interface Space {
  id: number
  title: string
  createdAt: number
}

/** 可分配归属的顶层项目。 */
export interface SpaceAssignmentTarget {
  target: 'collection' | 'book'
  id: number
}

/** 顶层项目的空间分配；null 表示归属清空（仅在「全部文件」显示）。 */
export interface SpaceAssignment extends SpaceAssignmentTarget {
  spaceId: number | null
}

/** 将多个顶层项目批量分配到同一个空间。 */
export interface SpaceBatchAssignment {
  targets: SpaceAssignmentTarget[]
  spaceId: number | null
}

/**
 * 侧栏当前选中的“空间”：
 * - null：全部文件
 * - 'finished'：已看完（本地桥接项，按阅读进度实时派生，不落库）
 * - number：自定义空间 id
 */
export type SpaceSelection = number | 'finished' | null

/** 界面语言偏好；system = 跟随操作系统语言 */
export const LOCALE_PREFERENCES = ['system', 'zh-CN', 'en', 'ja'] as const
export type LocalePreference = (typeof LOCALE_PREFERENCES)[number]
/** 实际生效的界面语言（不含 system） */
export type AppLocale = 'zh-CN' | 'en' | 'ja'

/** 译文目标语言：简体中文 / 英文 / 日文 */
export const AI_TARGET_LANGS = ['zh-CN', 'en', 'ja'] as const
export type AiTargetLang = (typeof AI_TARGET_LANGS)[number]

/** 接口协议：openai = /chat/completions；anthropic = /v1/messages（DeepSeek 的 /anthropic 端点属于此类） */
export const AI_PROTOCOLS = ['openai', 'anthropic'] as const
export type AiProtocol = (typeof AI_PROTOCOLS)[number]

/** 单个模型服务配置（明文存于 settings JSON，取舍见 spec §13 风险表） */
export interface AiProviderConfig {
  /** 渲染层生成的本地 id（时间戳），仅用于列表选中与增删，不参与请求 */
  id: number
  /** 展示名，如「GPT-4o mini」 */
  name: string
  /** 基础地址，如 https://api.openai.com/v1 或 https://api.deepseek.com/anthropic */
  baseUrl: string
  apiKey: string
  /** 模型名，如 gpt-4o-mini */
  model: string
  /** 请求协议；旧配置缺此字段时由 normalizeAiSettings 补齐为 openai */
  protocol: AiProtocol
}

/** AI 自定义提示词覆盖项：null / 空串 = 使用默认模板（默认模板见 shared/aiPrompts.ts） */
export interface AiPromptOverrides {
  /** 单框翻译提示词；可用占位符 {{title}} / {{lang}} */
  translate: string | null
  /** 整页翻译提示词；可用占位符 {{title}} / {{lang}} */
  page: string | null
}

/** AI 框选翻译设置（Settings.ai） */
export interface AiSettings {
  enabled: boolean
  targetLang: AiTargetLang
  /** 当前使用配置的 id；null = 未选择 */
  activeProviderId: number | null
  providers: AiProviderConfig[]
  /** 自定义提示词；不填则走内置默认 */
  prompts: AiPromptOverrides
}

/** 作品名显示过滤：按括号类型剥掉「括号段」，只影响显示，不改库里的 title */
export interface TitleFilterRules {
  /** 方括号：[汉化组] / [C107] */
  square: boolean
  /** 圆括号与全角圆括号：(C107) / （上） */
  paren: boolean
  /** 方头括号：【出版】/【完】 */
  lenticular: boolean
}

export const DEFAULT_TITLE_FILTER: TitleFilterRules = {
  square: true,
  paren: true,
  lenticular: true,
}

/** 逐字段归一化：旧库里可能没有这条、或被改成残缺对象 */
export function normalizeTitleFilter(raw: unknown): TitleFilterRules {
  const src = (raw ?? {}) as Partial<Record<keyof TitleFilterRules, unknown>>
  const pick = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  return {
    square: pick(src.square, DEFAULT_TITLE_FILTER.square),
    paren: pick(src.paren, DEFAULT_TITLE_FILTER.paren),
    lenticular: pick(src.lenticular, DEFAULT_TITLE_FILTER.lenticular),
  }
}

export interface Settings {
  defaultMode: ReadingMode
  /**
   * 默认横向方向。智能模式下它仍然有用：长图段走纵向，普通页段按这个方向翻。
   * 因此「设置里的默认方向选智能」不改本字段，只改 defaultLayoutPolicy。
   */
  defaultDirection: Direction
  /** 新书的默认方向策略：auto = 智能切换（按内容自动换轴），manual = 用 defaultDirection */
  defaultLayoutPolicy: LayoutPolicy
  /** 未单独设置过缩放的书的默认缩放档（见 normalizeZoomMode，custom 不作为默认值） */
  defaultZoomMode: ZoomMode
  theme: 'light' | 'dark' | 'system'
  preloadSpreads: number // 0-4
  coverSinglePage: boolean
  /** EPUB 字号百分比（100 = 默认） */
  epubFontSize: number
  /**
   * 自定义整窗背景图文件名（userData/backgrounds 下，经 ireader://background/{name} 取图）；
   * null = 使用内置 bg001.jpg
   */
  background: string | null
  /** 界面语言偏好 */
  locale: LocalePreference
  /** AI 框选翻译设置 */
  ai: AiSettings
  /** 作品名通用过滤（只影响显示层） */
  titleFilter: TitleFilterRules
  /**
   * 看完自动隐藏：读到最后一页的书从文库首页收起。
   * 只影响渲染层过滤，不动数据库；关掉立即全部回来。
   * 搜索时不过滤（否则搜已看完的书像丢了），合集内视图也不过滤。
   */
  hideFinished: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  defaultMode: 'single',
  defaultDirection: 'rtl',
  // 新书默认智能：绝大多数漫画书长图短图分明，用户不该为这个先做一次设置
  defaultLayoutPolicy: 'auto',
  defaultZoomMode: 'smart',
  theme: 'system',
  preloadSpreads: 2,
  coverSinglePage: true,
  epubFontSize: 100,
  background: null,
  locale: 'system',
  ai: {
    enabled: false,
    targetLang: 'zh-CN',
    activeProviderId: null,
    providers: [],
    prompts: { translate: null, page: null },
  },
  titleFilter: DEFAULT_TITLE_FILTER,
  // 默认关闭：新功能不改变既有行为，用户自己去设置里开
  hideFinished: false,
}

/** 设置页可选的默认缩放档：只接受四档之一（custom 是「按书记忆」的历史值，不作为默认值） */
export const DEFAULT_ZOOM_MODES = ['smart', 'fitWidth', 'fitHeight', 'original'] as const

/**
 * 缩放档脏值兜底（双进程共用）：持久化数据被手改成非法值（如 "fit"）时回退 fallback。
 * 只接受四档之一，`custom` 不被接受——默认缩放不允许是「某个具体百分比」。
 */
export function normalizeZoomMode(raw: unknown, fallback: ZoomMode = 'smart'): ZoomMode {
  return (DEFAULT_ZOOM_MODES as readonly string[]).includes(raw as string)
    ? (raw as ZoomMode)
    : fallback
}

export type ErrorCode =
  | 'FILE_NOT_FOUND'
  | 'PDF_INVALID'
  | 'PDF_ENCRYPTED'
  | 'PATH_EXISTS'
  | 'INVALID_PARAMS'
  | 'DB_ERROR'
  | 'UPDATER_UNAVAILABLE'
  | 'UPDATER_FAILED'
  | 'AI_NOT_CONFIGURED'
  | 'AI_AUTH_FAILED'
  | 'AI_REQUEST_FAILED'
  | 'UNKNOWN'

export interface AppError {
  code: ErrorCode
  message: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function fail<T = never>(code: ErrorCode, message: string): Result<T> {
  return { ok: false, error: { code, message } }
}

export interface LibraryImportResult {
  added: Book[]
  skipped: number
  /** 导入途中目标空间/合集被删除：已成功入库的部分保留，其余停止写入 */
  targetUnavailable?: true
}

/** 批量移除结果（library:removeMany 返回） */
export interface LibraryRemoveResult {
  /** 实际被移除的书 id；库中不存在的 id 被忽略，供渲染层精确同步本地列表与计数 */
  removed: number[]
}

/** 静默监视目录（设置 → 更多 → 静默） */
export interface SilentFolder {
  id: number
  /** 规范化后的真实目录路径 */
  path: string
  /** 归入的合集 / 空间（导入时带入，新建书自动归属） */
  collectionId: number | null
  spaceId: number | null
  createdAt: number
  lastScanAt: number | null
  lastError: string | null
  /** 当前由该目录管理的书籍数量 */
  bookCount: number
  /** 目录当前是否可访问 */
  available: boolean
  /** 是否正在扫描 */
  scanning: boolean
}

/** 静默目录一次扫描的结果摘要 */
export interface SilentSyncSummary {
  added: number
  moved: number
  updated: number
  removed: number
  skipped: number
}

/**
 * `reader:epubInfo` 返回：主进程对 EPUB 内部结构的判定结果。
 * paged=true 表示「图片逐页书」，渲染层据此走 canvas 逐页管线（与 CBZ 同构）；
 * paged=false 表示文字型 EPUB，仍由 epub.js 渲染。
 */
export interface EpubPageMapInfo {
  /** true = 图片逐页书（走虚拟页表 + canvas 逐页管线） */
  paged: boolean
  /** 虚拟页数（paged=false 时为 0） */
  pageCount: number
  /** spine 文档数（诊断用） */
  docCount: number
}

export interface ReaderOpenResult {
  format: BookFormat
  /**
   * ireader://pdf/{id}、ireader://epub/{id}（直出原文件），
   * 或 ireader://cbz|mobi|dir/{id}（逐页图片地址前缀）
   */
  fileUrl: string
  numPages: number
  progress: ReadingProgress | null
  /** EPUB 且为图片逐页书：true（渲染层据此不解 pdf.js、直接走逐页管线） */
  paged?: boolean
}

/** 窗口内容区截图矩形（CSS/DIP 像素，相对页面内容区左上角；EPUB 翻页冻结帧用） */
export interface CaptureRegionRect {
  x: number
  y: number
  width: number
  height: number
}

/** 窗口全屏状态（window:fullscreenChanged 事件载荷） */
export interface WindowFullscreenState {
  /** 窗口当前是否处于全屏（Electron 原生窗口全屏，非 HTML Fullscreen） */
  fullscreen: boolean
}

export type LibraryChangedPayload =
  | { type: 'added'; bookIds: number[] }
  | { type: 'updated'; bookIds: number[] }
  | {
      type: 'coverReady'
      bookIds: number[]
      /** 就绪封面的直补数据：渲染层据此立刻把对应书卡的封面换上，不必等全量刷新 */
      covers?: { id: number; coverUrl: string; totalPages: number }[]
    }
  | { type: 'removed'; bookIds: number[] }
  | { type: 'missing'; bookIds: number[] }
  | { type: 'spaceChanged' }

/** 阅读统计：单日合计 */
export interface DailyReadingStat {
  /** 本地日期 'YYYY-MM-DD' */
  day: string
  durationMs: number
}

/** 阅读统计：单书累计 */
export interface BookReadingStat {
  bookId: number
  title: string
  /** ireader://cover/{id}；封面缺失时前端 onerror 落占位 */
  coverUrl: string
  /** 全部历史累计时长（ms） */
  durationMs: number
  /** 今日已读时长（ms）；今日未读为 0。排行「今日」视图按此过滤与排序 */
  todayMs: number
  /** 最近一次阅读时间戳（ms） */
  lastReadAt: number
}

/** 阅读统计汇总（stats:summary 返回） */
export interface ReadingStatsSummary {
  /** 全部书籍累计（ms） */
  totalMs: number
  /** 今日累计（ms） */
  todayMs: number
  /** 最近 days 天逐日序列（升序、已补齐零值日、含今天） */
  days: DailyReadingStat[]
  /** 每本书累计（durationMs 降序） */
  books: BookReadingStat[]
}

/** 归一化矩形：相对单页显示盒的 0~1 比例 */
export interface AiRect {
  x: number
  y: number
  w: number
  h: number
}

/** 一条译文记录（DB 行映射） */
export interface AiTranslationRecord {
  id: number
  bookId: number
  /** 真实页码（1 基，与 reader.spreads 口径一致） */
  page: number
  rect: AiRect
  text: string
  /** 文字行高 / 页高，渲染字号 = 页显示高度 × 该值 */
  fontRatio: number
  collapsed: boolean
  createdAt: number
}

/** 译文写入载荷：id 为空 = 新增，有值 = 更新该条 */
export interface AiTranslationInput {
  id?: number | null
  bookId: number
  page: number
  rect: AiRect
  text: string
  fontRatio: number
  collapsed: boolean
}

/** 翻译请求（渲染层已裁切好图片） */
export interface AiTranslatePayload {
  bookId: number
  page: number
  /** 书名：提示词用于专名译法一致 */
  bookTitle: string
  /** 框选区域的 JPEG，base64（不含 data: 前缀） */
  imageBase64: string
}

/** 翻译结果 */
/** 整页批量翻译的单个文字块：包围盒为相对整页的 0~1 比例 */
export interface AiPageBlock {
  x: number
  y: number
  w: number
  h: number
  text: string
  fontRatio: number
}

/** 整页批量翻译入参：图片是整页 JPEG（base64，不含 data: 前缀） */
export interface AiPageTranslatePayload {
  bookId: number
  page: number
  bookTitle: string
  imageBase64: string
}

export interface AiPageTranslateResult {
  /** 按「从右到左、从上到下」排好序的文字块；空数组表示整页无可译文字 */
  blocks: AiPageBlock[]
}

export interface AiTranslateResult {
  /** 译文；空串表示图内未识别到文字 */
  text: string
  /** 建议字号比例（已钳制到 0.02~0.15） */
  fontRatio: number
}

/** 连接测试结果 */
export interface AiTestResult {
  model: string
  /** 往返耗时（ms） */
  latencyMs: number
}

/** 更新检查结果（updater:check 返回） */
export interface UpdateCheckResult {
  /** 当前安装版本（app.getVersion()） */
  currentVersion: string
  /** 是否发现新版本 */
  isUpdateAvailable: boolean
  /** 新版本号（isUpdateAvailable 为 true 时有效，否则 null） */
  newVersion: string | null
  /** 更新说明（GitHub Release body 原文；渲染层经 cleanReleaseNotes 清洗后展示） */
  releaseNotes: string | null
  /** 新版本 Release 页地址（macOS 跳转下载 / 手动查看用；无更新时为 latest 页） */
  releaseUrl: string | null
  /** 当前平台是否支持自动下载安装（Windows=true，macOS 未签名=false） */
  autoUpdateSupported: boolean
}

/** 更新器状态（updater:status 返回；设置页进入时恢复 UI 用，纯本地无网络） */
export interface UpdateStatus {
  currentVersion: string
  autoUpdateSupported: boolean
  /** idle=未检查；checking=检查中；available=有新版本；notAvailable=已最新；downloading=下载中；ready=下载完成待安装 */
  state: 'idle' | 'checking' | 'available' | 'notAvailable' | 'downloading' | 'ready'
  /** 新版本号（state 为 available / downloading / ready 时有效） */
  newVersion: string | null
  /** 最近一次下载进度（state 为 downloading 时非空） */
  progress: UpdateProgress | null
}

/** 更新下载进度（updater:progress 事件载荷） */
export interface UpdateProgress {
  /** 0-100 */
  percent: number
  /** 已传输字节 */
  transferred: number
  /** 总字节 */
  total: number
  /** 字节/秒 */
  bytesPerSecond: number
}

/**
 * 解析生效语言：用户显式偏好优先；system 按系统语言前缀匹配，中文/日文以外回退英文。
 * 双进程共用（主进程 app.getLocale() / 渲染层 navigator.language）。
 */
export function resolveLocale(preference: LocalePreference, systemLocale: string): AppLocale {
  if (preference === 'zh-CN' || preference === 'en' || preference === 'ja') return preference
  // 运行期脏数据（持久化的非法值）一律回退英文，避免被误判为「跟随系统」
  if ((preference as string) !== 'system') return 'en'
  const tag = systemLocale.toLowerCase()
  if (tag.startsWith('zh')) return 'zh-CN'
  if (tag.startsWith('ja')) return 'ja'
  return 'en'
}

/**
 * 本地日期键 'YYYY-MM-DD'（双进程共用）。
 * 必须用本地时区字段拼接：toISOString 是 UTC 日期，跨时区会错位。
 */
export function formatDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 是否为零进度（默认阅读方向同步口径，双进程共用）。
 * 口径按「当前位置」而非「是否读过」：停在第一页且无百分比即视为零进度，
 * 因此翻回首页的已读书也会被判为零进度，后续修改默认方向会被覆盖
 * （详见 specs/默认阅读方向同步零进度书设计方案-20261025.md §十三）。
 */
export function isUnstartedProgress(page: number, percentage?: number | null): boolean {
  if (page > 1) return false
  return percentage == null || percentage <= 0
}

/**
 * 归一化 AI 设置（双进程共用：主进程落盘前、渲染层读回后都过一遍）。
 * 旧库没有 settings.ai 字段，或持久化了非法/手改脏数据时，逐字段回退默认值，避免渲染层崩溃。
 */
export function normalizeAiSettings(raw: unknown): AiSettings {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<AiSettings>
  const seen = new Set<number>()
  const providers: AiProviderConfig[] = []
  for (const item of Array.isArray(source.providers) ? source.providers : []) {
    const p = (item && typeof item === 'object' ? item : {}) as Partial<AiProviderConfig>
    const id = Number(p.id)
    if (!Number.isFinite(id) || seen.has(id)) continue // 丢弃无 id / 重复 id，否则列表选中态会串行
    seen.add(id)
    providers.push({
      id,
      name: typeof p.name === 'string' ? p.name : '',
      baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
      apiKey: typeof p.apiKey === 'string' ? p.apiKey : '',
      model: typeof p.model === 'string' ? p.model : '',
      // 旧配置 / 脏数据回退 openai：协议字段是后加的，历史记录里不存在
      protocol: (AI_PROTOCOLS as readonly string[]).includes(p.protocol as string)
        ? (p.protocol as AiProtocol)
        : 'openai',
    })
  }
  const targetLang = (AI_TARGET_LANGS as readonly string[]).includes(source.targetLang as string)
    ? (source.targetLang as AiTargetLang)
    : DEFAULT_SETTINGS.ai.targetLang
  const activeId = Number(source.activeProviderId)
  const promptSource = (source.prompts && typeof source.prompts === 'object'
    ? source.prompts
    : {}) as Partial<AiPromptOverrides>
  // 提示词归一：非字符串 / 纯空白 → null（使用默认）；超长截断，防止脏数据撑大设置
  const normalizePrompt = (value: unknown): string | null => {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed ? trimmed.slice(0, AI_PROMPT_MAX_LEN) : null
  }
  return {
    enabled: source.enabled === true,
    targetLang,
    // 选中项已随配置删除时回退为未选择，避免请求阶段才发现配置悬空
    activeProviderId: providers.some((p) => p.id === activeId) ? activeId : null,
    providers,
    prompts: {
      translate: normalizePrompt(promptSource.translate),
      page: normalizePrompt(promptSource.page),
    },
  }
}
