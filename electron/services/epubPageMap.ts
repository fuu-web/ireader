// EPUB 虚拟页表（主进程）：把「一文档多图」的图片型 EPUB 扁平化成「一页 = 一张图」
// 供 ireader://epubpage/{id}/{page} 按虚拟页号直接取图，渲染层走与 CBZ 同构的 canvas 逐页管线。
// 判定规则（启发式，双条件 OR 提高召回）：
//   imageOnlyDocs / sample ≥ 0.6   或   (maxImgsPerDoc ≥ 8 且 totalImgs ≥ 20)
// 对应设计文档 specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.4.2 / §3.2

import type { EpubPageMapInfo } from '../../shared/types'
import type { Entry, ZipFile } from 'yauzl'
import {
  collectEntries,
  contentTypeOf,
  decodeXmlText,
  dirOf,
  entryOf,
  normalizeZipPath,
  openZip,
  readEntryData,
  readEntryHead,
  readEntryText,
  spineOf,
  statOf,
} from './epubArchive'
import { readImageSize, type ImageSize } from './imageHeader'
import { HEAD_WINDOWS, YIELD_EVERY, yieldToEventLoop } from './pageAspectIo'

/** 判定抽样的最大篇数（与架构文档 §6 常量表一致，单测引用） */
export const EPUB_PAGED_SAMPLE = 8

/** 页表缓存上限：与 spine 缓存同量级，一本一页表，8 本足够来回切换 */
const MAX_PAGE_MAP_CACHE = 8

/** 「image-only 文档」的正文长度上限：正文短于此值且有图 ⇒ 视为漫画页（前情提要等文字页被排除） */
const IMAGE_ONLY_TEXT_LIMIT = 200

/** 一条虚拟页：正文文档 + 该文档内某张图在 zip 内的完整路径 */
export interface EpubPageRef {
  docPath: string
  imagePath: string
}

export interface EpubPageMap {
  mtimeMs: number
  size: number
  /** true = 图片逐页书（页 = 图）；false = 文字型（走 epub.js / 旧的 spine 首图口径） */
  paged: boolean
  /** spine 文档数（含无图的文字文档，诊断用） */
  docCount: number
  /** 扁平化后的虚拟页表（paged=false 时为空） */
  pages: EpubPageRef[]
}

/** 判定所需的统计量（纯函数入参，便于单测直接构造） */
export interface PagedStats {
  docCount: number
  /** 实际抽样篇数 = min(EPUB_PAGED_SAMPLE, docCount) */
  sample: number
  /** 有图且去标签正文 < IMAGE_ONLY_TEXT_LIMIT 的文档数 */
  imageOnlyDocs: number
  /** 单篇最多图数 */
  maxImgsPerDoc: number
  /** 抽样范围内的图总数 */
  totalImgs: number
}

const pageMapCache = new Map<string, EpubPageMap>()

/**
 * 从 XHTML 抽出全部图片引用（按文档顺序，纯函数）：
 * `<img src>` 与 SVG `<image href|xlink:href>` 都收；
 * `data:` 内联图、`http(s):` 等外部协议、`#fragment` 锚点一律跳过（它们不在压缩包里）。
 *
 * 同一篇里重复引用同一张图只记一次：Kindle/MOBI 转出来的 EPUB（如《镖人》第 1 卷）
 * 会把整页图再以「放大镜目标」的形式重复引用 4~5 次，不去重会让页表膨胀 5 倍、同一页连读数次。
 */
export function extractImageRefs(html: string): string[] {
  const refs: string[] = []
  const seen = new Set<string>()
  for (const match of html.matchAll(/<(img|image)\b[^>]*>/gi)) {
    const tag = match[0]
    const isImg = match[1].toLowerCase() === 'img'
    const attr = isImg
      ? /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)
      : /(?:xlink:href|\bhref)\s*=\s*["']([^"']+)["']/i.exec(tag)
    const raw = attr?.[1]
    if (!raw) continue
    const value = decodeXmlText(raw).trim()
    if (!value || value.startsWith('#')) continue
    // 任何带协议前缀的引用（data: / http: / https: / file: …）都不是包内条目
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) continue
    // 协议相对地址（//cdn.example.com/a.jpg）同样是外部资源
    if (value.startsWith('//')) continue
    if (seen.has(value)) continue
    seen.add(value)
    refs.push(value)
  }
  return refs
}

