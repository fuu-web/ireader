// IPC 通道集中注册
// 对应设计文档 §6.2 / §6.3

import { BrowserWindow, dialog, ipcMain, nativeTheme, screen, shell, type IpcMainInvokeEvent } from 'electron'
import { libraryService, startMissingScan } from '../services/libraryService'
import {
  addFolder as addWatchFolder,
  adoptImportedBooks,
  listFolders as listWatchFolders,
  registerImportedDirs,
  removeFolder as removeWatchFolder,
  rescanFolders as rescanWatchFolders,
} from '../services/watchService'
import { collectionsRepo, toCollection } from '../db/repos/collectionsRepo'
import { spaceService } from '../services/spaceService'
import { AI_PROMPT_MAX_LEN } from '../../shared/aiPrompts'
import { getCoverUrl, saveCover, removeCover } from '../services/coverService'
import { saveBackground, clearBackgrounds } from '../services/backgroundService'
import { computeShotSize } from '../services/captureShot'
import * as logger from '../services/logger'
import { booksRepo } from '../db/repos/booksRepo'
import { progressRepo } from '../db/repos/progressRepo'
import { settingsRepo } from '../db/repos/settingsRepo'
import { settingsService } from '../services/settingsService'
import { statsService } from '../services/statsService'
import { aiService } from '../services/aiService'
import { updaterService } from '../services/updaterService'
import { getBookFilesFilterName, getImagesFilterName } from '../services/appLocale'
import { epubPageMapInfoOf } from '../services/epubPageMap'
import { aspectMapOf, saveRendererAspectMap } from '../services/pageAspect'
import fs from 'node:fs'
import {
  fail,
  ok,
  AI_PROTOCOLS,
  AI_TARGET_LANGS,
  LOCALE_PREFERENCES,
  type AiProviderConfig,
  type AiSettings,
  type AiTargetLang,
  type AiPageTranslatePayload,
  type AiTranslatePayload,
  type AiTranslationInput,
  type AppError,
  type CaptureRegionRect,
  type Direction,
  type EpubPageMapInfo,
  type LibraryChangedPayload,
  type LibraryRemoveResult,
  type ReaderOpenResult,
  type ReadingProgress,
  type Result,
  type Settings,
  type SpaceAssignment,
  type SpaceBatchAssignment,
} from '../../shared/types'

/** 统一包裹 handler：抹掉 IpcMainInvokeEvent 首参，捕获异常并转换为 Result<T> */
function wrap<Args extends unknown[], T>(
  fn: (...args: Args) => T
): (event: IpcMainInvokeEvent, ...args: Args) => Result<T> {
  return (_event: IpcMainInvokeEvent, ...args: Args) => {
    try {
      return ok(fn(...args))
    } catch (e) {
      const err = e as AppError & Error
      if (err && typeof (err as AppError).code === 'string') {
        return fail((err as AppError).code, err.message)
      }
      return fail('UNKNOWN', err?.message ?? String(e))
    }
  }
}

