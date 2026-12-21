// 文库服务：导入扫描、去重、缺失检测、Book 行转换
// 对应设计文档 §4.1 / §8.1

import fs from 'node:fs'
import path from 'node:path'
import { booksRepo, type BookRow } from '../db/repos/booksRepo'
import { collectionsRepo } from '../db/repos/collectionsRepo'
import { progressRepo, toReadingProgress, type ProgressRow } from '../db/repos/progressRepo'
import { spacesRepo } from '../db/repos/spacesRepo'
import { watchRootsRepo, type WatchRootRow } from '../db/repos/watchRootsRepo'
import type { Book, BookFormat, PagedImageFormat } from '../../shared/types'
import { isPagedImageFormat } from '../../shared/types'
import { spaceService } from './spaceService'
import { getCoverUrl } from './coverService'
import { countPages as countCbzPages } from './cbzService'
import { countPages as countMobiPages } from './mobiService'
import { countPages as countDirPages } from './dirService'
import { collectImportCandidates, detectFormat } from './libraryScan'
import { readGalleryInfo, type GalleryInfo } from './galleryInfo'
import { readComicInfo } from './comicInfo'
import { findContainingRoot } from './watchPath'
import * as logger from './logger'
import type { WatchSnapshotEntry } from './watchDiff'

// 格式判定与导入扫描集中在 libraryScan（纯 IO，可单测）；此处再导出，保持 protocol 等旧调用点不变
export { detectFormat }

/**
 * 缺书校验缓存：list() 原来对每本书做一次 fs.existsSync，七百本就是七百次同步 stat，
 * 全部压在 IPC 事件循环上（期间封面请求等其它 IPC 都在排队）。
 * 列表路径改读这份缓存；真实校验由 startMissingScan 在后台分批跑，
 * 打开单本时 getById 仍做一次实时 stat 兜底（MissingFileDialog 的拦截不受影响）。
 */
const missingCache = new Map<number, boolean>()
let missingScanStarted = false

/**
 * 后台分批校验全库文件存在性：每批 50 本，批间 setImmediate 让出事件循环，
 * 不阻塞任何 IPC。完成后把「缺失的书」通过回调交给 handlers 发 library:changed。
 * 幂等：重复调用只跑一次（导入 / 重定位 / 打开时各自维护缓存条目）。
 */
export function startMissingScan(onMissingFound: (missingIds: number[]) => void): void {
  if (missingScanStarted) return
  missingScanStarted = true
  const rows = booksRepo.listAll()
  const missingIds: number[] = []
  let i = 0
  const step = (): void => {
    const end = Math.min(i + 50, rows.length)
    for (; i < end; i++) {
      const missing = !fs.existsSync(rows[i].file_path)
      missingCache.set(rows[i].id, missing)
      if (missing) missingIds.push(rows[i].id)
    }
    if (i < rows.length) {
      setImmediate(step)
      return
    }
    if (missingIds.length) onMissingFound(missingIds)
  }
  setImmediate(step)
}

function rowToBook(row: BookRow, progressRow: ProgressRow | null, missing: boolean): Book {
  return {
    id: row.id,
    title: row.title,
    filePath: row.file_path,
    format: detectFormat(row.file_path),
    fileSize: row.file_size,
    totalPages: row.total_pages,
    coverUrl: row.cover_path ? getCoverUrl(row.id) : null,
    addedAt: row.added_at,
    lastOpenedAt: row.last_opened_at,
    collectionId: row.collection_id,
    spaceId: row.space_id ?? null,
    author: row.author_name,
    series: row.series,
    volume: row.volume,
    missing,
    progress: progressRow ? toReadingProgress(progressRow) : null,
  }
}

/**
 * 「同时删除文件」的落盘动作。
 * 图片文件夹漫画（dir）不删目录：递归删掉一个装着用户原始图片的目录风险过高且不可恢复，
 * 这里只移除文库记录并留日志，目录由用户自行决定是否清理。
 */
function removeSourceFile(filePath: string): void {
  try {
    if (fs.statSync(filePath).isDirectory()) {
      logger.warn(`[libraryService] 图片文件夹不随记录删除，已保留：${filePath}`)
      return
    }
    fs.unlinkSync(filePath)
  } catch (e) {
    // 单本失败不中断整批：记录已删，残留文件可手工清理
    logger.warn(
      `[libraryService] 删除文件失败：${filePath}（${e instanceof Error ? e.message : String(e)}）`
    )
  }
}

