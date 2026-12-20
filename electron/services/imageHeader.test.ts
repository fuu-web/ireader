// 图片文件头解析单测：每个格式用最小合法头构造，验证「不解码整图也能拿到宽高」
// 这类解析的失败模式是「静默返回 null」，所以边界（截断、填充字节、特殊标记）都要覆盖。

import { describe, expect, it } from 'vitest'
import { readImageSize, toAspectRatio } from './imageHeader'

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function gif(width: number, height: number): Buffer {
  const buf = Buffer.alloc(16)
  buf.write('GIF89a', 0, 'ascii')
  buf.writeUInt16LE(width, 6)
  buf.writeUInt16LE(height, 8)
  return buf
}

function jpeg(width: number, height: number, appSegments = 0): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  for (let i = 0; i < appSegments; i++) {
    const app = Buffer.alloc(18)
    app.writeUInt16BE(0xffe1, 0)
    app.writeUInt16BE(16, 2) // 段长含自身 2 字节，故负载 14 字节
    parts.push(app)
  }
  const sof = Buffer.alloc(11)
  sof.writeUInt16BE(0xffc0, 0)
  sof.writeUInt16BE(0x0011, 2)
  sof[4] = 8
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  parts.push(sof)
  // 真实文件在 SOF 之后还有 SOS/扫描数据，补齐长度以免落到「头太短」分支
  parts.push(Buffer.alloc(32))
  return Buffer.concat(parts)
}

function webpVp8x(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUIntLE(width - 1, 24, 3)
  buf.writeUIntLE(height - 1, 27, 3)
  return buf
}

function webpVp8l(width: number, height: number): Buffer {
  const buf = Buffer.alloc(25)
  buf.write('RIFF', 0, 'ascii')
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8L', 12, 'ascii')
  buf[20] = 0x2f
  buf.writeUInt32LE(((height - 1) << 14) | (width - 1), 21)
  return buf
}

function webpVp8(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8 ', 12, 'ascii')
  buf[23] = 0x9d
  buf[24] = 0x01
  buf[25] = 0x2a
  buf.writeUInt16LE(width, 26)
  buf.writeUInt16LE(height, 28)
  return buf
}

describe('readImageSize', () => {
  it('解析 PNG 的 IHDR', () => {
    expect(readImageSize(png(800, 1200))).toEqual({ width: 800, height: 1200 })
  })

  it('解析 GIF 的逻辑屏幕尺寸', () => {
    expect(readImageSize(gif(640, 480))).toEqual({ width: 640, height: 480 })
  })

  it('解析 JPEG 的 SOF0', () => {
    expect(readImageSize(jpeg(1000, 1400))).toEqual({ width: 1000, height: 1400 })
  })

  it('跳过多个 APP 段后仍能找到 SOF', () => {
    expect(readImageSize(jpeg(720, 1080, 3))).toEqual({ width: 720, height: 1080 })
  })

  it('解析 WebP 扩展格式 VP8X', () => {
    expect(readImageSize(webpVp8x(1600, 4000))).toEqual({ width: 1600, height: 4000 })
  })

  it('解析 WebP 无损 VP8L', () => {
    expect(readImageSize(webpVp8l(900, 2400))).toEqual({ width: 900, height: 2400 })
  })

  it('解析 WebP 有损 VP8', () => {
    expect(readImageSize(webpVp8(750, 3000))).toEqual({ width: 750, height: 3000 })
  })

  it('数据不足或格式未知返回 null，不抛错', () => {
    expect(readImageSize(Buffer.alloc(0))).toBeNull()
    expect(readImageSize(Buffer.from('not an image at all'))).toBeNull()
    expect(readImageSize(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull()
  })

  it('JPEG 残缺（只有头部没有 SOF）返回 null', () => {
    expect(readImageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 1, 2, 3, 4]))).toBeNull()
  })
})

describe('toAspectRatio', () => {
  it('高宽比保留三位小数', () => {
    expect(toAspectRatio({ width: 800, height: 2000 })).toBe(2.5)
    expect(toAspectRatio({ width: 3, height: 7 })).toBe(2.333)
  })

  it('非法尺寸返回 0（未知）', () => {
    expect(toAspectRatio(null)).toBe(0)
    expect(toAspectRatio({ width: 0, height: 100 })).toBe(0)
  })
})
