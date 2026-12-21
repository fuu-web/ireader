// 静默监视目录服务：启动静默同步 + 运行时 fs.watch 防抖重扫 + 手动扫描
// 核心原则：以「目录快照 vs 数据库」为准，fs.watch 只负责触发重扫；
// 改名/移动只更新路径与身份，不动书 id（进度/统计/译文/合集/空间/封面自然保留）。

import fs from 'node:fs'
import type { FSWatcher } from 'node:fs'
import path from 'node:path'
import { watchRootsRepo, type WatchRootRow } from '../db/repos/watchRootsRepo'
import { booksRepo, type BookRow } from '../db/repos/booksRepo'
import { collectionsRepo } from '../db/repos/collectionsRepo'
import { spacesRepo } from '../db/repos/spacesRepo'
import { libraryService, countPagedPages, autoTitleOf } from './libraryService'
import { scanWatchRoot } from './libraryScan'
import { hasPageImages } from './dirService'
import { readComicInfo } from './comicInfo'
import { removeCover } from './coverService'
import { diffWatch, type WatchBookRef, type WatchSnapshotEntry } from './watchDiff'
import { findContainingRoot, isSameOrInside, pathKey } from './watchPath'
import type { LibraryChangedPayload, SilentFolder, SilentSyncSummary } from '../../shared/types'
import { isPagedImageFormat } from '../../shared/types'
import * as logger from './logger'

export type WatchBroadcaster = (
  channel: 'library:changed' | 'watch:changed',
  payload: LibraryChangedPayload | null
) => void

let broadcaster: WatchBroadcaster | null = null
const watchers = new Map<number, FSWatcher>()
const scanningIds = new Set<number>()
let debounceTimer: NodeJS.Timeout | null = null
let fallbackTimer: NodeJS.Timeout | null = null
let startupTimer: NodeJS.Timeout | null = null
let disposed = false
let activeSync: Promise<SilentSyncSummary> | null = null
let nextSync: Promise<SilentSyncSummary> | null = null

/** 文件变动事件合并窗口；全量扫描已优化到很快，这里短一点让移入/移出更快反映到书库 */
const WATCH_DEBOUNCE_MS = 600
const STARTUP_SYNC_DELAY_MS = 250
const FALLBACK_SYNC_MS = 5 * 60 * 1000
/** 新出现文件/目录的 mtime 离现在太近：可能还在拷贝，先不入库，过几秒重扫 */
const FRESH_GUARD_MS = 2200

function emptySummary(): SilentSyncSummary {
  return { added: 0, moved: 0, updated: 0, removed: 0, skipped: 0 }
}

function errText(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

function notifyLibrary(payload: LibraryChangedPayload): void {
  broadcaster?.('library:changed', payload)
}

function notifyWatchChanged(): void {
  broadcaster?.('watch:changed', null)
}

function isDirectory(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function normalizeTargets(
  collectionId: number | null,
  spaceId: number | null
): { collectionId: number | null; spaceId: number | null } {
  let cid = collectionId !== null && collectionsRepo.exists(collectionId) ? collectionId : null
  let sid = cid === null && spaceId !== null && spacesRepo.find(spaceId) ? spaceId : null
  if (cid !== null) sid = null
  return { collectionId: cid, spaceId: sid }
}

/** 路径解析成真实的「书库容器文件夹」；本身就是一本图片文件夹漫画时返回 null */
function resolveContainerFolder(inputPath: string): string | null {
  try {
    const real = fs.realpathSync(inputPath)
    if (!fs.statSync(real).isDirectory()) return null
    if (hasPageImages(real)) return null
    return real
  } catch {
    return null
  }
}

function findConflict(realPath: string, roots: readonly WatchRootRow[]): WatchRootRow | undefined {
  for (const root of roots) {
    if (isSameOrInside(root.path, realPath) || isSameOrInside(realPath, root.path)) return root
  }
  return undefined
}

// —— fs.watch 运行时触发 ——
function closeWatcher(rootId: number): void {
  const watcher = watchers.get(rootId)
  if (!watcher) return
  try {
    watcher.close()
  } catch {
    // 已关闭/已失效：忽略
  }
  watchers.delete(rootId)
}

function startWatcher(root: WatchRootRow): void {
  if (watchers.has(root.id) || disposed) return
  try {
    const watcher = fs.watch(root.path, { recursive: true }, () => scheduleSync())
    watcher.on('error', (e) => {
      logger.warn(`[watch] 目录监听中断：${root.path}（${errText(e)}）`)
      closeWatcher(root.id)
    })
    watchers.set(root.id, watcher)
  } catch (e) {
    // 目录不可访问 / 平台不支持 recursive：不阻断，本轮或兜底扫描仍会处理
    logger.warn(`[watch] 无法监听目录：${root.path}（${errText(e)}）`)
  }
}

function scheduleSync(delay = WATCH_DEBOUNCE_MS): void {
  if (disposed) return
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void requestSync()
  }, delay)
  debounceTimer.unref?.()
}