/** 行没有 watch_root_id（手工导入后尚未被扫描收编）时，按路径找所属静默根 */
function watchRootIdOf(
  row: Pick<BookRow, 'watch_root_id' | 'file_path'>,
  roots: readonly WatchRootRow[]
): number | null {
  return row.watch_root_id ?? findContainingRoot(roots, row.file_path)?.id ?? null
}

/**
 * 同一作者的书自动整理进一个合集：
 * - 该作者的书总数 < 2、或「未归属合集」的书 < 2 时不建合集（不制造只有一本的合集）；
 * - 已归属其它合集的书（用户手动放的）不抢，只收编未分组的；
 * - 只认领**自动创建**的合集（`author_key` 非空）；同名的手建合集可以复用，但不写 author_key，
 *   这样用户手建的合集永远不会被 `pruneEmptyAuthorCollections` 当成自动合集删掉。
 */
function ensureAuthorCollection(authorKey: string, authorName: string): void {
  const rows = booksRepo.listByAuthorKey(authorKey)
  if (rows.length < 2) return
  const loose = rows.filter((row) => row.collection_id == null)
  if (loose.length < 2) return

  let collection = collectionsRepo.findByAuthorKey(authorKey)
  if (!collection) {
    // 同名的用户手建合集：复用它，但不打 author_key（该合集由用户管理，空置也不清理）
    collection = collectionsRepo.findByTitle(authorName)
  }
  if (!collection) {
    collection = collectionsRepo.create(authorName, Date.now(), authorKey)
    logger.info(`[libraryService] 按作者新建合集：${authorName}`)
  }
  booksRepo.moveToCollection(
    loose.map((row) => row.id),
    collection.id
  )
  logger.info(`[libraryService] 作者「${authorName}」归组 ${loose.length} 本 → 合集 ${collection.id}`)
}

/**
 * 删书后清理「按作者自动建、且已经空了」的合集：
 * 作者归组建出来的合集只是书的附属物，最后一本书被删掉后它不该继续留在文库页上。
 * 用户手建的合集（author_key 为 NULL）不在此列——空手建合集可能是用户先建后填。
 */
function pruneEmptyAuthorCollections(): void {
  for (const collection of collectionsRepo.listAutoCreated()) {
    if (booksRepo.countByCollection(collection.id) > 0) continue
    collectionsRepo.remove(collection.id)
    logger.info(`[libraryService] 清理空作者合集：${collection.title}（id=${collection.id}）`)
  }
}

/** 逐页图片格式的页数统计：三种格式各一个实现，新增格式只在这里加一行 */
const PAGE_COUNTERS: Record<PagedImageFormat, (filePath: string) => Promise<number>> = {
  cbz: countCbzPages,
  mobi: countMobiPages,
  dir: countDirPages,
}

/** 逐页图片格式的页数统计（非逐页格式返回 0，由封面/阅读流程自行补齐） */
export async function countPagedPages(format: BookFormat, filePath: string): Promise<number> {
  if (!isPagedImageFormat(format)) return 0
  return PAGE_COUNTERS[format](filePath)
}

/** 自动书名：普通文件去扩展名，图片文件夹用目录名 */
function autoTitleOf(bookPath: string, format: BookFormat): string {
  return format === 'dir' ? path.basename(bookPath) : path.basename(bookPath, path.extname(bookPath))
}

/** 供改名配对用：当前书名是否仍是按路径自动派生的（手动改过名就不跟着改） */
export function isAutoTitle(title: string, bookPath: string, format: BookFormat): boolean {
  return title === autoTitleOf(bookPath, format)
}

export { autoTitleOf }

interface InsertBookOptions {
  bookPath: string
  format: BookFormat
  gallery?: GalleryInfo
  collectionId: number | null
  spaceId: number | null
  watchRootId?: number | null
  fileKey?: string | null
  fileMtimeMs?: number | null
}

