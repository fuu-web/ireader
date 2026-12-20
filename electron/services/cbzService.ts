// CBZ/ZIP 漫画服务（主进程）：条目枚举过滤、阅读顺序排序、单页解压读取
// 对应设计文档《CBZ漫画格式支持设计方案》§4.1 / §4.4 / §7.1
// 仅依赖 node 标准库与 yauzl（不 import electron），保证 vitest 下可直接单测

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { openPromise, type Entry, type ZipFile } from 'yauzl'
import { readImageSize, type ImageSize } from './imageHeader'
import {
  HEAD_WINDOWS,
  YIELD_EVERY,
  createBlockReader,
  yieldToEventLoop,
  type BlockReader,
} from './pageAspectIo'

/** 可识别的图片扩展名（小写） */
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

/** 是否为图片条目：排除目录条目、__MACOSX 旁车目录、隐藏文件与非图片扩展名 */
export function isImageEntry(entryName: string): boolean {
  if (entryName.endsWith('/')) return false
  const segments = entryName.split('/')
  if (segments.includes('__MACOSX')) return false
  const base = segments[segments.length - 1]
  if (base.startsWith('.')) return false
  return IMAGE_EXTS.has(path.extname(base).toLowerCase())
}

/** 条目名比较：字典序 + 数字段按数值排序（兼容零填充 001 与非零填充 1/2/10） */
function compareEntryNames(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}

/** 过滤图片条目并按阅读顺序排序 */
export function sortImageEntries(entryNames: string[]): string[] {
  return entryNames.filter(isImageEntry).sort(compareEntryNames)
}

/**
 * 打开压缩包并读出中央目录中的全部条目。
 * 显式 autoClose: false —— 遍历结束后仍需保持打开以按需解压单页；调用方负责 close。
 * 加密条目（zipcrypto/AES）无法解压，在读取阶段整体剔除。
 */
async function openAndListEntries(filePath: string): Promise<{ zipfile: ZipFile; entries: Entry[] }> {
  const zipfile = await openPromise(filePath, { autoClose: false })
  try {
    const entries: Entry[] = []
    for await (const entry of zipfile.eachEntry()) {
      if ((entry.generalPurposeBitFlag & 0x1) === 0) entries.push(entry)
    }
    return { zipfile, entries }
  } catch (error) {
    zipfile.close()
    throw error
  }
}

/** 图片条目（条目名 + 原始 zip 条目） */
interface ZipImage {
  name: string
  entry: Entry
}

/** 从条目清单中挑出图片并按阅读顺序排列 */
function pickImages(entries: Entry[]): ZipImage[] {
  return entries
    .filter((entry) => isImageEntry(entry.fileName))
    .map((entry) => ({ name: entry.fileName, entry }))
    .sort((a, b) => compareEntryNames(a.name, b.name))
}

/** 列出压缩包内按阅读顺序排列的全部图片条目名（可能为空数组） */
export async function listImageEntries(filePath: string): Promise<string[]> {
  const { zipfile, entries } = await openAndListEntries(filePath)
  try {
    return pickImages(entries).map((image) => image.name)
  } finally {
    zipfile.close()
  }
}

/** 统计可读图片页数（导入建档与封面队列用） */
export async function countPages(filePath: string): Promise<number> {
  const { zipfile, entries } = await openAndListEntries(filePath)
  try {
    return pickImages(entries).length
  } finally {
    zipfile.close()
  }
}

/** 读取单页图片数据：page 从 1 起；越界返回 null（协议层转 404） */
export async function readPage(
  filePath: string,
  page: number
): Promise<{ data: Buffer<ArrayBuffer>; contentType: string } | null> {
  if (!Number.isInteger(page) || page < 1) return null
  const { zipfile, entries } = await openAndListEntries(filePath)
  try {
    const target = pickImages(entries)[page - 1]
    if (!target) return null
    const stream = await zipfile.openReadStreamPromise(target.entry)
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    return { data: Buffer.concat(chunks), contentType: contentTypeOf(target.name) }
  } finally {
    zipfile.close()
  }
}

/** 按扩展名映射图片 MIME 类型（仅覆盖受支持扩展名） */
function contentTypeOf(name: string): string {
  const ext = path.extname(name).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  return 'image/jpeg'
}

/**
 * 批量读每页图片宽高（量页型用）。
 * 主路径：借 yauzl 读中央目录 → 关闭 → 按条目偏移自行 fs.read + inflateRaw。
 * 逐页 openReadStream 的开销在「建流 + 拆流」上（400 页实测 900ms 以上），
 * 直读只要一读一解，实测 213ms。
 * ZIP64 条目（大小写成哨兵值 0xFFFFFFFF）无法按偏移直接算长度，整本回退到流式读取：
 * 罕见路径慢一点，好过静默算出错的尺寸。
 */
