// 图片文件头尺寸解析（纯函数，主进程 / 单测共用）
// 目的：只读前若干字节就拿到宽高，避免为「量页型」解码整张图。
// 覆盖工程内实际会出现的四种格式：PNG / JPEG / WebP / GIF（MOBI 图片 record 可能含 GIF）。
// 解析失败一律返回 null，由调用方按「尺寸未知」兜底，绝不抛错阻断整本判定。

export interface ImageSize {
  width: number
  height: number
}

/** JPEG 的 SOF 标记（C0–CF，排除 C4=DHT / C8=JPG / CC=DAC） */
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function isPng(buf: Buffer): boolean {
  return (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  )
}

function isGif(buf: Buffer): boolean {
  return buf.length >= 10 && buf.toString('ascii', 0, 3) === 'GIF'
}

function isJpeg(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8
}

function isWebp(buf: Buffer): boolean {
  return (
    buf.length >= 16 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
  )
}

/** PNG：IHDR 紧跟在 8 字节签名 + 4 字节长度 + 4 字节类型之后 */
function pngSize(buf: Buffer): ImageSize | null {
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

/** GIF：逻辑屏幕宽高，小端 16 位 */
function gifSize(buf: Buffer): ImageSize | null {
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * JPEG：顺序遍历段，遇到 SOF 即取高宽。
 * 段结构 FF + marker + 长度(2, 含长度自身)；无长度的独立标记（SOI/EOI/RSTn/TEM）单独跳过。
 * 头部数据不足时返回 null（调用方会补读更多字节或兜底）。
 */
function jpegSize(buf: Buffer): ImageSize | null {
  let offset = 2
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1
      continue
    }
    let marker = buf[offset + 1]
    // 填充用的连续 0xFF
    while (marker === 0xff && offset + 2 < buf.length) {
      offset += 1
      marker = buf[offset + 1]
    }
    // 无长度字段的标记
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    if (marker === 0xd9) return null
    const segmentLength = buf.readUInt16BE(offset + 2)
    if (JPEG_SOF_MARKERS.has(marker)) {
      // FF Cx | len(2) | precision(1) | height(2) | width(2)
      const height = buf.readUInt16BE(offset + 5)
      const width = buf.readUInt16BE(offset + 7)
      return width > 0 && height > 0 ? { width, height } : null
    }
    if (segmentLength < 2) return null
    offset += 2 + segmentLength
  }
  return null
}

/** WebP：三种子格式的宽高位置各不相同 */
function webpSize(buf: Buffer): ImageSize | null {
  const kind = buf.toString('ascii', 12, 16)
  if (kind === 'VP8X') {
    // 扩展格式：24 位小端画布宽-1 / 高-1
    if (buf.length < 30) return null
    const width = buf.readUIntLE(24, 3) + 1
    const height = buf.readUIntLE(27, 3) + 1
    return { width, height }
  }
  if (kind === 'VP8 ') {
    // 有损：帧头 3 字节 + 起始码 9D 01 2A，随后 14 位宽 / 14 位高
    if (buf.length < 30) return null
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null
    const width = buf.readUInt16LE(26) & 0x3fff
    const height = buf.readUInt16LE(28) & 0x3fff
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (kind === 'VP8L') {
    // 无损：0x2F 签名后 14 位宽-1 / 14 位高-1，跨字节打包
    if (buf.length < 25 || buf[20] !== 0x2f) return null
    const bits = buf.readUInt32LE(21)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}

/** 从头部字节解析图片宽高；无法识别或数据不足返回 null */
export function readImageSize(buf: Buffer): ImageSize | null {
  if (buf.length < 16) return null
  try {
    if (isPng(buf)) return pngSize(buf)
    if (isWebp(buf)) return webpSize(buf)
    if (isJpeg(buf)) return jpegSize(buf)
    if (isGif(buf)) return gifSize(buf)
  } catch {
    // 越界读取只可能是数据不足，按未知处理
    return null
  }
  return null
}

/** 宽高 → 高宽比（保留三位小数）；宽为 0 返回 0（表示未知） */
export function toAspectRatio(size: ImageSize | null): number {
  if (!size || size.width <= 0 || size.height <= 0) return 0
  return Math.round((size.height / size.width) * 1000) / 1000
}