/** 去掉标签后的正文长度（纯函数）：head / script / style 整段丢弃，实体解码后按字符数计 */
export function bodyTextLength(html: string): number {
  const stripped = html
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
  return decodeXmlText(stripped).replace(/\s+/g, ' ').trim().length
}

/**
 * 判定是否为图片逐页书（纯函数）。
 * 抽样失败（读不出条目）的文档不计入 imageOnlyDocs（按非图片页计），因此不会把坏书误判成 paged。
 */
export function decidePaged(stats: PagedStats): boolean {
  const ratio = stats.sample > 0 ? stats.imageOnlyDocs / stats.sample : 0
  if (ratio >= 0.6) return true
  return stats.maxImgsPerDoc >= 8 && stats.totalImgs >= 20
}

function rememberPageMap(filePath: string, map: EpubPageMap): void {
  pageMapCache.delete(filePath)
  pageMapCache.set(filePath, map)
  while (pageMapCache.size > MAX_PAGE_MAP_CACHE) {
    const oldest = pageMapCache.keys().next().value
    if (oldest === undefined) break
    pageMapCache.delete(oldest)
  }
}

/** 清空页表缓存（测试与换库场景） */
export function clearPageMapCache(): void {
  pageMapCache.clear()
}

/**
 * 解析（并缓存）虚拟页表：container → OPF → spine → 抽样判定 → 全表扁平化。
 * 以 mtime + size 判缓存新鲜度；命中缓存时只付一次 stat，不解包。
 */
export async function pageMapOf(filePath: string): Promise<EpubPageMap> {
  const stat = await statOf(filePath)
  const cached = pageMapCache.get(filePath)
  if (cached && stat && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached
  }

  const empty: EpubPageMap = {
    mtimeMs: stat?.mtimeMs ?? 0,
    size: stat?.size ?? 0,
    paged: false,
    docCount: 0,
    pages: [],
  }

  // 文件已删 / 不可读：返回空页表而不是抛错（协议层据此转 404，不炸整个渲染请求）
  const zipfile = await openZip(filePath).catch((e: unknown) => {
    if (isEnoent(e)) return null
    throw e
  })
  if (!zipfile) return empty
  // 收窄后的局部常量：下面的 infoOf 是嵌套函数，闭包里用外层已收窄的变量 TS 不认
  const zip: ZipFile = zipfile

  try {
    const entries = await collectEntries(zip)
    const documents = await spineOf(filePath, entries, zip)
    const docPaths = documents.filter(Boolean)

    /** 同一轮解析内的文档缓存：抽样读过的文档在扁平化阶段不再重复解压 */
    const infoCache = new Map<string, { refs: string[]; textLength: number } | null>()
    async function infoOf(docPath: string): Promise<{ refs: string[]; textLength: number } | null> {
      const hit = infoCache.get(docPath)
      if (hit !== undefined) return hit
      const entry = entryOf(entries, docPath)
      if (!entry) {
        infoCache.set(docPath, null)
        return null
      }
      const html = await readEntryText(zip, entry)
      const info = { refs: extractImageRefs(html), textLength: bodyTextLength(html) }
      infoCache.set(docPath, info)
      return info
    }

    const sample = Math.min(EPUB_PAGED_SAMPLE, docPaths.length)
    let imageOnlyDocs = 0
    let maxImgsPerDoc = 0
    let totalImgs = 0
    for (const docPath of docPaths.slice(0, sample)) {
      const info = await infoOf(docPath)
      // 读不出（条目缺失 / 解压失败）按非图片页计，不让坏书被判定成 paged
      if (!info) continue
      const imgs = info.refs.length
      if (imgs === 0) continue
      totalImgs += imgs
      if (imgs > maxImgsPerDoc) maxImgsPerDoc = imgs
      if (info.textLength < IMAGE_ONLY_TEXT_LIMIT) imageOnlyDocs++
    }

    const paged = decidePaged({
      docCount: docPaths.length,
      sample,
      imageOnlyDocs,
      maxImgsPerDoc,
      totalImgs,
    })

    const pages: EpubPageRef[] = []
    if (paged) {
      for (const docPath of docPaths) {
        const info = await infoOf(docPath)
        if (!info || info.refs.length === 0) continue // 纯文字文档贡献 0 页
        for (const ref of info.refs) {
          pages.push({ docPath, imagePath: normalizeZipPath(dirOf(docPath), ref) })
        }
      }
    }

    const map: EpubPageMap = {
      mtimeMs: stat?.mtimeMs ?? 0,
      size: stat?.size ?? 0,
      paged,
      docCount: docPaths.length,
      pages,
    }
    if (paged && pages.length === 0) {
      // 判定为 paged 却一张图都没解析出来（条目全缺失）：退回文字型，避免渲染层拿到 0 页
      map.paged = false
    }
    if (stat) rememberPageMap(filePath, map)
    return map
  } finally {
    zip.close()
  }
}