/** 单个候选落库（导入与静默扫描共用）：已存在同路径/同画廊返回 skipped */
async function insertBookFromCandidate(
  opts: InsertBookOptions
): Promise<{ status: 'added'; row: BookRow; author?: [string, string] } | { status: 'skipped' }> {
  const { bookPath, format, gallery, collectionId, spaceId } = opts
  if (booksRepo.findByPath(bookPath)) return { status: 'skipped' }
  // 同一本画廊重复下载（换了目录名/换了位置）不重复入库
  if (gallery && booksRepo.findByGalleryId(gallery.id)) {
    logger.info(`[libraryService] 画廊 ${gallery.id} 已存在，跳过：${bookPath}`)
    return { status: 'skipped' }
  }
  const stat = fs.statSync(bookPath)
  // 书名：画廊格式用 info.json 里选出的标题；普通文件夹用目录名；文件去掉扩展名
  const title = gallery?.title || autoTitleOf(bookPath, format)
  let totalPages = 0
  try {
    totalPages = await countPagedPages(format, bookPath)
  } catch (e) {
    // 统计失败不中止导入：书仍入库（0 页），由封面队列与打开时错误兜底
    logger.warn(
      `[libraryService] ${format} 页数统计失败：${bookPath}（${e instanceof Error ? e.message : String(e)}）`
    )
  }
  // 元数据页数与磁盘实际图片数不一致时以磁盘为准（用户可能删过页），只记日志
  if (gallery && gallery.numPages > 0 && totalPages > 0 && gallery.numPages !== totalPages) {
    logger.warn(
      `[libraryService] 画廊 ${gallery.id} 页数不一致：info=${gallery.numPages} 实际=${totalPages}`
    )
  }
  // ComicInfo.xml：只有 CBZ 会带；读不到是常态，绝不影响导入
  const comic = format === 'cbz' ? await readComicInfo(bookPath).catch(() => null) : null
  // 手工导入到已登记静默根内的书：入库即归属该根，不等下一轮扫描再收编；
  // 否则期间「仅移除记录」不会写 watch_ignores，下一次扫描会把书当新书加回来。
  const watchRootId = opts.watchRootId ?? findContainingRoot(watchRootsRepo.list(), bookPath)?.id ?? null
  const row = booksRepo.insert({
    title,
    filePath: bookPath,
    // 文件夹没有单一文件大小：记 0，避免用整目录体积误导
    fileSize: format === 'dir' ? 0 : stat.size,
    addedAt: Date.now(),
    collectionId,
    // 合集成员不直接挂空间（跟随合集）；独立导入才带 spaceId
    spaceId: collectionId === null ? spaceId : null,
    totalPages,
    authorKey: gallery?.authorKey ?? null,
    authorName: gallery?.authorName ?? null,
    galleryId: gallery?.id ?? null,
    series: comic?.series ?? null,
    volume: comic?.number ?? null,
    watchRootId,
    fileKey: opts.fileKey ?? null,
    fileMtimeMs: opts.fileMtimeMs ?? null,
  })
  // 手动重新导入同一路径：清掉之前的「移除但保留文件」忽略记录
  watchRootsRepo.removeIgnoreByPath(bookPath)
  // 同一画廊的另一份副本此前也可能被忽略（gallery 级忽略）：显式导入即恢复整本画廊，
  // 清掉所属根内的旧忽略，避免残留 ignore 在日后误挡重新出现的正常副本。
  if (gallery?.id) {
    const root = findContainingRoot(watchRootsRepo.list(), bookPath)
    if (root) watchRootsRepo.removeIgnoreByGallery(root.id, gallery.id)
  }
  // 刚落库的书：文件刚 stat 过、必然无阅读进度，不再回查
  missingCache.set(row.id, false)
  const author: [string, string] | undefined =
    gallery?.authorKey && gallery.authorName ? [gallery.authorKey, gallery.authorName] : undefined
  return { status: 'added', row, author }
}