/** 同 wrap，但业务函数为异步（updater 等网络业务）；错误转换逻辑与 wrap 保持一致 */
function wrapAsync<Args extends unknown[], T>(
  fn: (...args: Args) => Promise<T>
): (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result<T>> {
  return async (_event: IpcMainInvokeEvent, ...args: Args) => {
    try {
      return ok(await fn(...args))
    } catch (e) {
      const err = e as AppError & Error
      if (err && typeof (err as AppError).code === 'string') {
        return fail((err as AppError).code, err.message)
      }
      return fail('UNKNOWN', err?.message ?? String(e))
    }
  }
}

function notifyLibraryChanged(win: BrowserWindow | null, payload: LibraryChangedPayload) {
  win?.webContents.send('library:changed', payload)
}

/** 阅读方向白名单：Direction 是字面量联合无运行期值，校验需本地数组 */
const VALID_DIRECTIONS: Direction[] = ['ltr', 'rtl', 'ttb']

/**
 * settings.ai 结构校验：先挡形状错误，再交给 settingsService 内的 normalizeAiSettings 归一。
 * 只校验形状与协议前缀，不做可达性探测（可达性由配置页「测试连接」负责）。
 */
function assertAiPartial(raw: unknown): void {
  const ai = (raw && typeof raw === 'object' ? raw : {}) as Partial<AiSettings>
  if (typeof ai.enabled !== 'boolean') {
    throw { code: 'INVALID_PARAMS', message: 'ai.enabled 取值无效' } as AppError
  }
  if (!AI_TARGET_LANGS.includes(ai.targetLang as AiTargetLang)) {
    throw { code: 'INVALID_PARAMS', message: 'ai.targetLang 取值无效' } as AppError
  }
  if (!Array.isArray(ai.providers)) {
    throw { code: 'INVALID_PARAMS', message: 'ai.providers 取值无效' } as AppError
  }
  // 提示词覆盖项：可缺省（旧客户端 / 未传视为默认），传了必须是 null 或字符串且不超上限
  if (ai.prompts !== undefined) {
    if (!ai.prompts || typeof ai.prompts !== 'object') {
      throw { code: 'INVALID_PARAMS', message: 'ai.prompts 取值无效' } as AppError
    }
    for (const key of ['translate', 'page'] as const) {
      const value = (ai.prompts as Partial<Record<'translate' | 'page', unknown>>)[key]
      if (value === undefined || value === null) continue
      if (typeof value !== 'string') {
        throw { code: 'INVALID_PARAMS', message: `ai.prompts.${key} 取值无效` } as AppError
      }
      if (value.length > AI_PROMPT_MAX_LEN) {
        throw { code: 'INVALID_PARAMS', message: `ai.prompts.${key} 超出长度上限` } as AppError
      }
    }
  }
  for (const item of ai.providers) {
    const p = (item && typeof item === 'object' ? item : {}) as Partial<AiProviderConfig>
    if (typeof p.baseUrl !== 'string' || !/^https?:\/\//.test(p.baseUrl)) {
      throw { code: 'INVALID_PARAMS', message: '配置地址必须以 http:// 或 https:// 开头' } as AppError
    }
    // 协议白名单：写入口严格拦截，读路径由 normalizeAiSettings 回退 openai
    if (!(AI_PROTOCOLS as readonly string[]).includes(p.protocol as string)) {
      throw { code: 'INVALID_PARAMS', message: '配置接口协议取值无效' } as AppError
    }
    if (typeof p.apiKey !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置 API Key 必须是字符串' } as AppError
    }
    if (typeof p.model !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置模型名必须是字符串' } as AppError
    }
    if (typeof p.name !== 'string') {
      throw { code: 'INVALID_PARAMS', message: '配置名称必须是字符串' } as AppError
    }
  }
}

export function registerIpcHandlers(getWin: () => BrowserWindow | null): void {
  // 缺书后台校验：启动后分批跑（不阻塞 IPC），发现缺失才发事件；渲染层合并刷新缺失徽章
  startMissingScan((missingIds) => {
    notifyLibraryChanged(getWin(), { type: 'missing', bookIds: missingIds })
  })

  ipcMain.handle('dialog:pickBookFiles', async () => {
    const win = getWin()
    if (!win) return ok(null)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: getBookFilesFilterName(), extensions: ['pdf', 'epub', 'zip', 'cbz', 'mobi'] }],
    })
    return ok(canceled ? null : filePaths)
  })

  ipcMain.handle('dialog:pickFolder', async () => {
    const win = getWin()
    if (!win) return ok(null)
    // 多选文件夹：一个文件夹 = 一本漫画，选择下载总目录即可一次导入其下每本
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'multiSelections'],
    })
    return ok(canceled || !filePaths.length ? null : filePaths)
  })

  // —— 空间：名称/归属校验在 spaceService，成功后广播 spaceChanged 让渲染层刷新快照 ——
  const notifySpaceChanged = () => notifyLibraryChanged(getWin(), { type: 'spaceChanged' })

  ipcMain.handle('space:list', wrap(() => spaceService.list()))

  ipcMain.handle(
    'space:create',
    wrap(({ title }: { title: string }) => {
      const space = spaceService.create(title)
      notifySpaceChanged()
      return space
    })
  )

  ipcMain.handle(
    'space:rename',
    wrap(({ id, title }: { id: number; title: string }) => {
      const space = spaceService.rename(id, title)
      notifySpaceChanged()
      return space
    })
  )

  ipcMain.handle(
    'space:remove',
    wrap(({ id }: { id: number }) => {
      spaceService.remove(id)
      notifySpaceChanged()
    })
  )

  ipcMain.handle(
    'space:assign',
    wrap((assignment: SpaceAssignment) => {
      spaceService.assign(assignment)
      notifySpaceChanged()
    })
  )

  ipcMain.handle(
    'space:assignMany',
    wrap((assignment: SpaceBatchAssignment) => {
      spaceService.assignMany(assignment)
      notifySpaceChanged()
    })
  )

  ipcMain.handle(
    'library:import',
    wrapAsync(
      async (payload: { paths: string[]; collectionId?: number | null; spaceId?: number | null }) => {
        const result = await libraryService.importPaths(
          payload.paths,
          payload.collectionId ?? null,
          payload.spaceId ?? null
        )
        if (result.added.length) {
          notifyLibraryChanged(
            getWin(),
            { type: 'added', bookIds: result.added.map((b) => b.id) }
          )
        }
        // 选中的是「书库总文件夹」（里面是很多小文件夹/书文件）时自动登记静默；
        // 直接装图片的单本文件夹不登记（watchService 内部判定）
        registerImportedDirs(
          payload.paths,
          payload.collectionId ?? null,
          payload.spaceId ?? null
        )
        adoptImportedBooks(result.added)
        return result
      }
    )
  )

  // —— 静默监视目录（设置 → 更多 → 静默） ——
  ipcMain.handle('watch:list', wrap(() => listWatchFolders()))

  ipcMain.handle(
    'watch:add',
    wrapAsync(async ({ path: inputPath }: { path: string }) => addWatchFolder(inputPath))
  )

  ipcMain.handle(
    'watch:remove',
    wrapAsync(async ({ id }: { id: number }) => {
      await removeWatchFolder(id)
    })
  )

  ipcMain.handle(
    'watch:rescan',
    wrapAsync(async (payload: { id?: number } = {}) => rescanWatchFolders(payload?.id))
  )

  ipcMain.handle('library:list', wrap(() => libraryService.list()))

  ipcMain.handle('collection:create', wrap((title: string, spaceId: number | null = null) => {
    const trimmed = title.trim()
    if (!trimmed) throw { code: 'INVALID_PARAMS', message: '合集名不能为空' }
    spaceService.validateSelection(spaceId)
    const collection = toCollection(collectionsRepo.create(trimmed, Date.now(), null, spaceId))
    if (spaceId !== null) notifySpaceChanged()
    return collection
  }))

  ipcMain.handle('collection:list', wrap(() => collectionsRepo.list().map(toCollection)))

  ipcMain.handle(
    'collection:remove',
    wrap(({ id }: { id: number }) => {
      collectionsRepo.remove(id) // 成员书事务内继承合集空间并移回未分组
      notifySpaceChanged()
    })
  )

  ipcMain.handle(
    'collection:rename',
    wrap(({ id, title }: { id: number; title: string }) => {
      const trimmed = String(title ?? '').trim()
      if (!trimmed) throw { code: 'INVALID_PARAMS', message: '合集名不能为空' }
      const updated = collectionsRepo.rename(id, trimmed)
      // 合集可能已被别处解散：命中 0 行时明确报错，避免前端静默当成成功
      if (!updated) throw { code: 'INVALID_PARAMS', message: '合集不存在' }
      return toCollection(updated)
    })
  )

  ipcMain.handle(
    'library:moveToCollection',
    wrap(({ bookIds, collectionId }: { bookIds: number[]; collectionId: number | null }) => {
      if (libraryService.moveToCollection(bookIds, collectionId)) notifySpaceChanged()
    })
  )

  ipcMain.handle(
    'library:remove',
    wrap(({ bookId, deleteFile }: { bookId: number; deleteFile?: boolean }) => {
      libraryService.remove(bookId, Boolean(deleteFile))
      removeCover(bookId)
      notifyLibraryChanged(getWin(), { type: 'removed', bookIds: [bookId] })
    })
  )

  ipcMain.handle(
    'library:removeMany',
    wrap(({ bookIds, deleteFile }: { bookIds: number[]; deleteFile?: boolean }) => {
      // 校验与文件处置在 service，handler 只编排与广播；零变化不打扰其他视图 refresh
      const removed = libraryService.removeMany(Array.isArray(bookIds) ? bookIds : [], Boolean(deleteFile))
      if (removed.length) {
        for (const id of removed) removeCover(id)
        notifyLibraryChanged(getWin(), { type: 'removed', bookIds: removed })
      }
      return { removed } satisfies LibraryRemoveResult
    })
  )

  ipcMain.handle(
    'library:relink',
    wrap(({ bookId, newPath }: { bookId: number; newPath: string }) => {
      const book = libraryService.relink(bookId, newPath)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  ipcMain.handle(
    'library:rename',
    wrap(({ bookId, title }: { bookId: number; title: string }) => {
      const book = libraryService.rename(bookId, title)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return book
    })
  )

  // 打开书：EPUB 需先判定「图片逐页书 / 文字型」——paged 书回填虚拟页数，
  // 渲染层据此决定走 canvas 逐页管线（与 CBZ 同构）还是 epub.js
  ipcMain.handle(
    'reader:open',
    wrapAsync(async ({ bookId }: { bookId: number }): Promise<ReaderOpenResult> => {
      const book = libraryService.getById(bookId)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      if (!fs.existsSync(book.filePath)) {
        throw { code: 'FILE_NOT_FOUND', message: 'file missing on disk' } as AppError
      }
      libraryService.markOpened(bookId)
      const result: ReaderOpenResult = {
        format: book.format,
        fileUrl: `ireader://${book.format}/${bookId}`,
        numPages: book.totalPages,
        progress: book.progress,
      }
      if (book.format === 'epub') {
        // 页表缓存命中时这里只是一次 stat；未命中建表约 20–40ms（首开一次性成本）
        const info = await epubPageMapInfoOf(book.filePath)
        result.paged = info.paged
        if (info.paged) result.numPages = info.pageCount
      }
      return result
    })
  )

  // EPUB 形态判定（渲染层分流用）：paged=true ⇒ 图片逐页书
  ipcMain.handle(
    'reader:epubInfo',
    wrapAsync(async ({ bookId }: { bookId: number }): Promise<EpubPageMapInfo> => {
      const book = libraryService.getById(bookId)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      if (book.format !== 'epub') {
        // 非 EPUB 没有形态之分：按「非逐页书」返回，渲染层据此走原路径
        return { paged: false, pageCount: 0, docCount: 0 }
      }
      if (!fs.existsSync(book.filePath)) {
        throw { code: 'FILE_NOT_FOUND', message: 'file missing on disk' } as AppError
      }
      return await epubPageMapInfoOf(book.filePath)
    })
  )

  // 页型地图（量每页高宽比）：命中缓存时只是一次读库，未命中才读文件头
  ipcMain.handle(
    'reader:aspectMap',
    wrapAsync(async ({ bookId }: { bookId: number }) => {
      const book = libraryService.getById(bookId)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      return await aspectMapOf(book)
    })
  )

  // PDF 页型由渲染层量完后回传（主进程没有 pdf.js 运行时）
  ipcMain.handle(
    'reader:saveAspectMap',
    wrapAsync(async ({ bookId, ratios }: { bookId: number; ratios: number[] }) => {
      const book = libraryService.getById(bookId)
      if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
      if (!Array.isArray(ratios)) return
      await saveRendererAspectMap(book, ratios)
    })
  )

  ipcMain.handle(
    'reader:saveProgress',
    wrap(({ bookId, progress }: { bookId: number; progress: ReadingProgress }) => {
      // 单本封面为三态（true / false / null = 跟随全局），非布尔的脏值写库后无法还原语义
      const coverSinglePage = progress?.coverSinglePage
      if (
        coverSinglePage !== undefined &&
        coverSinglePage !== null &&
        typeof coverSinglePage !== 'boolean'
      ) {
        throw { code: 'INVALID_PARAMS', message: 'coverSinglePage 取值无效' } as AppError
      }
      progressRepo.upsert(bookId, progress)
    })
  )

  ipcMain.handle(
    'cover:submit',
    wrap(
      ({
        bookId,
        image,
        numPages,
      }: {
        bookId: number
        image: ArrayBuffer
        numPages: number
      }) => {
        const book = libraryService.getById(bookId)
        if (!book) throw { code: 'FILE_NOT_FOUND', message: 'book not found' } as AppError
        saveCover(bookId, Buffer.from(image))
        const coverUrl = getCoverUrl(bookId)
        booksRepo.updateCover(bookId, coverUrl, numPages)
        notifyLibraryChanged(getWin(), {
          type: 'coverReady',
          bookIds: [bookId],
          covers: [{ id: bookId, coverUrl, totalPages: numPages }],
        })
      }
    )
  )

  // 背景图：选图后复制进 userData/backgrounds 并返回文件名（设置落库由渲染层负责）
  ipcMain.handle(
    'background:choose',
    wrapAsync(async () => {
      const win = getWin()
      if (!win) return null
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: [
          { name: getImagesFilterName(), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] },
        ],
      })
      if (canceled || !filePaths.length) return null
      return saveBackground(filePaths[0])
    })
  )

  // 恢复默认背景：删掉自定义图（设置里的 background 由渲染层置 null）
  ipcMain.handle(
    'background:reset',
    wrap(() => {
      clearBackgrounds()
    })
  )

  ipcMain.handle('settings:all', wrap(() => settingsRepo.getAll()))
  ipcMain.handle(
    'settings:patch',
    wrap((partial: Partial<Settings>) => {
      // locale 白名单校验：阻止持久化脏值导致渲染层词典查找失败
      if (partial.locale !== undefined && !LOCALE_PREFERENCES.includes(partial.locale)) {
        throw { code: 'INVALID_PARAMS', message: 'locale 取值无效' } as AppError
      }
      // 方向白名单：EPUB 侧会把非法方向静默归一成 ltr，写库前拦掉更可控
      if (
        partial.defaultDirection !== undefined &&
        !VALID_DIRECTIONS.includes(partial.defaultDirection)
      ) {
        throw { code: 'INVALID_PARAMS', message: 'defaultDirection 取值无效' } as AppError
      }
      // 策略白名单：脏值会让新书落到「既非自动也非手动」的未定义状态
      if (
        partial.defaultLayoutPolicy !== undefined &&
        partial.defaultLayoutPolicy !== 'auto' &&
        partial.defaultLayoutPolicy !== 'manual'
      ) {
        throw { code: 'INVALID_PARAMS', message: 'defaultLayoutPolicy 取值无效' } as AppError
      }
      // AI 配置：形状非法直接拒收，合法则归一化（activeProviderId 悬空会回退为 null）
      if (partial.ai !== undefined) assertAiPartial(partial.ai)
      // 方向变更的零进度书同步在 service 内与设置写入同事务完成
      return settingsService.patch(partial)
    })
  )

  // AI 框选翻译：translate / test 会外发请求（仅由用户动作触发），其余只读写本地库
  ipcMain.handle('ai:translate', wrapAsync((payload: AiTranslatePayload) => aiService.translate(payload)))

  // 整页批量翻译：一次拿回「多处文字 + 各自位置」，替代逐框点选
  ipcMain.handle(
    'ai:translatePage',
    wrapAsync((payload: AiPageTranslatePayload) => aiService.translatePage(payload))
  )

  ipcMain.handle(
    'ai:test',
    wrapAsync(({ provider }: { provider: AiProviderConfig }) => aiService.test(provider))
  )

  ipcMain.handle('ai:list', wrap(({ bookId }: { bookId: number }) => aiService.list(bookId)))

  ipcMain.handle('ai:save', wrap((input: AiTranslationInput) => aiService.save(input)))

  ipcMain.handle('ai:remove', wrap(({ id }: { id: number }) => aiService.remove(id)))

  ipcMain.handle(
    'stats:addTime',
    wrap((payload: { bookId: number; day: string; deltaMs: number }) => {
      statsService.addTime(payload)
    })
  )

  ipcMain.handle('stats:summary', wrap(({ days }: { days: number }) => statsService.summary(days)))

  // 应用内更新（仅由用户在设置页点击触发，网络边界见《软件更新功能设计方案》§3.2）
  ipcMain.handle('updater:status', wrap(() => updaterService.getStatus()))

  ipcMain.handle('updater:check', wrapAsync(() => updaterService.checkForUpdates()))

  ipcMain.handle('updater:download', wrapAsync(() => updaterService.downloadUpdate()))

  ipcMain.handle('updater:install', wrap(() => updaterService.quitAndInstall()))

  ipcMain.handle(
    'log:write',
    wrap(({ level, message }: { level: 'info' | 'warn' | 'error'; message: string }) => {
      // 渲染层日志：限长防刷屏
      const truncated = message.length > 2000 ? `${message.slice(0, 2000)}…` : message
      if (level === 'error') logger.error(`[renderer] ${truncated}`)
      else if (level === 'warn') logger.warn(`[renderer] ${truncated}`)
      else logger.info(`[renderer] ${truncated}`)
    })
  )

  ipcMain.handle(
    'window:setFullscreen',
    wrap(({ fullscreen }: { fullscreen: boolean }) => {
      const win = getWin()
      if (!win) return
      win.setFullScreen(fullscreen)
      // 回显请求值：部分平台不保证派发 enter/leave-full-screen，渲染层收不到回传就会
      // 停在旧值（表现为 F 键退不出全屏、Esc 被误判成「返回文库」）。事件回传随后幂等校正。
      if (!win.webContents.isDestroyed()) {
        win.webContents.send('window:fullscreenChanged', { fullscreen })
      }
      logger.info(`[window] setFullscreen ${fullscreen} → isFullScreen=${win.isFullScreen()}`)
    })
  )

  // 全屏状态查询：渲染层启动时同步一次（窗口不存在按非全屏处理，不抛错）
  // 页面缩放复位（清晰度兜底）：全屏切换后浏览器可能残留视觉缩放与旧尺寸栅格，
  // 表现为整页内容被缩放后发虚。三步均为幂等操作，失败不影响阅读。
  ipcMain.handle(
    'window:resetPageScale',
    wrap(() => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) return
      const contents = win.webContents
      contents.setZoomFactor(1)
      void contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)
      contents.invalidate() // 请求整幅重绘：丢弃按旧尺寸栅格化的中间结果
      logger.info(`[window] resetPageScale zoom=${contents.getZoomFactor()}`)
    })
  )

  ipcMain.handle(
    'window:getFullscreen',
    wrap(() => getWin()?.isFullScreen() ?? false)
  )

  // 原生窗口外观同步：标题栏 / 系统菜单 / 原生滚动条与页面主题一致（深色不再顶一条浅色标题栏）
  ipcMain.handle(
    'window:setTheme',
    wrap(({ theme }: { theme: 'light' | 'dark' }) => {
      if (theme !== 'light' && theme !== 'dark') {
        throw { code: 'INVALID_PARAMS', message: 'theme 取值无效' }
      }
      nativeTheme.themeSource = theme
      const win = getWin()
      if (win) win.setBackgroundColor(theme === 'dark' ? '#0b0c0f' : '#f5f5f7')
    })
  )

  ipcMain.handle(
    'window:captureRegion',
    wrapAsync(async (rect: CaptureRegionRect) => {
      const win = getWin()
      if (!win || win.webContents.isDestroyed()) {
        throw { code: 'UNKNOWN', message: '窗口不可用，无法截图' }
      }
      if (!rect || [rect.x, rect.y, rect.width, rect.height].some((n) => !Number.isFinite(n))) {
        throw { code: 'INVALID_PARAMS', message: '截图区域参数无效' }
      }
      // capturePage 捕获合成输出（含 iframe 内容），rect 为 DIP 像素相对内容区左上角，
      // 与渲染层 getBoundingClientRect 同坐标系；越界会返回空图，先钳制到内容区
      const [cw, ch] = win.getContentSize()
      const x = Math.max(0, Math.min(Math.round(rect.x), cw - 1))
      const y = Math.max(0, Math.min(Math.round(rect.y), ch - 1))
      const width = Math.max(1, Math.min(Math.round(rect.width), cw - x))
      const height = Math.max(1, Math.min(Math.round(rect.height), ch - y))
      const image = await win.webContents.capturePage({ x, y, width, height })
      if (image.isEmpty()) {
        throw { code: 'UNKNOWN', message: '截图失败：未取到画面' }
      }
      // 大面积截图（全屏/高 DPI 窗口）先降采样再编码：PNG 编码 + IPC 传输 + 渲染层解码
      // 是 EPUB 全屏翻页动画超出启动预算的主因；快照在卷曲中会被归一化拉伸回目标尺寸
      // DPR 取显示器实际缩放因子而非 NativeImage.getScaleFactors()：
      // capturePage 返回的 NativeImage 不可假定携带与屏幕一致的缩放标记，用它换算会低估物理像素面积
      const size = image.getSize()
      const dpr = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1
      const target = computeShotSize(size.width, size.height, dpr)
      const shot = target
        ? image.resize({ width: target.width, height: target.height, quality: 'best' })
        : image
      // 极端内存紧张时 resize 可能返回空图：回退原图，不阻断翻页
      return (shot.isEmpty() ? image : shot).toPNG()
    })
  )

  ipcMain.handle(
    'shell:showInFolder',
    wrap(({ path }: { path: string }) => {
      shell.showItemInFolder(path)
    })
  )

  ipcMain.handle(
    'shell:openExternal',
    wrap(({ url }: { url: string }) => {
      // 白名单：只放行本项目 GitHub Releases 页，防渲染层被注入后借通道打开任意 URL
      if (!url.startsWith('https://github.com/fuu-web/ireader/releases')) {
        throw { code: 'INVALID_PARAMS', message: '不允许打开该链接' }
      }
      shell.openExternal(url)
    })
  )
}
