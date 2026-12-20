// 导入扫描与格式判定（纯 IO，不依赖 electron / 数据库，可单测）
// 职责：把用户选中的文件/目录展开成「待导入项」，其中图片文件夹漫画（dir）按目录识别

import fs from 'node:fs'
import path from 'node:path'
import type { BookFormat } from '../../shared/types'
import { hasPageImages, isImageFile, resolvePageRoot } from './dirService'
import { readGalleryInfo, type GalleryInfo } from './galleryInfo'
import type { WatchScanResult, WatchSnapshotEntry } from './watchDiff'

/** 受支持的单文件格式扩展名 */
const SUPPORTED_EXTS = ['.pdf', '.epub', '.zip', '.cbz', '.mobi']

/**
 * 按路径派生书格式（.zip/.cbz 归一为 cbz）。
 * 无扩展名或未知扩展名的路径再 stat 一次：目录视为「图片文件夹漫画」（dir），
 * 其余仍按 PDF 兜底，兼容旧数据与异常路径。
 */
export function detectFormat(filePath: string): BookFormat {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.epub') return 'epub'
  if (ext === '.zip' || ext === '.cbz') return 'cbz'
  if (ext === '.mobi') return 'mobi'
  if (ext === '.pdf') return 'pdf'
  try {
    return fs.statSync(filePath).isDirectory() ? 'dir' : 'pdf'
  } catch {
    return 'pdf'
  }
}

/** 一个待导入项：单文件（pdf/epub/cbz/mobi）或图片文件夹（dir） */
export interface ImportCandidate {
  path: string
  format: BookFormat
  /**
   * 画廊格式元数据（目录里有可解析的 info.json 才有）：
   * 书名取 full_title 的中文/日文段，作者用于自动归合集，id 用于去重。
   */
  gallery?: GalleryInfo
}

/**
 * 递归展开文件/文件夹路径为去重后的待导入项。
 *
 * 目录判定规则（图片文件夹漫画）：
 * - 目录里能取到页面图片 → 整个目录即一本漫画，不再向下递归。取图范围见 dirService.resolvePageRoot：
 *   图片直接在目录里，或目录下**只有一个**装图的子目录（`<书名>/1/001.jpg`）都算同一本；
 *   目录里若还有可解析的 info.json，则附带画廊元数据（书名 / 作者 / id）；
 * - 取不到页面图片 → 继续向下递归，于是「一个大文件夹里放着很多本小文件夹漫画」会逐本识别；
 * - 隐藏目录与 __MACOSX 旁车目录跳过，符号链接不跟随（防环）。
 */
export function collectImportCandidates(inputPaths: readonly string[]): ImportCandidate[] {
  const found = new Map<string, ImportCandidate>()

  function walk(p: string) {
    let real: string
    try {
      real = fs.realpathSync(p)
    } catch {
      return // 路径不存在，忽略
    }
    let stat: fs.Stats
    try {
      stat = fs.statSync(real)
    } catch {
      return
    }

    if (stat.isDirectory()) {
      const name = path.basename(real)
      if (name.startsWith('.') || name === '__MACOSX') return
      if (hasPageImages(real)) {
        const gallery = readGalleryInfo(real)
        found.set(real, gallery ? { path: real, format: 'dir', gallery } : { path: real, format: 'dir' })
        return
      }
      for (const entry of fs.readdirSync(real, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue // 防环：跳过符号链接
        walk(path.join(real, entry.name))
      }
      return
    }

    if (stat.isFile() && SUPPORTED_EXTS.includes(path.extname(real).toLowerCase())) {
      found.set(real, { path: real, format: detectFormat(real) })
    }
  }

  for (const p of inputPaths) walk(p)
  return [...found.values()]
}

/** 从一个文件/目录 stat 构造快照项；单文件不支持或 stat 失败返回 null */
async function makeWatchEntry(
  real: string,
  rootId: number
): Promise<{ entry: WatchSnapshotEntry; isDirectory: boolean } | null> {
  let st: fs.BigIntStats
  try {
    st = await fs.promises.stat(real, { bigint: true })
  } catch {
    return null
  }
  const fileKey = st.ino !== 0n ? `${st.dev}:${st.ino}` : null
  const mtimeMs = Number(st.mtimeMs)
  if (st.isDirectory()) {
    const gallery = readGalleryInfo(real)
    // 下载器先写 info.json 再逐张下图：实际图片数还没到 num_pages 就是半截书，
    // 标记 incomplete，调用方先不入库、也不据此删封面重算（否则下载期间反复折腾）
    let incomplete = false
    if (gallery && gallery.numPages > 0) {
      try {
        const pageRoot = resolvePageRoot(real) ?? real
        const names = await fs.promises.readdir(pageRoot)
        incomplete = names.filter(isImageFile).length < gallery.numPages
      } catch {
        incomplete = true
      }
    }
    return {
      entry: {
        path: real,
        format: 'dir',
        galleryId: gallery?.id ?? null,
        fileKey,
        size: Number(st.size),
        mtimeMs,
        isDir: true,
        rootId,
        incomplete,
      },
      isDirectory: true,
    }
  }
  if (!st.isFile()) return null
  const ext = path.extname(real).toLowerCase()
  if (!SUPPORTED_EXTS.includes(ext)) return null
  return {
    entry: {
      path: real,
      format: detectFormat(real),
      galleryId: null,
      fileKey,
      size: Number(st.size),
      mtimeMs,
      isDir: false,
      rootId,
    },
    isDirectory: false,
  }
}

/**
 * 异步扫描一个静默监视目录，得到与 collectImportCandidates 同口径的候选快照。
 * 目录结构与导入扫描一致：能取到页面图片的目录 = 一本图片文件夹漫画，不再下钻；
 * 否则递归子目录；隐藏目录 / __MACOSX 跳过，符号链接不跟随。
 * 根目录本身读不了会 throw（调用方记 last_error 并跳过删除）；子目录读失败标 complete=false。
 */
export async function scanWatchRoot(rootPath: string, rootId: number): Promise<WatchScanResult> {
  const realRoot = await fs.promises.realpath(rootPath)
  const rootStat = await fs.promises.stat(realRoot)
  if (!rootStat.isDirectory()) throw new Error('不是文件夹')

  const entries: WatchSnapshotEntry[] = []
  let complete = true
  let visited = 0

  async function walk(dirPath: string, isRoot: boolean): Promise<void> {
    if (!isRoot) {
      const name = path.basename(dirPath)
      if (name.startsWith('.') || name === '__MACOSX') return
      if (hasPageImages(dirPath)) {
        const made = await makeWatchEntry(dirPath, rootId)
        if (made) entries.push(made.entry)
        return
      }
    }
    let children: fs.Dirent[]
    try {
      children = await fs.promises.readdir(dirPath, { withFileTypes: true })
    } catch {
      complete = false
      return
    }
    for (const child of children) {
      if (child.isSymbolicLink()) continue
      const childPath = path.join(dirPath, child.name)
      if (child.isDirectory()) {
        await walk(childPath, false)
      } else if (child.isFile()) {
        const made = await makeWatchEntry(childPath, rootId)
        if (made) entries.push(made.entry)
      }
      if (++visited % 100 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
  }

  // 根目录自身若就是图片文件夹（理论上不会被登记）也按图片文件夹处理
  if (hasPageImages(realRoot)) {
    const made = await makeWatchEntry(realRoot, rootId)
    if (made) entries.push(made.entry)
    return { entries, complete }
  }
  await walk(realRoot, true)
  return { entries, complete }
}