export const libraryService = {
  /**
   * 导入文件/文件夹列表，递归扫描 PDF/EPUB/CBZ/MOBI 与「图片文件夹漫画」，按路径去重落库。
   * 画廊格式（目录含 info.json）额外带：full_title 选出的书名、作者（自动归合集）、画廊 id（去重）。
   * collectionId 非 null 时新导入的书直接归属该合集（合集视图内导入）。
   * CBZ/MOBI/图片文件夹在导入时统计图片页数写入 total_pages，避免「封面队列未完成时打开页数为 0」竞态。
   */
  async importPaths(
    inputPaths: string[],
    collectionId: number | null = null,
    spaceId: number | null = null
  ): Promise<{ added: Book[]; skipped: number; targetUnavailable?: true }> {
    if (collectionId !== null && spaceId !== null) {
      throw { code: 'INVALID_PARAMS', message: '合集与空间不能同时指定' }
    }
    if (collectionId !== null && !collectionsRepo.exists(collectionId)) {
      throw { code: 'FILE_NOT_FOUND', message: 'collection not found' }
    }
    spaceService.validateSelection(spaceId)
    const candidates = collectImportCandidates(inputPaths)
    const added: Book[] = []
    let skipped = 0
    let targetUnavailable = false
    /** 本次导入涉及到的作者（导入结束后统一整理合集） */
    const touchedAuthors = new Map<string, string>()

    for (const candidate of candidates) {
      // 目标在导入过程中被删除：已入库的保留，停止继续往失效目标写（独立导入回退到无所属）
      if (collectionId !== null && !collectionsRepo.exists(collectionId)) {
        targetUnavailable = true
        break
      }
      if (spaceId !== null && !spacesRepo.find(spaceId)) {
        targetUnavailable = true
        break
      }
      const outcome = await insertBookFromCandidate({
        bookPath: candidate.path,
        format: candidate.format,
        gallery: candidate.gallery,
        collectionId,
        spaceId,
      })
      if (outcome.status === 'skipped') {
        skipped++
        continue
      }
      if (outcome.author) {
        touchedAuthors.set(outcome.author[0], outcome.author[1])
      }
      added.push(rowToBook(outcome.row, null, false))
    }

    // 作者归合集：同一作者≥2 本才建合集，且只收编还没归属合集的书
    for (const [authorKey, authorName] of touchedAuthors) {
      try {
        ensureAuthorCollection(authorKey, authorName)
      } catch (e) {
        logger.warn(
          `[libraryService] 作者合集整理失败：${authorName}（${e instanceof Error ? e.message : String(e)}）`
        )
      }
    }

    return targetUnavailable
      ? { added, skipped, targetUnavailable: true as const }
      : { added, skipped }
  },

  /**
   * 静默扫描发现的新书入库：字段与手工导入一致，另外写入 watch_root_id / file_key / file_mtime_ms。
   * 所属合集/空间若已被删掉则回退为「无所属」，不让过期目标卡住扫描。
   */
  async importWatchedEntries(
    rootId: number,
    collectionId: number | null,
    spaceId: number | null,
    entries: readonly WatchSnapshotEntry[]
  ): Promise<{ added: Book[]; skipped: number }> {
    let targetCollection = collectionId
    if (targetCollection !== null && !collectionsRepo.exists(targetCollection)) targetCollection = null
    let targetSpace = collectionId === null ? spaceId : null
    if (targetCollection === null && targetSpace !== null && !spacesRepo.find(targetSpace)) {
      targetSpace = null
    }
    if (targetCollection !== null) targetSpace = null
    const added: Book[] = []
    let skipped = 0
    const touchedAuthors = new Map<string, string>()
    for (const entry of entries) {
      let gallery: GalleryInfo | undefined
      if (entry.format === 'dir') {
        try {
          gallery = readGalleryInfo(entry.path) ?? undefined
        } catch {
          gallery = undefined
        }
      }
      const outcome = await insertBookFromCandidate({
        bookPath: entry.path,
        format: entry.format,
        gallery,
        collectionId: targetCollection,
        spaceId: targetSpace,
        watchRootId: rootId,
        fileKey: entry.fileKey,
        fileMtimeMs: entry.mtimeMs,
      })
      if (outcome.status === 'skipped') {
        skipped++
        continue
      }
      if (outcome.author) touchedAuthors.set(outcome.author[0], outcome.author[1])
      added.push(rowToBook(outcome.row, null, false))
    }
    for (const [authorKey, authorName] of touchedAuthors) {
      try {
        ensureAuthorCollection(authorKey, authorName)
      } catch (e) {
        logger.warn(
          `[libraryService] 作者合集整理失败：${authorName}（${e instanceof Error ? e.message : String(e)}）`
        )
      }
    }
    return { added, skipped }
  },

  list(): Book[] {
    // 两条查询取全（书 + 进度），缺书读后台校验缓存：
    // 原实现每本一次 existsSync + 一次进度查询，700 本 ≈ 130ms 同步阻塞，现在 <10ms
    const progress = progressRepo.all()
    return booksRepo
      .listAll()
      .map((row) => rowToBook(row, progress.get(row.id) ?? null, missingCache.get(row.id) ?? false))
  },

  getById(id: number): Book | undefined {
    const row = booksRepo.findById(id)
    if (!row) return undefined
    // 单本实时校验：打开 / 重命名等路径要拿到准确的缺失态，顺手刷新缓存
    const missing = !fs.existsSync(row.file_path)
    missingCache.set(id, missing)
    return rowToBook(row, progressRepo.findByBookId(id) ?? null, missing)
  },

  /** 静默同步确认这些书路径存在：刷新缺书缓存，避免刚改名/移动的书还挂着「文件缺失」徽章 */
  markPresent(ids: readonly number[]): void {
    for (const id of ids) missingCache.set(id, false)
  },

  rename(id: number, title: string): Book | undefined {
    booksRepo.rename(id, title)
    return this.getById(id)
  },

  remove(
    id: number,
    deleteFile: boolean,
    options?: { skipWatchIgnore?: boolean }
  ): void {
    const row = booksRepo.findById(id)
    // 只要文件/目录最终还留在磁盘上，就应写入忽略：一是「仅移除记录」；
    // 二是图片文件夹即使点了「同时删除文件」也按约定保留目录（见 removeSourceFile）。
    // 归属同时兼容尚未被扫描收编的手工导入行（watch_root_id 为空时按路径找 root）。
    const roots = watchRootsRepo.list()
    const rootId = row ? watchRootIdOf(row, roots) : null
    booksRepo.remove(id) // reading_progress 通过外键 ON DELETE CASCADE 级联删除
    missingCache.delete(id)
    if (deleteFile && row) removeSourceFile(row.file_path)
    if (
      row &&
      rootId != null &&
      !options?.skipWatchIgnore &&
      fs.existsSync(row.file_path)
    ) {
      watchRootsRepo.addIgnore(rootId, row.file_path, Date.now(), row.gallery_id ?? null)
    }
    pruneEmptyAuthorCollections()
  },

  /**
   * 批量移除书籍：按存在性过滤后单事务删库，事务提交后再删文件（反序会在 DB 失败时已不可恢复地删掉文件）。
   * @param ids 待移除书 id（调用方已做非空 / 正整数过滤）
   * @param deleteFile 是否同时删除磁盘原文件
   * @returns 实际移除的 id 列表（库中不存在的 id 被忽略）
   */
  removeMany(
    ids: number[],
    deleteFile: boolean,
    options?: { skipWatchIgnore?: boolean }
  ): number[] {
    // 只保留正整数 id（脏值过滤而非报错，避免一批里一个坏 id 拖垮整批），去重后为空则拒绝
    const uniqueIds = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))]
    if (!uniqueIds.length) throw { code: 'INVALID_PARAMS', message: 'bookIds 不能为空' }
    const rows = uniqueIds
      .map((id) => booksRepo.findById(id))
      .filter((row): row is BookRow => Boolean(row))
    if (!rows.length) return []

    // 归属在删行前算好（roots 一次取全）；真正是否写 ignore 要等文件处置之后：
    // 图片文件夹 deleteFile=true 时目录仍在，同样要写 ignore，否则下次扫描必回弹。
    const roots = watchRootsRepo.list()
    const ignoreCandidates = rows
      .map((row) => ({ row, rootId: watchRootIdOf(row, roots) }))
      .filter(
        (item): item is { row: BookRow; rootId: number } =>
          !options?.skipWatchIgnore && item.rootId != null
      )
    booksRepo.removeMany(rows.map((row) => row.id)) // 进度 / 统计随外键级联清理
    for (const row of rows) missingCache.delete(row.id)
    if (deleteFile) {
      for (const row of rows) removeSourceFile(row.file_path)
    }
    const ignoredAt = Date.now()
    for (const { row, rootId } of ignoreCandidates) {
      if (fs.existsSync(row.file_path)) {
        watchRootsRepo.addIgnore(rootId, row.file_path, ignoredAt, row.gallery_id ?? null)
      }
    }
    // 整批删完后作者合集会空出来，一并清掉（否则文库页会留下空合集卡片）
    pruneEmptyAuthorCollections()
    return rows.map((row) => row.id)
  },

  relink(id: number, newPath: string): Book | undefined {
    const real = fs.realpathSync(newPath)
    const stat = fs.statSync(real)
    booksRepo.updatePath(id, real, stat.size)
    return this.getById(id)
  },

  markOpened(id: number): void {
    booksRepo.updateLastOpened(id, Date.now())
  },

  /** 批量移动书至合集；校验合集存在与归属变化，返回无变化时 false */
  moveToCollection(ids: number[], collectionId: number | null): boolean {
    if (!ids.length) return false
    if (collectionId !== null && !collectionsRepo.exists(collectionId)) {
      throw { code: 'FILE_NOT_FOUND', message: 'collection not found' }
    }
    const before = ids.map((id) => booksRepo.findById(id)?.collection_id ?? null)
    const changed = before.some((cid) => cid !== collectionId)
    if (changed) booksRepo.moveToCollection(ids, collectionId)
    return changed
  },
}