export async function readImageSizes(filePath: string): Promise<Array<ImageSize | null>> {
  const { zipfile, entries } = await openAndListEntries(filePath)
  let images: ZipImage[]
  try {
    images = pickImages(entries)
  } catch (error) {
    zipfile.close()
    throw error
  }

  if (images.some(needsStreamFallback)) {
    try {
      return await readSizesViaStream(zipfile, images)
    } finally {
      zipfile.close()
    }
  }
  zipfile.close()

  const handle = await fs.promises.open(filePath, 'r')
  try {
    const reader = createBlockReader(handle, (await handle.stat()).size)
    const sizes: Array<ImageSize | null> = []
    for (let index = 0; index < images.length; index++) {
      sizes.push(await readEntryHeadFast(reader, images[index].entry))
      // 整本量尺寸期间主进程不能被独占：用户此时翻页取图，会明显卡在队列里
      if ((index + 1) % YIELD_EVERY === 0) await yieldToEventLoop()
    }
    return sizes
  } finally {
    await handle.close()
  }
}

/** ZIP64 哨兵：条目尺寸或偏移写成 0xFFFFFFFF 时，真实值在 extra field 里，不能按偏移直读 */
const ZIP64_SENTINEL = 0xffffffff

function needsStreamFallback(image: ZipImage): boolean {
  const entry = image.entry
  return (
    entry.compressedSize === ZIP64_SENTINEL ||
    entry.relativeOffsetOfLocalHeader === ZIP64_SENTINEL
  )
}

/** ZIP64 回退路径：仍走 yauzl 的解压流，分级窗口 + 定期让出事件循环 */
async function readSizesViaStream(
  zipfile: ZipFile,
  images: ZipImage[]
): Promise<Array<ImageSize | null>> {
  const sizes: Array<ImageSize | null> = []
  for (let index = 0; index < images.length; index++) {
    sizes.push(await readEntryHeadByStream(zipfile, images[index].entry))
    if ((index + 1) % YIELD_EVERY === 0) await yieldToEventLoop()
  }
  return sizes
}

async function readEntryHeadByStream(
  zipfile: ZipFile,
  entry: Entry
): Promise<ImageSize | null> {
  for (const window of HEAD_WINDOWS) {
    let stream: NodeJS.ReadableStream | null = null
    try {
      stream = await zipfile.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      let total = 0
      for await (const chunk of stream) {
        const buf = chunk as Buffer
        chunks.push(buf)
        total += buf.length
        if (window > 0 && total >= window) break
      }
      const head = Buffer.concat(chunks)
      const size = readImageSize(head)
      if (size) return size
      // 已读到条目末尾仍解不出，放大窗口无意义
      if (window === 0 || head.length < window) return null
    } catch {
      return null
    } finally {
      const closable = stream as (NodeJS.ReadableStream & { destroy?: () => void }) | null
      closable?.destroy?.()
    }
  }
  return null
}

/** zip 本地文件头固定长度 */
const LOCAL_HEADER_BYTES = 30

/**
 * 直接按条目偏移读前若干字节并解出宽高。
 * STORE 直接取；DEFLATE 用 Z_SYNC_FLUSH 解「被截断的压缩流」——它会返回已解出的部分而不报错，
 * 正是「只要文件头」需要的语义。
 */
async function readEntryHeadFast(
  reader: BlockReader,
  entry: Entry
): Promise<ImageSize | null> {
  const base = entry.relativeOffsetOfLocalHeader
  if (!Number.isFinite(base) || base < 0) return null
  const header = await reader.readAt(base, LOCAL_HEADER_BYTES)
  if (header.length < LOCAL_HEADER_BYTES) return null
  const nameLength = header.readUInt16LE(26)
  const extraLength = header.readUInt16LE(28)
  const dataStart = base + LOCAL_HEADER_BYTES + nameLength + extraLength
  const compressedSize = entry.compressedSize
  const method = entry.compressionMethod

  for (const window of HEAD_WINDOWS) {
    const available = compressedSize > 0 ? compressedSize : window
    const want = window === 0 ? available : Math.min(window, available)
    if (want <= 0) return null
    const raw = await reader.readAt(dataStart, want)
    if (raw.length === 0) return null

    let head: Buffer
    if (method === 0) {
      head = raw
    } else if (method === 8) {
      try {
        head = zlib.inflateRawSync(raw, { finishFlush: zlib.constants.Z_SYNC_FLUSH })
      } catch {
        return null
      }
    } else {
      // 其他压缩方法（bzip2/lzma 等）罕见，交给上层按未知处理
      return null
    }

    const size = readImageSize(head)
    if (size) return size
    // 已读到条目末尾仍解析不出，放大窗口也无意义
    if (window === 0 || raw.length < want) return null
  }
  return null
}

