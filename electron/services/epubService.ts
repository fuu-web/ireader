// EPUB 逐页图片服务（主进程）：把「一页图」供给渲染层
// 两种口径：
//   ① paged（图片逐页书，由 epubPageMap 判定）= 虚拟页表的第 page 项，一页 = 一张图；
//   ② 文字型兜底（旧行为）= spine 序号 + 1，取该 XHTML 里的第一张图。
// 与 cbzService 同构（只依赖 node 标准库 + yauzl，可单测）：按需解压单页，
// 不把整本塞进内存——漫画 EPUB 单本可达 170MB，整本加载会拖垮首页。
// 对应设计文档 specs/20261105-合集继续阅读栏3D硬皮书设计方案.md §4.1 / §5.3、
// specs/20261117-第二批UI与阅读体验优化-架构设计.md §1.4.2

import { pageMapOf, readMappedPage } from './epubPageMap'
import {
  collectEntries,
  contentTypeOf,
  decodeXmlText,
  dirOf,
  entryOf,
  normalizeZipPath,
  openZip,
  readEntryData,
  readEntryText,
  spineOf,
} from './epubArchive'

// zip / OPF 底层工具对外仍挂在 epubService 名下（既有调用方与单测按此路径引用）
export {
  collectEntries,
  contentTypeOf,
  decodeXmlText,
  dirOf,
  entryOf,
  normalizeZipPath,
  parseSpineDocumentPaths,
  readEntryData,
  readEntryText,
  spineOf,
} from './epubArchive'

/**
 * 从单页 XHTML 里取图片引用（纯函数，不引 DOM 解析器）：
 * 优先 `<img src>`，其次 SVG `<image href / xlink:href>`。
 * `data:` 内联图不处理——调用方按「无图」返回 404，交由渲染层回落封面。
 */
export function extractPageImageRef(html: string): string | null {
  const imgTag = /<img\b[^>]*>/i.exec(html)
  if (imgTag) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(imgTag[0])
    if (src) return decodeXmlText(src[1]).trim()
  }
  const svgTag = /<image\b[^>]*>/i.exec(html)
  if (svgTag) {
    const href = /(?:xlink:href|\bhref)\s*=\s*["']([^"']+)["']/i.exec(svgTag[0])
    if (href) return decodeXmlText(href[1]).trim()
  }
  return null
}

/**
 * 读取单页图片。
 * paged 书：page = 虚拟页号（全表扁平索引 + 1），直接读该页的图片条目；
 * 文字型书：page = spine 索引 + 1（与阅读器 progress.page 同口径），取该文档首图。
 * 越界 / 该页无图 / 条目缺失一律返回 null，由协议层转 404。
 */
export async function readPage(
  filePath: string,
  page: number
): Promise<{ data: Buffer; contentType: string } | null> {
  if (!Number.isInteger(page) || page < 1) return null

  // 页表命中缓存时只是一次 stat，不会重复解包；未命中才建表（首开约 20–40ms）
  const map = await pageMapOf(filePath)
  if (map.paged) return readMappedPage(filePath, map, page)

  const zipfile = await openZip(filePath)
  try {
    const entries = await collectEntries(zipfile)
    const documents = await spineOf(filePath, entries, zipfile)
    const docName = documents[page - 1]
    if (!docName) return null

    const docEntry = entryOf(entries, docName)
    if (!docEntry) return null
    const html = await readEntryText(zipfile, docEntry)

    const ref = extractPageImageRef(html)
    // 内联 data: 图不在压缩包里，按无图处理
    if (!ref || ref.startsWith('data:') || /^[a-z][a-z0-9+.-]*:/i.test(ref)) return null

    const imageName = normalizeZipPath(dirOf(docName), ref)
    const imageEntry = entryOf(entries, imageName)
    if (!imageEntry) return null

    return {
      data: await readEntryData(zipfile, imageEntry),
      contentType: contentTypeOf(imageName),
    }
  } finally {
    zipfile.close()
  }
}

/**
 * 统计 spine 里可展示的文档数（调试/测试用）。
 * 注意：图片逐页书的「真实页数」是页表长度（见 pageMapOf），本函数保留旧口径
 * 以维持既有诊断与单测语义，读者实际页数取 ReaderOpenResult.numPages。
 */
export async function countPages(filePath: string): Promise<number> {
  const zipfile = await openZip(filePath)
  try {
    const entries = await collectEntries(zipfile)
    const documents = await spineOf(filePath, entries, zipfile)
    return documents.filter(Boolean).length
  } finally {
    zipfile.close()
  }
}
