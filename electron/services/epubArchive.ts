// EPUB 归档层（主进程底层复用）：zip 条目读取 + container/OPF/spine 结构解析
// epubService（逐页供给）与 epubPageMap（虚拟页表）共用同一份实现，避免两处各抄一遍。
// 只依赖 node 标准库 + yauzl，可单测；不 import 任何上层服务（因此不构成循环依赖）。
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.4.2 / §3.2

import fs from 'node:fs'
import path from 'node:path'
import { openPromise, type Entry, type ZipFile } from 'yauzl'

/** 已解析的 spine 表（按阅读顺序，元素为 zip 内完整路径；非 XHTML 项为空串占位） */
export interface EpubSpine {
  mtimeMs: number
  size: number
  documents: string[]
}

/** OPF 解析结果缓存上限：首页侧栏一次只看一本书，8 本足够来回切换 */
const MAX_SPINE_CACHE = 8
const spineCache = new Map<string, EpubSpine>()

/** 图片扩展名 → MIME 类型 */
export function contentTypeOf(name: string): string {
  const ext = path.extname(name).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  return 'image/jpeg'
}

/** 目录部分（无斜杠返回空串） */
export function dirOf(name: string): string {
  const i = name.lastIndexOf('/')
  return i < 0 ? '' : name.slice(0, i)
}

/** 还原 OPF / XHTML 里被转义的字符，避免带 & 的书名或图片名无法定位条目 */
export function decodeXmlText(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * 把 XHTML 里的相对引用解析为 zip 内路径（纯函数）：
 * 处理 `../` 与 `./`，并做 URL 解码（条目名可能是中文或带空格）。
 */
export function normalizeZipPath(baseDir: string, href: string): string {
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const segment of href.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') parts.pop()
    else parts.push(segment)
  }
  return decodeURIComponentSafe(parts.join('/'))
}

/**
 * spine 项是否可当作页面文档（纯函数）：优先看 media-type，缺失时退回扩展名。
 * 音频 / 字体 / 图片等非文档项不能当 XHTML 读，但位置必须保留——否则
 * 后面的页码会整体前移，与阅读器的 spine 索引错位。
 */
function isPageDocument(href: string, mediaType: string | undefined): boolean {
  if (mediaType) return /(?:xhtml|html|svg)/i.test(mediaType)
  return /\.(?:xhtml|html?|svg)$/i.test(href)
}

/**
 * 解析 OPF，得到按 spine 顺序排列的 XHTML 路径（纯函数）。
 * 非 XHTML 项保留空串占位，保证下标与阅读器的 spine 索引严格一一对应。
 */
export function parseSpineDocumentPaths(opf: string, opfDir: string): string[] {
  const manifest = new Map<string, string>()
  for (const match of opf.matchAll(/<item\b[^>]*>/gi)) {
    const tag = match[0]
    const id = /(?:^|\s)id\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    const href = /(?:^|\s)href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (!id || !href) continue
    const mediaType = /(?:^|\s)media-type\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    if (isPageDocument(href, mediaType)) manifest.set(id, decodeXmlText(href))
  }
  const documents: string[] = []
  for (const match of opf.matchAll(/<itemref\b[^>]*>/gi)) {
    const idref = /(?:^|\s)idref\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1]
    const href = idref ? manifest.get(idref) : undefined
    documents.push(href ? normalizeZipPath(opfDir, href) : '')
  }
  return documents
}

/** 收集中央目录（跳过加密条目：zipcrypto/AES 无法解压） */
export async function collectEntries(zipfile: ZipFile): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>()
  for await (const entry of zipfile.eachEntry()) {
    if ((entry.generalPurposeBitFlag & 0x1) === 0) entries.set(entry.fileName, entry)
  }
  return entries
}

export async function readEntryData(zipfile: ZipFile, entry: Entry): Promise<Buffer> {
  const stream = await zipfile.openReadStreamPromise(entry)
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/**
 * 只读条目前 maxBytes 字节（量页型用）：够解析图片头就立即销毁解压流。
 * 与 readEntryData 的区别在于「不解压整张图」，一本 500 页的书能省下几十 MB 的解压开销。
 */
export async function readEntryHead(
  zipfile: ZipFile,
  entry: Entry,
  maxBytes: number
): Promise<Buffer> {
  if (entry.uncompressedSize > 0 && entry.uncompressedSize < 16) return Buffer.alloc(0)
  let stream: NodeJS.ReadableStream | null = null
  try {
    stream = await zipfile.openReadStreamPromise(entry)
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of stream) {
      const buf = chunk as Buffer
      chunks.push(buf)
      total += buf.length
      if (total >= maxBytes) break
    }
    return Buffer.concat(chunks)
  } finally {
    const closable = stream as (NodeJS.ReadableStream & { destroy?: () => void }) | null
    closable?.destroy?.()
  }
}

export async function readEntryText(zipfile: ZipFile, entry: Entry): Promise<string> {
  return (await readEntryData(zipfile, entry)).toString('utf8')
}

/** 取书内条目：先按原名，再试 URL 解码后的名字（OPF 里可能未编码） */
export function entryOf(entries: Map<string, Entry>, name: string): Entry | undefined {
  return entries.get(name) ?? entries.get(decodeURIComponentSafe(name))
}

function rememberSpine(filePath: string, spine: EpubSpine): void {
  spineCache.delete(filePath)
  spineCache.set(filePath, spine)
  while (spineCache.size > MAX_SPINE_CACHE) {
    const oldest = spineCache.keys().next().value
    if (oldest === undefined) break
    spineCache.delete(oldest)
  }
}

/** 书文件指纹（mtime + size）：取不到（文件已删）时返回 null，调用方按「不缓存」处理 */
export async function statOf(
  filePath: string
): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const s = await fs.promises.stat(filePath)
    return { mtimeMs: s.mtimeMs, size: s.size }
  } catch {
    return null
  }
}

/**
 * 解析（并缓存）spine 表：container.xml → OPF → itemref 顺序。
 * 以 mtime + size 判缓存新鲜度，书文件被替换后自动重解析。
 */
export async function spineOf(
  filePath: string,
  entries: Map<string, Entry>,
  zipfile: ZipFile
): Promise<string[]> {
  const stat = await statOf(filePath)
  const cached = spineCache.get(filePath)
  if (cached && stat && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.documents
  }

  const containerEntry = entries.get('META-INF/container.xml')
  const container = containerEntry ? await readEntryText(zipfile, containerEntry) : ''
  const opfPath = /full-path\s*=\s*["']([^"']+)["']/i.exec(container)?.[1]
  const opfName = opfPath ? normalizeZipPath('', decodeXmlText(opfPath)) : ''
  const opfEntry = opfName ? entryOf(entries, opfName) : undefined
  const opf = opfEntry ? await readEntryText(zipfile, opfEntry) : ''
  const documents = opf ? parseSpineDocumentPaths(opf, dirOf(opfName)) : []

  if (stat) rememberSpine(filePath, { ...stat, documents })
  return documents
}

/** 打开 zip（autoClose: false：调用方自行 close，便于内部多次读条目） */
export function openZip(filePath: string): Promise<ZipFile> {
  return openPromise(filePath, { autoClose: false })
}