/** 排队执行一次全局同步：同一时间只跑一轮，触发期间的新事件合并成下一轮 */
export function requestSync(): Promise<SilentSyncSummary> {
  if (disposed) return Promise.resolve(emptySummary())
  if (!activeSync) {
    activeSync = doSyncAll()
      .catch((e: unknown) => {
        logger.error(`[watch] 同步失败：${errText(e)}`)
        return emptySummary()
      })
      .finally(() => {
        activeSync = null
      })
    return activeSync
  }
  if (!nextSync) {
    nextSync = activeSync.then(() => {
      nextSync = null
      return requestSync()
    })
  }
  return nextSync
}

// —— 对外接口 ——

export function initWatchService(broadcast: WatchBroadcaster): void {
  broadcaster = broadcast
  disposed = false
  const roots = watchRootsRepo.list()
  for (const root of roots) startWatcher(root)
  if (roots.length) {
    logger.info(`[watch] 已登记静默目录 ${roots.length} 个，启动后静默扫描`)
    startupTimer = setTimeout(() => {
      startupTimer = null
      void requestSync()
    }, STARTUP_SYNC_DELAY_MS)
    startupTimer.unref?.()
  }
  fallbackTimer = setInterval(() => {
    void requestSync()
  }, FALLBACK_SYNC_MS)
  fallbackTimer.unref?.()
}

export function disposeWatchService(): void {
  disposed = true
  if (debounceTimer) clearTimeout(debounceTimer)
  if (fallbackTimer) clearInterval(fallbackTimer)
  if (startupTimer) clearTimeout(startupTimer)
  debounceTimer = null
  fallbackTimer = null
  startupTimer = null
  for (const id of [...watchers.keys()]) closeWatcher(id)
}

function toFolderView(root: WatchRootRow): SilentFolder {
  return {
    id: root.id,
    path: root.path,
    collectionId: root.collection_id,
    spaceId: root.space_id,
    createdAt: root.created_at,
    lastScanAt: root.last_scan_at,
    lastError: root.last_error,
    bookCount: booksRepo.countByWatchRoot(root.id),
    available: isDirectory(root.path),
    scanning: scanningIds.has(root.id),
  }
}

export function listFolders(): SilentFolder[] {
  return watchRootsRepo.list().map(toFolderView)
}

/**
 * 静默页手动「添加文件夹」：只接受书库总文件夹（里面是很多小文件夹/书文件）；
 * 直接装图片的单本文件夹当场拒绝并提示直接导入。
 */
export async function addFolder(inputPath: string): Promise<SilentFolder> {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    throw { code: 'INVALID_PARAMS', message: '文件夹路径不能为空' }
  }
  let real: string
  try {
    real = fs.realpathSync(inputPath)
  } catch {
    throw { code: 'FILE_NOT_FOUND', message: '文件夹不存在或无法访问' }
  }
  let stat: fs.Stats
  try {
    stat = fs.statSync(real)
  } catch {
    throw { code: 'FILE_NOT_FOUND', message: '文件夹不存在或无法访问' }
  }
  if (!stat.isDirectory()) {
    throw { code: 'INVALID_PARAMS', message: '只能添加文件夹' }
  }
  if (hasPageImages(real)) {
    throw {
      code: 'INVALID_PARAMS',
      message: '这个文件夹本身就是一本漫画，直接导入就行，不用加进静默',
    }
  }
  const roots = watchRootsRepo.list()
  const conflict = findConflict(real, roots)
  if (conflict) {
    if (pathKey(conflict.path) === pathKey(real)) {
      startWatcher(conflict)
      await requestSync()
      const fresh = watchRootsRepo.findById(conflict.id)
      if (fresh) return toFolderView(fresh)
    }
    throw {
      code: 'INVALID_PARAMS',
      message: `和已经静默的文件夹「${path.basename(conflict.path)}」重叠了，不用重复添加`,
    }
  }
  const row = watchRootsRepo.insert({
    path: real,
    collectionId: null,
    spaceId: null,
    createdAt: Date.now(),
  })
  startWatcher(row)
  logger.info(`[watch] 添加静默目录：${real}`)
  notifyWatchChanged()
  await requestSync()
  return toFolderView(watchRootsRepo.findById(row.id) ?? row)
}

