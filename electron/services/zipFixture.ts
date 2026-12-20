// 测试夹具：手写 STORED（不压缩）zip 字节流，供 EPUB / CBZ 相关单测构造最小压缩包。
// 仅供 vitest 使用，不参与主进程打包（未被任何入口 import）。
// 之所以自己拼字节流而不引第三方打包库：保持「不新增依赖」的项目红线，且夹具完全可控。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface FixtureFile {
  name: string
  text?: string
  data?: Buffer
}

/** 把若干条目拼成一个 STORED 的 zip 字节流（条目顺序即写入顺序） */
export function buildZip(files: FixtureFile[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const data = file.data ?? Buffer.from(file.text ?? '', 'utf8')
    const nameBytes = Buffer.from(file.name, 'utf8')
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBytes, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBytes)

    offset += 30 + nameBytes.length + data.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

/** 临时目录夹具工厂：write() 写一本书，cleanup() 在 afterAll 里删目录 */
export function createFixtureDir(prefix = 'ireader-zip-test-'): {
  write: (files: FixtureFile[], ext?: string) => string
  cleanup: () => void
} {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  let seq = 0
  return {
    write(files: FixtureFile[], ext = '.epub'): string {
      const filePath = path.join(tmpDir, `fixture-${++seq}${ext}`)
      fs.writeFileSync(filePath, buildZip(files))
      return filePath
    },
    cleanup(): void {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    },
  }
}

/** EPUB 结构骨架：container.xml + 一份把 documents 全部按顺序放进 spine 的 OPF */
export function epubSkeleton(documents: string[]): FixtureFile[] {
  const items = documents
    .map(
      (doc, i) =>
        `<item id="d${i}" href="${doc.replace(/^OEBPS\//, '')}" media-type="application/xhtml+xml"/>`
    )
    .join('\n')
  const itemrefs = documents.map((_, i) => `<itemref idref="d${i}"/>`).join('\n')
  return [
    { name: 'mimetype', text: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      text: `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`,
    },
    {
      name: 'OEBPS/content.opf',
      text: `<package><manifest>${items}</manifest><spine>${itemrefs}</spine></package>`,
    },
  ]
}