/** 是否「文件不存在」类错误（yauzl / fs 都以 code: 'ENOENT' 表达） */
function isEnoent(e: unknown): boolean {
  return Boolean(e && typeof e === 'object' && (e as { code?: string }).code === 'ENOENT')
}

/** reader:epubInfo 的业务结果（薄封装，供 IPC 层直接用） */
export async function epubPageMapInfoOf(filePath: string): Promise<EpubPageMapInfo> {
  const map = await pageMapOf(filePath)
  return { paged: map.paged, pageCount: map.paged ? map.pages.length : 0, docCount: map.docCount }
}

/**
 * 读页表里的第 page 页图片（page 1 基）。越界 / 条目缺失返回 null，由协议层转 404。
 * 只在 paged=true 时使用；文字型仍走 epubService 的 spine 首图口径。
 */
export async function readMappedPage(
  filePath: string,
  map: EpubPageMap,
  page: number
): Promise<{ data: Buffer; contentType: string } | null> {
  if (!Number.isInteger(page) || page < 1 || page > map.pages.length) return null
  const ref = map.pages[page - 1]

  const zipfile = await openZip(filePath)
  try {
    const entries = await collectEntries(zipfile)
    const imageEntry = entryOf(entries, ref.imagePath)
    if (!imageEntry) return null
    return {
      data: await readEntryData(zipfile, imageEntry),
      contentType: contentTypeOf(ref.imagePath),
    }
  } finally {
    zipfile.close()
  }
}

/**
 * 批量读虚拟页表中每页图片的宽高（量页型用）。
 * 一次打开 zip + 一次收集中央目录，逐条目按分级窗口只读头部；缺条目或读失败的页占位 null。
 * 与 CBZ 同口径（HEAD_WINDOWS / YIELD_EVERY）：固定 128KB 且不让出事件循环的旧写法
 * 会在几百页的书上独占主进程（评审报告 A3）。
 * 文字型 EPUB（paged=false）没有虚拟页表，返回空数组——它走 epub.js，不参与页型判定。
 */
export async function readImageSizes(filePath: string): Promise<Array<ImageSize | null>> {
  const map = await pageMapOf(filePath)
  if (!map.paged || map.pages.length === 0) return []
  const zipfile = await openZip(filePath)
  try {
    const entries = await collectEntries(zipfile)
    const sizes: Array<ImageSize | null> = []
    for (let index = 0; index < map.pages.length; index++) {
      sizes.push(await readMappedHeadSize(zipfile, entries, map.pages[index].imagePath))
      if ((index + 1) % YIELD_EVERY === 0) await yieldToEventLoop()
    }
    return sizes
  } finally {
    zipfile.close()
  }
}

/** 单条目分级读头：解不出宽高就放大窗口，读到条目末尾即放弃 */
async function readMappedHeadSize(
  zipfile: ZipFile,
  entries: Map<string, Entry>,
  imagePath: string
): Promise<ImageSize | null> {
  const entry = entryOf(entries, imagePath)
  if (!entry) return null
  const fullSize = entry.uncompressedSize > 0 ? entry.uncompressedSize : 0
  for (const window of HEAD_WINDOWS) {
    const limit = window === 0 ? fullSize || 1 : Math.min(window, fullSize || window)
    try {
      const head = await readEntryHead(zipfile, entry, limit)
      const size = readImageSize(head)
      if (size) return size
      if (window === 0 || head.length < limit) return null
    } catch {
      return null
    }
  }
  return null
}
