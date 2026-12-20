import { contextBridge, ipcRenderer } from 'electron'
import type {
  AiProviderConfig,
  AiTestResult,
  AiPageTranslatePayload,
  AiPageTranslateResult,
  AiTranslatePayload,
  AiTranslateResult,
  AiTranslationInput,
  AiTranslationRecord,
  Book,
  CaptureRegionRect,
  Collection,
  EpubPageMapInfo,
  LibraryChangedPayload,
  LibraryImportResult,
  LibraryRemoveResult,
  ReaderOpenResult,
  ReadingProgress,
  ReadingStatsSummary,
  Result,
  Settings,
  SilentFolder,
  SilentSyncSummary,
  Space,
  SpaceAssignment,
  SpaceBatchAssignment,
  UpdateCheckResult,
  UpdateProgress,
  UpdateStatus,
  WindowFullscreenState,
} from '../shared/types'

/** 渲染进程通过 window.ireader 访问的类型安全 API，对应设计文档 §6.2/§6.3 */
const ireaderApi = {
  /** 宿主平台（darwin/win32…）：渲染层据此为无标题栏窗口做红绿灯避让 */
  platform: process.platform,
  dialog: {
    pickBookFiles: (): Promise<Result<string[] | null>> =>
      ipcRenderer.invoke('dialog:pickBookFiles'),
    /** 选择漫画文件夹（可多选）：选中的文件夹按「一个文件夹 = 一本漫画」展开 */
    pickFolder: (): Promise<Result<string[] | null>> => ipcRenderer.invoke('dialog:pickFolder'),
  },
  library: {
    import: (
      paths: string[],
      collectionId?: number | null,
      spaceId?: number | null
    ): Promise<Result<LibraryImportResult>> =>
      ipcRenderer.invoke('library:import', { paths, collectionId, spaceId }),
    list: (): Promise<Result<Book[]>> => ipcRenderer.invoke('library:list'),
    remove: (bookId: number, deleteFile?: boolean): Promise<Result<void>> =>
      ipcRenderer.invoke('library:remove', { bookId, deleteFile }),
    removeMany: (bookIds: number[], deleteFile?: boolean): Promise<Result<LibraryRemoveResult>> =>
      ipcRenderer.invoke('library:removeMany', { bookIds, deleteFile }),
    relink: (bookId: number, newPath: string): Promise<Result<Book>> =>
      ipcRenderer.invoke('library:relink', { bookId, newPath }),
    rename: (bookId: number, title: string): Promise<Result<Book>> =>
      ipcRenderer.invoke('library:rename', { bookId, title }),
    moveToCollection: (
      bookIds: number[],
      collectionId: number | null
    ): Promise<Result<void>> =>
      ipcRenderer.invoke('library:moveToCollection', { bookIds, collectionId }),
    onChanged: (listener: (payload: LibraryChangedPayload) => void) => {
      const handler = (_event: unknown, payload: LibraryChangedPayload) => listener(payload)
      ipcRenderer.on('library:changed', handler)
      return () => ipcRenderer.off('library:changed', handler)
    },
  },
  /** 静默监视目录（设置 → 更多 → 静默） */
  watch: {
    list: (): Promise<Result<SilentFolder[]>> => ipcRenderer.invoke('watch:list'),
    add: (inputPath: string): Promise<Result<SilentFolder>> =>
      ipcRenderer.invoke('watch:add', { path: inputPath }),
    remove: (id: number): Promise<Result<void>> => ipcRenderer.invoke('watch:remove', { id }),
    rescan: (id?: number): Promise<Result<SilentSyncSummary>> =>
      ipcRenderer.invoke('watch:rescan', { id }),
    /** 静默目录列表变化（添加/取消/扫描状态）广播 */
    onChanged: (listener: () => void) => {
      const handler = () => listener()
      ipcRenderer.on('watch:changed', handler)
      return () => ipcRenderer.off('watch:changed', handler)
    },
  },
  reader: {
    open: (bookId: number): Promise<Result<ReaderOpenResult>> =>
      ipcRenderer.invoke('reader:open', { bookId }),
    saveProgress: (bookId: number, progress: ReadingProgress): Promise<Result<void>> =>
      ipcRenderer.invoke('reader:saveProgress', { bookId, progress }),
    /** EPUB 形态判定（图片逐页书 / 文字型）：渲染层分流用，页表缓存命中时 ≈ 一次 stat */
    epubInfo: (bookId: number): Promise<Result<EpubPageMapInfo>> =>
      ipcRenderer.invoke('reader:epubInfo', { bookId }),
    /** 页型地图：每页高宽比（0 = 未知），供智能方向切换判定长图段 */
    aspectMap: (bookId: number): Promise<Result<{ ratios: number[]; cached: boolean }>> =>
      ipcRenderer.invoke('reader:aspectMap', { bookId }),
    /** 渲染层量完 PDF 页型后回传保存（主进程负责算版本键） */
    saveAspectMap: (bookId: number, ratios: number[]): Promise<Result<void>> =>
      ipcRenderer.invoke('reader:saveAspectMap', { bookId, ratios }),
  },
  space: {
    list: (): Promise<Result<Space[]>> => ipcRenderer.invoke('space:list'),
    create: (title: string): Promise<Result<Space>> =>
      ipcRenderer.invoke('space:create', { title }),
    rename: (id: number, title: string): Promise<Result<Space>> =>
      ipcRenderer.invoke('space:rename', { id, title }),
    remove: (id: number): Promise<Result<void>> => ipcRenderer.invoke('space:remove', { id }),
    assign: (assignment: SpaceAssignment): Promise<Result<void>> =>
      ipcRenderer.invoke('space:assign', assignment),
    assignMany: (assignment: SpaceBatchAssignment): Promise<Result<void>> =>
      ipcRenderer.invoke('space:assignMany', assignment),
  },
  collection: {
    create: (title: string, spaceId: number | null = null): Promise<Result<Collection>> =>
      ipcRenderer.invoke('collection:create', title, spaceId),
    list: (): Promise<Result<Collection[]>> => ipcRenderer.invoke('collection:list'),
    remove: (id: number): Promise<Result<void>> => ipcRenderer.invoke('collection:remove', { id }),
    rename: (id: number, title: string): Promise<Result<Collection>> =>
      ipcRenderer.invoke('collection:rename', { id, title }),
  },
  cover: {
    submit: (bookId: number, image: ArrayBuffer, numPages: number): Promise<Result<void>> =>
      ipcRenderer.invoke('cover:submit', { bookId, image, numPages }),
  },
  background: {
    /** 选择并保存自定义背景图；返回文件名，用户取消时为 null */
    choose: (): Promise<Result<string | null>> => ipcRenderer.invoke('background:choose'),
    /** 删除已保存的自定义背景图 */
    reset: (): Promise<Result<void>> => ipcRenderer.invoke('background:reset'),
  },
  settings: {
    all: (): Promise<Result<Settings>> => ipcRenderer.invoke('settings:all'),
    patch: (partial: Partial<Settings>): Promise<Result<Settings>> =>
      ipcRenderer.invoke('settings:patch', partial),
  },
  stats: {
    /** 阅读时长心跳累加（fire-and-forget 场景由调用方静默失败） */
    addTime: (bookId: number, day: string, deltaMs: number): Promise<Result<void>> =>
      ipcRenderer.invoke('stats:addTime', { bookId, day, deltaMs }),
    summary: (days: number): Promise<Result<ReadingStatsSummary>> =>
      ipcRenderer.invoke('stats:summary', { days }),
  },
  ai: {
    /** 框选翻译（唯一外发图片的入口，由用户拖框触发） */
    translate: (payload: AiTranslatePayload): Promise<Result<AiTranslateResult>> =>
      ipcRenderer.invoke('ai:translate', payload),
    translatePage: (payload: AiPageTranslatePayload): Promise<Result<AiPageTranslateResult>> =>
      ipcRenderer.invoke('ai:translatePage', payload),
    /** 配置页测试连接：用尚未保存的草稿配置发一条最小请求 */
    test: (provider: AiProviderConfig): Promise<Result<AiTestResult>> =>
      ipcRenderer.invoke('ai:test', { provider }),
    list: (bookId: number): Promise<Result<AiTranslationRecord[]>> =>
      ipcRenderer.invoke('ai:list', { bookId }),
    save: (input: AiTranslationInput): Promise<Result<AiTranslationRecord>> =>
      ipcRenderer.invoke('ai:save', input),
    remove: (id: number): Promise<Result<void>> => ipcRenderer.invoke('ai:remove', { id }),
  },
  updater: {
    /** 更新器状态（纯本地，设置页进入时恢复 UI 用） */
    status: (): Promise<Result<UpdateStatus>> => ipcRenderer.invoke('updater:status'),
    /** 手动检查更新（用户点击触发，唯一网络入口之一） */
    check: (): Promise<Result<UpdateCheckResult>> => ipcRenderer.invoke('updater:check'),
    /** 触发下载；resolve 即下载完成（进度经 onProgress 事件推送） */
    download: (): Promise<Result<void>> => ipcRenderer.invoke('updater:download'),
    /** 退出并静默安装重启；调用后应用随即退出，返回值无消费方 */
    install: (): Promise<Result<void>> => ipcRenderer.invoke('updater:install'),
    /** 订阅下载进度广播（返回取消函数，仿 library.onChanged） */
    onProgress: (listener: (payload: UpdateProgress) => void) => {
      const handler = (_event: unknown, payload: UpdateProgress) => listener(payload)
      ipcRenderer.on('updater:progress', handler)
      return () => ipcRenderer.off('updater:progress', handler)
    },
  },
  log: {
    write: (level: 'info' | 'warn' | 'error', message: string): Promise<Result<void>> =>
      ipcRenderer.invoke('log:write', { level, message }),
  },
  window: {
    setFullscreen: (fullscreen: boolean): Promise<Result<void>> =>
      ipcRenderer.invoke('window:setFullscreen', { fullscreen }),
    /** 读取窗口当前全屏态（渲染层启动时同步一次） */
    getFullscreen: (): Promise<Result<boolean>> => ipcRenderer.invoke('window:getFullscreen'),
    /** 同步原生窗口外观（标题栏/系统菜单/滚动条）到当前主题 */
    setTheme: (theme: 'light' | 'dark'): Promise<Result<void>> =>
      ipcRenderer.invoke('window:setTheme', { theme }),
    /** 全屏切换后复位页面缩放（清整层视觉缩放 + 请求整幅重绘） */
    resetPageScale: (): Promise<Result<void>> => ipcRenderer.invoke('window:resetPageScale'),
    /** 订阅窗口全屏变化（返回取消函数，仿 library.onChanged） */
    onFullscreenChanged: (listener: (payload: WindowFullscreenState) => void) => {
      const handler = (_event: unknown, payload: WindowFullscreenState) => listener(payload)
      ipcRenderer.on('window:fullscreenChanged', handler)
      return () => ipcRenderer.off('window:fullscreenChanged', handler)
    },
    /** 截取窗口内容区指定矩形（含 iframe 合成输出）；EPUB 翻页冻结帧用，纯本地能力 */
    captureRegion: (rect: CaptureRegionRect): Promise<Result<Uint8Array>> =>
      ipcRenderer.invoke('window:captureRegion', rect),
  },
  shell: {
    showInFolder: (path: string): Promise<Result<void>> =>
      ipcRenderer.invoke('shell:showInFolder', { path }),
    /** 在系统浏览器打开链接（主进程仅放行本项目 GitHub Releases 页白名单） */
    openExternal: (url: string): Promise<Result<void>> =>
      ipcRenderer.invoke('shell:openExternal', { url }),
  },
}

contextBridge.exposeInMainWorld('ireader', ireaderApi)

export type IreaderApi = typeof ireaderApi
