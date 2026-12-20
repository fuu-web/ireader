// ComicInfo.xml 元数据读取（主进程）：CBZ 里常带一份 ComicRack 规范的 xml，
// 含系列名、卷号、作者、简介。有它才能把「一堆文件」变成「一套书」。
// 只用正则做轻量解析，不引 XML 库：字段少、结构扁平，正则足够且零依赖。
// 对应评审报告 H3。

import { openPromise } from 'yauzl'
import { booksRepo } from '../db/repos/booksRepo'

export interface ComicInfo {
  /** 系列名（同一部作品的各卷共用） */
  series: string | null
  /** 卷号（保留字符串：可能是 "1"、"SP"、"1.5"） */
  number: string | null
  /** 卷标题（Series 之外的副标题，如 "第 7 卷 暗黑骑士"） */
  title: string | null
  writer: string | null
  summary: string | null
  /** 页数声明（用于校验，不覆盖磁盘实际页数） */
  pageCount: number | null
  /** 阅读方向声明：YesAndRightToLeft / No = 日漫右开，YesAndLeftToRight = 左开 */
  manga: string | null
}

/** 单字段上限：简介可能有几千字，但不该出现兆级文本（畸形文件防御） */
const MAX_FIELD_LENGTH = 4000
/** 整个 xml 的大小上限 */
const MAX_XML_BYTES = 2 * 1024 * 1024

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 取首个同名标签的文本；支持 CDATA，超长截断 */
function tagText(xml: string, name: string): string | null {
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')
  const match = pattern.exec(xml)
  if (!match) return null
  let value = match[1].trim()
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(value)
  if (cdata) value = cdata[1].trim()
  else value = decodeEntities(value)
  if (!value) return null
  return value.length > MAX_FIELD_LENGTH ? value.slice(0, MAX_FIELD_LENGTH) : value
}

/** 解析 xml 文本（纯函数，便于单测） */
export function parseComicInfo(xml: string): ComicInfo {
  const pageText = tagText(xml, 'PageCount')
  const pageCount = pageText && /^\d+$/.test(pageText) ? Number(pageText) : null
  return {
    series: tagText(xml, 'Series'),
    number: tagText(xml, 'Number'),
    title: tagText(xml, 'Title'),
    writer: tagText(xml, 'Writer'),
    summary: tagText(xml, 'Summary'),
    pageCount,
    manga: tagText(xml, 'Manga'),
  }
}

/**
 * 从 zip 里读 ComicInfo.xml。
 * 找不到、读不出、格式不对一律返回 null——元数据缺失是常态，绝不能影响导入。
 * @param filePath CBZ 文件绝对路径
 */
export async function readComicInfo(filePath: string): Promise<ComicInfo | null> {
  let zipfile: Awaited<ReturnType<typeof openPromise>> | null = null
  try {
    zipfile = await openPromise(filePath, { autoClose: true })
    for await (const entry of zipfile.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue
      const base = entry.fileName.split('/').pop()?.toLowerCase()
      if (base !== 'comicinfo.xml') continue
      if (entry.uncompressedSize > MAX_XML_BYTES) return null
      const stream = await zipfile.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      let total = 0
      for await (const chunk of stream) {
        const buf = chunk as Buffer
        chunks.push(buf)
        total += buf.length
        if (total > MAX_XML_BYTES) break
      }
      return parseComicInfo(Buffer.concat(chunks).toString('utf8'))
    }
    return null
  } catch {
    // 加密条目 / 畸形 zip：当作没有元数据
    return null
  } finally {
    zipfile?.close()
  }
}

/**
 * 老库回填：逐个读缺系列信息的 CBZ 并落库。
 * 每次启动只处理一小批（默认 40 本），几秒内完成且完全不阻塞 UI——
 * 用户在导入时还没有这套字段，不回填的话新功能只对新书生效。
 * @returns 实际补上元数据的本数
 */
export async function backfillComicInfo(limit = 40): Promise<number> {
  const rows = booksRepo.listCbzWithoutSeries(limit)
  let filled = 0
  for (const row of rows) {
    const info = await readComicInfo(row.file_path)
    // 没有 xml 的书保持 null：下次启动会再试一遍，成本只是一次 zip 目录读取
    if (!info || (!info.series && !info.number)) continue
    booksRepo.updateSeries(row.id, info.series, info.number)
    filled += 1
  }
  return filled
}