/**
 * 主进程 library:import 成功后调用：本次选中的目录若是「书库总文件夹」，
 * 自动登记进静默列表（不需要用户再手动加一次）；直接装图片的单本文件夹不登记。
 */
export function registerImportedDirs(
  inputPaths: readonly string[],
  collectionId: number | null,
  spaceId: number | null
): void {
  if (disposed || !Array.isArray(inputPaths) || !inputPaths.length) return
  const targets = normalizeTargets(collectionId, spaceId)
  const roots = watchRootsRepo.list()
  let changed = false
  // 即便命中的静默根早已存在，也要安排一次扫描：手工导入可能刚往根里补了书，
  // 需要扫描补文件身份并做一次对账。之前只在「新建 root」时调度，导致
  // 导入已有的静默目录后 watch_root_id / file_key 长时间为空。
  let shouldSync = false
  for (const input of inputPaths) {
    const real = resolveContainerFolder(input)
    if (!real) continue
    const conflict = findConflict(real, roots)
    if (conflict) {
      if (pathKey(conflict.path) === pathKey(real)) {
        if (targets.collectionId !== null || targets.spaceId !== null) {
          watchRootsRepo.updateTargets(conflict.id, targets.collectionId, targets.spaceId)
        }
      }
      shouldSync = true
      continue
    }
    const row = watchRootsRepo.insert({
      path: real,
      collectionId: targets.collectionId,
      spaceId: targets.spaceId,
      createdAt: Date.now(),
    })
    roots.push(row)
    startWatcher(row)
    changed = true
    shouldSync = true
    logger.info(`[watch] 导入文件夹自动登记静默：${real}`)
  }
  if (changed) {
    notifyWatchChanged()
  }
  // 稍等一拍再做静默同步：收编已有同路径记录的文件身份，并拾取漏掉的项
  if (shouldSync) scheduleSync(500)
}

/**
 * 手工导入成功后调用：已登记静默根里的新书立即补 watch_root_id。
 * 不依赖 500ms 后才启动的扫描——否则刚导完就点「仅移除记录」会因为归属为空
 * 而写不进 watch_ignores，下一轮扫描又把书加回来。
 */
export function adoptImportedBooks(books: readonly { id: number; filePath: string }[]): void {
  if (disposed || !books.length) return
  const roots = watchRootsRepo.list()
  if (!roots.length) return
  let adopted = false
  for (const book of books) {
    const root = findContainingRoot(roots, book.filePath)
    if (root) {
      booksRepo.assignWatchRoot(book.id, root.id)
      adopted = true
    }
  }
  // 归属立即写入后，再安排一次延迟扫描补齐 file_key / mtime 并和其它条目对账
  if (adopted) scheduleSync(500)
}

export async function removeFolder(id: number): Promise<void> {
  const root = watchRootsRepo.findById(id)
  if (!root) return
  closeWatcher(id)
  booksRepo.detachWatchRoot(id)
  watchRootsRepo.remove(id) // watch_ignores 由外键级联删除
  logger.info(`[watch] 取消静默目录：${root.path}`)
  notifyWatchChanged()
}

/** 手动「立即扫描」：为了跨目录改名/移动能正确配对，任意一次扫描都扫全部已登记目录 */
export async function rescanFolders(_id?: number): Promise<SilentSyncSummary> {
  return requestSync()
}

// —— 同步主流程 ——
async function recountMeta(
  format: WatchSnapshotEntry['format'],
  entryPath: string,
  old: { totalPages: number; series: string | null; volume: string | null }
): Promise<{ totalPages: number; series: string | null; volume: string | null }> {
  let totalPages = old.totalPages
  if (isPagedImageFormat(format)) {
    try {
      totalPages = await countPagedPages(format, entryPath)
    } catch (e) {
      logger.warn(`[watch] 页数统计失败：${entryPath}（${errText(e)}）`)
    }
  }
  let series: string | null = null
  let volume: string | null = null
  if (format === 'cbz') {
    const comic = await readComicInfo(entryPath).catch(() => null)
    series = comic?.series ?? null
    volume = comic?.number ?? null
  }
  return { totalPages, series, volume }
}

function toBookRef(row: BookRow): WatchBookRef {
  return {
    id: row.id,
    filePath: row.file_path,
    title: row.title,
    fileSize: row.file_size,
    totalPages: row.total_pages,
    galleryId: row.gallery_id,
    series: row.series,
    volume: row.volume,
    fileKey: row.file_key,
    fileMtimeMs: row.file_mtime_ms,
    watchRootId: row.watch_root_id as number,
  }
}

async function doSyncAll(): Promise<SilentSyncSummary> {
  const summary = emptySummary()
  const roots = watchRootsRepo.list()
  if (!roots.length) return summary

  const entries: WatchSnapshotEntry[] = []
  const accessibleRootIds = new Set<number>()
  const completeRootIds = new Set<number>()
  const scanErrors = new Map<number, string | null>()
  const scannableRoots: WatchRootRow[] = []

  for (const root of roots) {
    if (disposed) return summary
    if (!isDirectory(root.path)) {
      watchRootsRepo.touchScan(root.id, Date.now(), '文件夹不存在或无法访问')
      scanErrors.set(root.id, '文件夹不存在或无法访问')
      continue
    }
    accessibleRootIds.add(root.id)
    startWatcher(root)
    scannableRoots.push(root)
  }

  // 所有目录先统一标成“正在扫描”并立刻通知前端：静默页/设置页马上能看到「正在扫描…」，
  // 不会再出现“点了没反应，时间还是上一次”的错觉
  if (scannableRoots.length) {
    for (const root of scannableRoots) scanningIds.add(root.id)
    notifyWatchChanged()
  }

  try {
    for (const root of scannableRoots) {
      if (disposed) return summary
      try {
        const result = await scanWatchRoot(root.path, root.id)
        entries.push(...result.entries)
        if (result.complete) completeRootIds.add(root.id)
        scanErrors.set(root.id, result.complete ? null : '部分子文件夹无法读取，已跳过删除判断')
      } catch (e) {
        scanErrors.set(root.id, errText(e))
        logger.warn(`[watch] 扫描目录失败：${root.path}（${errText(e)}）`)
      }
    }
  } finally {
    for (const root of scannableRoots) scanningIds.delete(root.id)
  }
  if (disposed) return summary

  // 扫描期间目录被删除 / 取消静默：丢弃它的结果，不做任何写入
  const existingRoots = new Map(watchRootsRepo.list().map((r) => [r.id, r]))
  const activeEntries = entries.filter((e) => existingRoots.has(e.rootId))

  // 忽略表：用户手动移除但保留文件的受监视书不自动回弹；
  // 文件已消失的忽略项顺手清掉；「移除」之后文件又被改过（比如下载补全）的忽略失效，重新入库
  const activeByPath = new Map(activeEntries.map((e) => [e.path, e]))
  const ignoredByRoot = new Map<number, Set<string>>()
  // 同一本画廊在静默目录里可能存在多份副本（如带空格 / 不带空格的目录名）：移除记录时按 gallery_id 一并忽略，
  // 否则库里那份被忽略后，另一份副本下次扫描会被当成新书回弹
  const ignoredGalleryByRoot = new Map<number, Set<string>>()
  for (const rootId of existingRoots.keys()) {
    const set = new Set<string>()
    const galleries = new Set<string>()
    for (const ig of watchRootsRepo.listIgnores(rootId)) {
      if (!fs.existsSync(ig.file_path)) {
        watchRootsRepo.removeIgnore(rootId, ig.file_path)
        continue
      }
      const entry = activeByPath.get(ig.file_path)
      if (entry && entry.mtimeMs > ig.created_at) {
        watchRootsRepo.removeIgnore(rootId, ig.file_path)
        continue
      }
      set.add(ig.file_path)
      // 旧版忽略项没有 gallery_id（NULL）：只按路径忽略，行为与之前一致
      if (ig.gallery_id) galleries.add(ig.gallery_id)
    }
    ignoredByRoot.set(rootId, set)
    ignoredGalleryByRoot.set(rootId, galleries)
  }
  const entriesToUse = activeEntries.filter((e) => !ignoredByRoot.get(e.rootId)?.has(e.path))

  // 收编：库里已有同路径的书（手动导入过 / 登记静默前就存在）但还没挂监视目录的，补写归属与文件身份
  const entryByPath = new Map(entriesToUse.map((e) => [e.path, e]))
  for (const row of booksRepo.listAll()) {
    if (row.watch_root_id != null) continue
    const entry = entryByPath.get(row.file_path)
    if (!entry || !existingRoots.has(entry.rootId)) continue
    booksRepo.adoptWatched(row.id, entry.rootId, entry.fileKey ?? row.file_key, entry.mtimeMs)
  }

  const managedBooks = booksRepo
    .listManaged()
    .filter((row) => row.watch_root_id != null && existingRoots.has(row.watch_root_id))
    .map(toBookRef)

  const plan = diffWatch(managedBooks, entriesToUse, completeRootIds)
  const addedIds: number[] = []
  const updatedIds: number[] = []
  const removedIds: number[] = []
  let deferredFresh = 0
  const now = Date.now()
  /** 刚写过（可能还在下载/拷贝） */
  const isRecent = (e: WatchSnapshotEntry): boolean => now - e.mtimeMs < FRESH_GUARD_MS
  /** 下载完整且已静置：这时才允许入库 / 重算页数 / 清封面 */
  const isSettled = (e: WatchSnapshotEntry): boolean => !e.incomplete && !isRecent(e)

  // 1) 未变化：老记录/首次收编时补齐 watch_root_id 与文件身份
  for (const { book, entry } of plan.unchanged) {
    const fileKey = entry.fileKey ?? book.fileKey
    const needAdopt = book.watchRootId !== entry.rootId
    const needIdentity =
      (book.fileKey == null && fileKey != null) ||
      book.fileMtimeMs == null ||
      book.fileMtimeMs !== entry.mtimeMs
    if (needAdopt) booksRepo.adoptWatched(book.id, entry.rootId, fileKey, entry.mtimeMs)
    else if (needIdentity) booksRepo.setFileIdentity(book.id, fileKey, entry.mtimeMs)
  }

  // 2) 同路径内容被替换：重算页数/元数据、清旧封面与页型，稍后由封面队列重生成。
  //    还在下载/刚写过的不动（否则下载期间每几秒删一次封面反复折腾），等静置后再处理
  for (const { book, entry } of plan.updated) {
    if (!isSettled(entry)) {
      summary.skipped++
      if (isRecent(entry)) deferredFresh++
      continue
    }
    const meta = await recountMeta(entry.format, entry.path, {
      totalPages: book.totalPages,
      series: book.series,
      volume: book.volume,
    })
    removeCover(book.id)
    booksRepo.applyContentUpdate(book.id, {
      fileSize: entry.isDir ? 0 : entry.size,
      fileKey: entry.fileKey ?? book.fileKey,
      fileMtimeMs: entry.mtimeMs,
      ...meta,
    })
    updatedIds.push(book.id)
    summary.updated++
  }

  // 3) 改名/移动：同一个 id 换路径，进度/封面/合集空间归属不动
  for (const { book, entry, changed } of plan.moved) {
    if (!existingRoots.has(entry.rootId)) continue
    // 书名仍是按旧路径自动派生时跟着新名字走；用户手动改过的书名不动
    const oldBase = path.basename(book.filePath)
    const titleWasAuto =
      book.title === oldBase || book.title === path.basename(book.filePath, path.extname(book.filePath))
    const newTitle = titleWasAuto ? autoTitleOf(entry.path, entry.format) : undefined
    let content:
      | { totalPages: number; series: string | null; volume: string | null }
      | undefined
    // 内容变了但还在下载/刚写过：先只换路径，保留旧 mtime，等静置后下一轮再重算
    const deferContent = changed && !isSettled(entry)
    if (changed && !deferContent) {
      content = await recountMeta(entry.format, entry.path, {
        totalPages: book.totalPages,
        series: book.series,
        volume: book.volume,
      })
      removeCover(book.id)
    }
    if (deferContent) {
      summary.skipped++
      if (isRecent(entry)) deferredFresh++
    }
    booksRepo.updateAfterMove(book.id, {
      filePath: entry.path,
      fileSize: entry.isDir ? 0 : entry.size,
      fileKey: entry.fileKey ?? book.fileKey,
      fileMtimeMs: deferContent ? book.fileMtimeMs : entry.mtimeMs,
      watchRootId: entry.rootId,
      title: newTitle,
      content,
    })
    updatedIds.push(book.id)
    summary.moved++
  }
  libraryService.markPresent(plan.unchanged.map(({ book }) => book.id))

  // 4) 新增：刚出现/还在拷贝/下载没下完的先放一放。
  //    还在写的过几秒重扫；下载中断留下的半截书不反复排重扫（fs.watch 有新动静或 5 分钟兜底再看）
  // 忽略表按画廊 id 过滤新增候选：被移除记录的画廊，其同目录内的另一份副本也不回弹（也不参与静置等待/重扫）
  const addedCandidates = plan.added.filter(
    (e) => !(e.galleryId && ignoredGalleryByRoot.get(e.rootId)?.has(e.galleryId))
  )
  const deferred = addedCandidates.filter((e) => !isSettled(e))
  summary.skipped += deferred.length
  deferredFresh += deferred.filter(isRecent).length
  let importable = addedCandidates.filter(isSettled)
  // 画廊 id 已在库（通常是同一本画廊在别处已有记录）：直接跳过，不再每次扫描都尝试入库刷日志
  const duplicateGallery = new Set<string>()
  for (const entry of importable) {
    if (entry.galleryId && booksRepo.findByGalleryId(entry.galleryId)) {
      duplicateGallery.add(entry.path)
    }
  }
  if (duplicateGallery.size) {
    summary.skipped += duplicateGallery.size
    importable = importable.filter((e) => !duplicateGallery.has(e.path))
  }
  const addedByRoot = new Map<number, WatchSnapshotEntry[]>()
  for (const entry of importable) {
    const list = addedByRoot.get(entry.rootId) ?? []
    list.push(entry)
    addedByRoot.set(entry.rootId, list)
  }
  for (const [rootId, rootEntries] of addedByRoot) {
    const root = watchRootsRepo.findById(rootId)
    if (!root) continue
    try {
      const result = await libraryService.importWatchedEntries(
        rootId,
        root.collection_id,
        root.space_id,
        rootEntries
      )
      for (const book of result.added) addedIds.push(book.id)
      summary.added += result.added.length
      summary.skipped += result.skipped
    } catch (e) {
      logger.warn(`[watch] 新书入库失败（${root.path}）：${errText(e)}`)
      scanErrors.set(rootId, `入库失败：${errText(e)}`)
    }
  }

  // 5) 删除：只删库记录与封面，绝不动磁盘；只有扫描完整的目录才允许判定删除
  for (const book of plan.removed) {
    libraryService.remove(book.id, false, { skipWatchIgnore: true })
    removeCover(book.id)
    watchRootsRepo.removeIgnoreByPath(book.filePath)
    removedIds.push(book.id)
    summary.removed++
  }

  // 6) 更新各目录的扫描时间 / 错误信息
  const scanAt = Date.now()
  for (const root of roots) {
    if (!existingRoots.has(root.id)) continue
    if (!accessibleRootIds.has(root.id)) continue // 上面已写不可访问错误
    watchRootsRepo.touchScan(root.id, scanAt, scanErrors.get(root.id) ?? null)
  }

  // 7) 广播
  if (addedIds.length) notifyLibrary({ type: 'added', bookIds: addedIds })
  if (updatedIds.length) notifyLibrary({ type: 'updated', bookIds: updatedIds })
  if (removedIds.length) notifyLibrary({ type: 'removed', bookIds: removedIds })
  if (deferredFresh > 0) scheduleSync(FRESH_GUARD_MS + 600)
  const changed =
    summary.added + summary.moved + summary.updated + summary.removed > 0 ||
    deferredFresh > 0 ||
    [...scanErrors.values()].some((e) => e != null)
  if (changed) {
    logger.info(
      `[watch] 同步完成：新增 ${summary.added}、移动 ${summary.moved}、更新 ${summary.updated}、移出 ${summary.removed}、跳过 ${summary.skipped}`
    )
  }
  notifyWatchChanged()
  return summary
}
